import copy
import io
import unittest
import zipfile

from files import analyse
from merge import identify, merge

KEY = "2026-0700-039549"
NO = "202607-24136-00"
A = dict(
    title="SIMENS 128채널 CT SOMATOM DEFINITION AS+",
    notice="CT 매각",
    regOrgNm="부산광역시의료원",
    sdnm="부산",
    pbancDt="2026-07-24",
    pbctBgngDt="2026-07-24 17:00",
    pbctDdlnDt="2026-07-31 17:00",
    pbctExctDt="2026-08-03 10:00",
    pbctStatNm="낙찰",
    exctStatNm="개찰완료",
    dspsMthodNm="매각",
    batcBidYn="N",
    lowstBidPrc="30000000",
    onbidBidAmt="31200000",
    cltrApslEvlAvgAmt="30000000",
    url="https://www.onbid.co.kr/op/cltrpbancinf/pbanc/pbancdtlinf/PbancDtlInqController/mvmnPbancDtl.do?onbidPbancNo=897828&pbctNo=10084387",
)


def apply(db, record, key=KEY, no=NO):
    merge(
        db, [], dict(observed={key: {no: record}}, report={"검토": []}, attachments={})
    )


class Tracker(unittest.TestCase):
    def test_reference_and_replay(self):
        db = {}
        apply(db, A)
        self.assertEqual(db[KEY]["amount"], 31200000)
        self.assertEqual(db[KEY]["final_floor"], 30000000)
        before = copy.deepcopy(db)
        apply(db, A)
        apply(db, A, "2026-0700-000002", "202607-24137-00")
        self.assertEqual(db, before)
        self.assertEqual(
            identify(dict(A, title="PHILIPS 자기공명영상진단기 MRI Achieva 1.5T"))[:2],
            ("MRI", "Philips"),
        )
        self.assertEqual(identify(dict(A, title="TOSHIBA Aquilion ONE"))[1], "Canon")

    def test_no_guess(self):
        db = {}
        apply(db, dict(A, pbctStatNm=None))
        self.assertIsNone(db[KEY]["result_label"])
        apply(db, dict(A, pbctStatNm="유찰", onbidBidAmt="0"))
        self.assertEqual(db[KEY]["result_label"], "유찰")
        apply(
            db,
            dict(A, pbctStatNm=None, pbctDdlnDt="2026-09-11 10:00"),
            "2026-0700-039549",
            "202609-00001-00",
        )
        self.assertIsNone(db[KEY]["result_label"])
        apply(db, A)
        self.assertIsNone(db[KEY]["result_label"])

    def test_manual(self):
        db = {}
        apply(db, A)
        db[KEY]["amount"] = 25000000
        apply(db, A)
        self.assertEqual(db[KEY]["amount"], 25000000)

    def test_reject(self):
        for fields in [
            dict(notice="외 2종 일괄 매각"),
            dict(notice="부품 매각"),
            dict(batcBidYn="Y"),
            dict(url="https://invalid/"),
        ]:
            db = {}
            apply(db, dict(A, **fields))
            self.assertFalse(db)

    def test_archive(self):
        with self.assertRaises(ValueError):
            analyse(b"<html>login</html>")
        for name in ("../outside", "/absolute", "safe"):
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
                z.writestr(name, b"A" * 2000000)
            with self.assertRaises(ValueError):
                analyse(buf.getvalue())

    def test_office_documents(self):
        from openpyxl import Workbook

        for name in ("word/document.xml", "Contents/section0.xml"):
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, "w") as z:
                z.writestr(name, '<p xmlns="urn:test"><t>Philips Achieva 1.5T</t></p>')
            self.assertIn("Achieva", analyse(buf.getvalue())[0][1])
        wb = Workbook()
        wb.active.append(["매각", "PET-CT", "Discovery 600"])
        buf = io.BytesIO()
        wb.save(buf)
        self.assertIn("1행", analyse(buf.getvalue())[0][0])

    def test_price_revision_and_missing_price(self):
        db = {}
        apply(db, dict(A, pbctStatNm=None))
        apply(db, dict(A, pbctStatNm=None, lowstBidPrc="29000000"))
        self.assertEqual(db[KEY]["amount"], 29000000)
        self.assertEqual(db[KEY]["events"][0]["floorHistory"], [30000000])
        apply(db, dict(A, onbidBidAmt="0"))
        self.assertIsNone(db[KEY]["amount"])
        apply(db, A)
        self.assertEqual(db[KEY]["amount"], 31200000)

    def test_cancel_and_bundle(self):
        db = {}
        apply(db, dict(A, pbctStatNm=None))
        apply(db, dict(A, pbctStatNm="취소"))
        apply(db, dict(A, pbctStatNm="취소"))
        self.assertEqual(len(db[KEY]["events"]), 2)
        self.assertIsNone(db[KEY]["result_label"])
        db = {}
        apply(db, dict(A, pbctStatNm=None))
        db[KEY]["bundled"] = 1
        apply(db, A)
        self.assertNotEqual(db[KEY]["amount"], 31200000)
        self.assertNotEqual(db[KEY]["price_label"], "낙찰가")
