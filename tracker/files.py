"""Untrusted documents. Run in a short lived child with no credentials."""

import hashlib
import io
import json
import os
import re
import struct
import subprocess
import sys
import tempfile
import zipfile
import zlib
from pathlib import PurePosixPath

import olefile
import openpyxl
import xlrd
from defusedxml.ElementTree import fromstring

EQUIP = re.compile(
    r"(?<![a-z])(?:MRI|MR\s*system|(?:PET[\s/-]*)?CT)(?![a-z])|자기\s*공명|단층\s*촬영|양전자|magnetic resonance|computed tomography|Achieva|Signa|Magnetom|Somatom|Optima CT|Aquilion|Ingenia|Discovery\s*(?:MR|CT|[67]00)|Biograph|Brilliance|Incisive|Vantage|Revolution CT",
    re.IGNORECASE,
)
MAKER = re.compile(
    r"(?<![a-z])GE(?![a-z])|general electric|지이|제너럴일렉|phili?ps|필립스|siem?ens|simens|지멘스|씨멘스|canon|캐논|케논|toshiba|도시바|토시바",
    re.IGNORECASE,
)
INFO = re.compile(
    r"취득|제조|자산|설치|철거|반출|수량|구성품|상태|일괄|호실|채널|slice|보관|시리얼|serial|내용연수|반출비|\d[.]\dT|최저입찰|감정평가|낙찰가",
    re.IGNORECASE,
)
MB = 1024**2


def command(*args):
    return subprocess.check_output(args, stderr=subprocess.DEVNULL, timeout=22)[
        : 2 * MB
    ].decode(errors="replace")


def hwp(doc):
    flags = doc.openstream("FileHeader").read(40)[36]
    if flags & 6:
        raise ValueError("protected HWP")
    for path in doc.listdir():
        if path[0] != "BodyText":
            continue
        data = doc.openstream(path).read()
        if flags & 1:
            data = zlib.decompressobj(-15).decompress(data, 8 * MB)
        pos = 0
        while pos + 4 <= len(data):
            (val,) = struct.unpack_from("<I", data, pos)
            pos += 4
            size = val >> 20
            if size == 4095:
                (size,) = struct.unpack_from("<I", data, pos)
                pos += 4
            if val & 1023 == 67:
                yield path[-1], data[pos : pos + size].decode("utf-16le", "ignore")
            pos += size


class ProtectedOffice(Exception):
    pass


class UnsupportedWorkbook(Exception):
    pass


class ProtectedSection(Exception):
    """HWPX manifest explicitly marks a body section as encrypted."""


def check_hwpx(z, sections):
    manifest = "META-INF/manifest.xml"
    if not sections or manifest not in z.namelist():
        return
    ns = "{urn:oasis:names:tc:opendocument:xmlns:manifest:1.0}"
    for entry in fromstring(z.read(manifest)).iter(ns + "file-entry"):
        path = entry.get("full-path") or entry.get(ns + "full-path")
        if path in sections and entry.find(ns + "encryption-data") is not None:
            raise ProtectedSection(path)


BUNDLE = re.compile(
    r"일괄|묶음|혼합|별첨|목록\s*참조|외\s*\d|\d+\s*종|등\s*(?:불용|매각|처분|장비|물품)"
    r"|(?:불용|의료|연구|실험)\s*(?:물품|장비|기기)\s*(?:등|매각|처분|공매|목록)"
)


def needs_full(text):
    return bool(EQUIP.search(text) or MAKER.search(text) or BUNDLE.search(text))


class Scan:
    def __init__(self, full):
        self.full = full
        self.cue = False
        self.skipped = False
        self.ocr = {}

    def recognize(self, data, page=0):
        key = (hashlib.sha256(data).digest(), page)
        if key not in self.ocr:
            image = "input"
            if page:
                command("pdftoppm", "-scale-to", "2000", "-f", str(page),
                        "-l", str(page), "-singlefile", "-png", "input", "scan")
                image = "scan.png"
            self.ocr[key] = command("tesseract", image, "stdout", "-l", "kor+eng")
        return self.ocr[key]


def pages(data, budget, depth=0, scan=None):
    scan = scan or Scan(True)
    buf = io.BytesIO(data)
    if data.startswith(b"PK\x03\x04"):
        with zipfile.ZipFile(buf) as z:
            budget[0] -= len(z.infolist())
            for e in z.infolist():
                budget[1] -= e.file_size
                path = PurePosixPath(e.filename.replace("\\", "/"))
                if (
                    min(budget) < 0
                    or e.flag_bits & 1
                    or path.is_absolute()
                    or ".." in path.parts
                    or ":" in e.filename
                    or e.file_size > max(MB, 150 * e.compress_size)
                ):
                    raise ValueError("unsafe archive")
            if "xl/workbook.xml" in z.namelist():
                book = openpyxl.load_workbook(
                    buf, read_only=True, data_only=True, keep_links=False
                )
                for sheet in book:
                    # Avoid padding sparse vendor sheets to the declared maximum width.
                    sheet.reset_dimensions()
                    for i, row in enumerate(sheet.values, 1):
                        yield (
                            f"{sheet.title} {i}행",
                            " ".join(str(x) for x in row if x is not None),
                        )
                return
            xml = [
                n
                for n in z.namelist()
                if re.fullmatch(r"Contents/section\d+\.xml|word/document.xml", n)
            ]
            check_hwpx(z, {n for n in xml if n.startswith("Contents/")})
            for name in xml:
                root = fromstring(z.read(name))
                for el in root.iter():
                    if el.tag.endswith(("}p", "}tr")):
                        yield name, " ".join(el.itertext())
            if not xml:
                if depth >= 2:
                    raise ValueError("nested zip")
                pictures = 0
                for e in z.infolist():
                    if e.is_dir() or e.filename.startswith("__MACOSX/"):
                        continue
                    part = z.read(e)
                    if needs_full(e.filename):
                        scan.full = scan.cue = True
                    if part.startswith((b"\xff\xd8\xff", b"\x89PNG\r\n\x1a\n")):
                        pictures += 1
                        if pictures > 1 and not scan.full:
                            scan.skipped = True
                            continue
                    for page, text in pages(part, budget, depth + 1, scan):
                        yield e.filename + " " + page, text
        return
    if olefile.isOleFile(buf):
        with olefile.OleFileIO(buf) as doc:
            if doc.exists("EncryptionInfo") and doc.exists("EncryptedPackage"):
                raise ProtectedOffice()
            if doc.exists("FileHeader"):
                yield from hwp(doc)
                return
            if doc.exists("Workbook") or doc.exists("Book"):
                try:
                    book = xlrd.open_workbook(file_contents=data)
                except xlrd.biffh.XLRDError as exc:
                    # Only classify the specific unrecognised BOF seen in published files.
                    if (doc.exists("Workbook")
                            and doc.openstream("Workbook").read(8) == bytes.fromhex("0908100001100500")
                            and "BIFF version" in str(exc)):
                        raise UnsupportedWorkbook() from exc
                    raise
                for sheet in book.sheets():
                    for i in range(sheet.nrows):
                        yield (
                            f"{sheet.name} {i + 1}행",
                            " ".join(map(str, sheet.row_values(i))),
                        )
                return
            if not doc.exists("WordDocument"):
                raise ValueError("unsupported OLE")
        open("input.doc", "wb").write(data)
        yield "DOC", command("antiword", "input.doc")
        return
    if data.startswith(b"\x9b DRMONE"):
        raise PermissionError("DRM")
    if not data.startswith((b"%PDF-", b"\xff\xd8\xff", b"\x89PNG\r\n\x1a\n")):
        raise ValueError("unknown file signature")
    with open("input", "wb") as out:
        out.write(data)
    if data.startswith(b"%PDF-"):
        count = int(re.search(r"Pages:\s+(\d+)", command("pdfinfo", "input"))[1])
        if count > 100:
            raise ValueError("PDF page limit")
        texts = command("pdftotext", "-layout", "input", "-").split("\f")
        if any(needs_full(text) for text in texts):
            scan.full = scan.cue = True
        for i in range(1, count + 1):
            text = texts[i-1] if i <= len(texts) else ""
            if len(text.strip()) < 20:
                if i <= 4 or scan.full:
                    text += scan.recognize(data, i)
                else:
                    scan.skipped = True
            yield f"{i}쪽", text
    elif data.startswith((b"\xff\xd8\xff", b"\x89PNG\r\n\x1a\n")):
        yield "사진", scan.recognize(data)
    else:
        raise ValueError("unknown file signature")


def extract(data, scan):
    matches, info = [], []
    seen = False
    for page, text in pages(data, [500, 96 * MB], scan=scan):
        seen = True
        if not scan.cue and needs_full(text):
            scan.full = scan.cue = True
        for line in text.splitlines():
            line = " ".join(re.sub(r"[\x00-\x1f]", " ", line).split())
            if EQUIP.search(line) or MAKER.search(line):
                if len(matches) < 35:
                    matches.append([page[:100], line[:340]])
            elif INFO.search(line) and len(info) < 24:
                info.append([page[:100], line[:240]])
    if not seen:
        raise ValueError("empty document")
    return matches + info


def scan_document(data, full=False):
    scan = Scan(full)
    lines = extract(data, scan)
    if scan.skipped and scan.full:
        # A later ZIP entry supplied context for an earlier preview.
        scan.skipped = False
        lines = extract(data, scan)
    return {"lines": lines, "partial": scan.skipped, "expand": scan.cue}


def analyse(data):
    return scan_document(data)["lines"]


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder:
        os.chdir(folder)
        try:
            print(json.dumps(scan_document(sys.stdin.buffer.read(), "--full" in sys.argv)))
        except ProtectedSection:
            sys.exit(5)
        except ProtectedOffice:
            sys.exit(6)
        except UnsupportedWorkbook:
            sys.exit(7)
        except PermissionError:
            sys.exit(4)
