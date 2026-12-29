import io
import unittest
import zipfile
from unittest.mock import patch

import collect


def document(path, body=b"invalid"):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("Contents/section0.xml", body)
        z.writestr(
            "META-INF/manifest.xml",
            '<manifest xmlns="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0">'
            f'<file-entry full-path="{path}"><encryption-data/></file-entry></manifest>',
        )
    return buf.getvalue()


class HwpxTest(unittest.TestCase):
    def test_protected_and_broken(self):
        with patch.dict(collect.report, {"출처": {}}):
            src = "온비드 상세"
            link = [("공고.hwpx", "")]
            collect.inspect_files(src, "1", link, supplied=document("Contents/section0.xml"))
            stats = collect.stat(src)
            self.assertEqual(stats["오류"], [])
            self.assertIn(collect.PROTECTED_HWPX, stats["경고"][0])
            self.assertNotIn("첨부실패", stats)
            collect.inspect_files(src, "2", link, supplied=document("Preview/PrvText.txt"))
            self.assertEqual(stats["첨부실패"], 1)
            self.assertIn("형식/추출 실패", stats["오류"][0])

    def test_readable_section(self):
        body = b'<root xmlns="urn:test"><p>MRI</p></root>'
        self.assertEqual(collect.analyse(document("Preview/PrvText.txt", body))[0][1], "MRI")
