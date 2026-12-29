"""Untrusted documents. Run in a short lived child with no credentials."""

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


def pages(data, budget, depth=0):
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
                for e in z.infolist():
                    if e.is_dir() or e.filename.startswith("__MACOSX/"):
                        continue
                    for page, text in pages(z.read(e), budget, depth + 1):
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
        for i, text in enumerate(
            command("pdftotext", "-layout", "input", "-").split("\f")[:count], 1
        ):
            if len(text.strip()) < 20:
                command(
                    "pdftoppm",
                    "-scale-to",
                    "2000",
                    "-f",
                    str(i),
                    "-l",
                    str(i),
                    "-singlefile",
                    "-png",
                    "input",
                    "scan",
                )
                text += command("tesseract", "scan.png", "stdout", "-l", "kor+eng")
            yield f"{i}쪽", text
    elif data.startswith((b"\xff\xd8\xff", b"\x89PNG\r\n\x1a\n")):
        yield "사진", command("tesseract", "input", "stdout", "-l", "kor+eng")
    else:
        raise ValueError("unknown file signature")


def analyse(data):
    matches, info = [], []
    seen = False
    for page, text in pages(data, [500, 96 * MB]):
        seen = True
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


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder:
        os.chdir(folder)
        try:
            print(json.dumps(analyse(sys.stdin.buffer.read())))
        except ProtectedSection:
            sys.exit(5)
        except ProtectedOffice:
            sys.exit(6)
        except UnsupportedWorkbook:
            sys.exit(7)
        except PermissionError:
            sys.exit(4)
