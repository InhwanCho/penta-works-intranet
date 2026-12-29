import io
import os
import tempfile
import unittest
import zipfile
from unittest.mock import patch

import collect
import files


def bundle(entries):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for name, data in entries:
            z.writestr(name, data)
    return buf.getvalue()


class StagedOCR(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.addCleanup(os.chdir, os.getcwd())
        os.chdir(folder.name)
        self.pages = []
        self.text = [""] * 7
        self.images = {}
        self.start = patch("files.command", side_effect=self.command)
        self.start.start()
        self.addCleanup(self.start.stop)

    def command(self, tool, *args):
        if tool == "pdfinfo":
            return "Pages: 7"
        if tool == "pdftotext":
            return "\f".join(self.text)
        if tool == "pdftoppm":
            self.pages.append(int(args[args.index("-f") + 1]))
            return ""
        if tool == "tesseract":
            if args[0] == "input":
                self.pages.append("photo")
            return self.images.get(self.pages[-1], "자동차")
        self.fail(tool)

    def test_four_pages_and_full_override(self):
        self.assertTrue(files.scan_document(b"%PDF-")["partial"])
        self.assertEqual(self.pages, [1, 2, 3, 4])
        self.pages.clear()
        self.assertFalse(files.scan_document(b"%PDF-", True)["partial"])
        self.assertEqual(len(self.pages), 7)

    def test_fourth_page_and_bundle_trigger(self):
        for cue in ["MRI", "PET-CT", "불용장비 일괄 매각", "의료기기 외 3종"]:
            self.pages.clear()
            self.images = {4: cue, 7: "CT 장비"}
            self.assertIn(["7쪽", "CT 장비"], files.analyse(b"%PDF-"))
            self.assertEqual(self.pages, list(range(1, 8)))

    def test_late_native_text(self):
        self.text[6] = "부록에 포함된 SOMATOM CT 장비의 상세 내역"
        self.assertIn(["7쪽", self.text[6]], files.analyse(b"%PDF-"))
        self.assertEqual(self.pages, list(range(1, 7)))

    def test_photos_and_late_zip_context(self):
        photos = [("a.jpg", b"\xff\xd8\xffa"), ("b.jpg", b"\xff\xd8\xffb")]
        self.assertTrue(files.scan_document(bundle(photos))["partial"])
        self.assertEqual(self.pages, ["photo"])
        self.pages.clear()
        doc = bundle([("word/document.xml", '<p xmlns="urn:test">MRI</p>')])
        files.analyse(bundle(photos + [("list.docx", doc)]))
        self.assertEqual(self.pages, ["photo", "photo"])

    def test_attachment_context_and_cache(self):
        with (
            patch.object(collect, "previous", {}),
            patch.object(collect, "cache", {}),
            patch.object(collect, "report", {"출처": {}, "캐시": 0, "분석": 0}),
            patch.object(collect, "scan_file", side_effect=files.scan_document),
            patch.object(collect, "fetch", side_effect=lambda url, **kw: url.encode()),
        ):
            links = [("a.pdf", "%PDF-a")]
            collect.inspect_files("test", "1", links, False)
            self.assertEqual(len(self.pages), 4)
            collect.inspect_files("test", "2", links, False, context="일괄 매각")
            self.assertEqual(len(self.pages), 11)
            collect.inspect_files("test", "3", links, False)
            self.assertEqual(len(self.pages), 11)
            self.pages.clear()
            self.images = {7: "MRI", "photo": "CT"}
            with patch.object(collect, "fetch", side_effect=[b"%PDF-b", b"\xff\xd8\xff", b"%PDF-b"]):
                evidence = collect.inspect_files("test", "4", links + [("b.jpg", "b")], False)
            self.assertEqual(len(evidence), 2)
