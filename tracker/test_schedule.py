from datetime import date
import unittest
from unittest.mock import patch
from schedule import windows, plan, scan, since
from db import public_summary, digest
from g2b import search
from boards import listings
from collect import report, fail


class ScheduleTest(unittest.TestCase):
    def test_calendar(self):
        now = date(2026, 12, 29)
        self.assertEqual(plan(now, None), ("전체", date(2026, 9, 29)))
        self.assertEqual(plan(now, "2026-12-28"), ("증분", date(2026, 12, 27)))
        self.assertEqual(plan(now, "2026-12-20")[0], "주간")
        self.assertEqual(plan(now, "2026-12-28", True)[0], "전체")
        self.assertEqual(
            plan(date(2027, 1, 1), "2026-12-31"), ("월간", date(2026, 10, 1))
        )
        self.assertEqual(since(date(2024, 5, 31), 3), date(2024, 2, 29))
        self.assertLessEqual(plan(now, "2026-03-01")[1], date(2026, 3, 1))

    def test_failed_interval(self):
        start, end = date(2026, 12, 25), date(2026, 12, 28)
        errors, rows = [], []

        def read(a, b, page, n):
            if a != b:
                return 7100, []
            if a.day == 26:
                raise ValueError("test error")
            return 1, [dict(day=a.day)]

        scan(
            start,
            end,
            read,
            rows.append,
            lambda a, b, e: errors.append([str(a), str(b)]),
            lambda: None,
        )
        self.assertEqual([r["day"] for r in rows], [25, 27, 28])
        self.assertEqual(errors, [["2026-12-26", "2026-12-26"]])
        self.assertEqual(
            len(windows(date(2026, 12, 28), date(2026, 12, 30), errors)), 2
        )
        self.assertEqual(windows(start, end, errors), [(start, end)])

    def test_page_truncation(self):
        errors = []
        d = date(2026, 12, 28)
        for total in [2, 3]:
            scan(
                d,
                d,
                lambda *a: (total, [{}]),
                lambda a: None,
                lambda a, b, e: errors.append(e),
                lambda: None,
                1,
            )
        self.assertEqual(len(errors), 2)

    def test_warning_separate(self):
        with patch.dict(report, {"출처": {}}):
            fail("연세", "x 보호 문서(DRM)")
            self.assertFalse(report["출처"]["연세"]["오류"])
            self.assertTrue(report["출처"]["연세"]["경고"])
            fail("연세", "연결 오류")
            self.assertTrue(report["출처"]["연세"]["오류"])

    def test_public_summary(self):
        rows = {
            "온비드 상세": {"조회": 42, "오류": [], "경고": ["문서1", "문서2"]},
            "온비드 진행공고": {"조회": 54, "오류": ["한도"]},
        }
        obj = public_summary(
            dict(
                출처=rows,
                범위="전체",
                기간=[],
                시작="",
                신규=0,
                갱신=0,
                추가첨부=[],
                변경=[],
                재처리구간={"term": [1]},
                미완료상세=2,
            )
        )
        self.assertEqual(obj["sites"]["온비드"]["count"], 42)
        self.assertEqual(len(obj["sites"]), 1)
        self.assertTrue(obj["sites"]["온비드"]["errors"])
        self.assertEqual(len(obj["sites"]["온비드"]["warnings"]), 2)
        self.assertEqual(obj["gaps"], 1)
        self.assertEqual(digest(rows), digest(dict(reversed(list(rows.items())))))

    def test_jeju(self):
        rows = list(
            listings(
                "제주대구매",
                "https://jps.jejunuh.co.kr/mb/mb3210.ep?boardGb=02",
                lambda *a, **kw: b'{"DATA":[],"Result":{"Code":"0000"}}',
                "2026-12-01",
            )
        )
        self.assertEqual(rows, [])

    @patch("g2b.time.sleep")
    def test_api_intervals(self, _):
        intervals = set()

        class Response:
            def raise_for_status(self):
                pass

            def json(self):
                return {
                    "response": {
                        "header": {"resultCode": "00"},
                        "body": {
                            "totalCount": 1,
                            "items": [
                                dict(bidNtceNo="1", bidNtceOrd="0", bidNtceNm="매각")
                            ],
                        },
                    }
                }

        def get(url, params, **kw):
            intervals.add((params["inqryBgnDt"], params["inqryEndDt"]))
            return Response()

        result = search(date(2026, 12, 1), date(2026, 12, 15), "test", get)
        self.assertEqual(len(intervals), 3)
        self.assertEqual(len(result["items"]), 1)
        self.assertFalse(result["errors"])

    def test_cancel_linked_notice_only(self):
        from merge import apply_cancellations

        ref = "BD261000026"

        def row():
            return dict(
                events=[
                    dict(
                        date="2026.10.15",
                        status="공고",
                        no=ref,
                        url="https://recruit.severance.healthcare/news/test",
                    )
                ],
                source_name="연세의료원",
                facility="test",
                modality="PET-CT",
                model="Discovery 600",
                amount=None,
                price_label="낙찰가",
                result_label=None,
            )

        db = {ref: row(), "BD261000049": row()}
        r = {
            "나라장터상세": [
                dict(
                    status="취소공고",
                    no="R26BK01773598-001",
                    day="2026-10-29",
                    title="PET-CT 매각",
                    url="https://www.g2b.go.kr/",
                    ref=ref,
                )
            ]
        }
        changes = []
        apply_cancellations(db, r, changes)
        apply_cancellations(db, r, changes)
        self.assertEqual(len(changes), 2)
        self.assertEqual(db[ref]["result_label"], "취소")
        self.assertIsNone(db["BD261000049"]["result_label"])

    def test_archive(self):
        import tempfile, hashlib, base64
        from pathlib import Path
        from archive import save

        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            entry = {
                "BD261000026-" + hashlib.sha256(b"ok").hexdigest(): dict(
                    content=base64.b64encode(b"ok").decode()
                )
            }
            save(root, entry)
            save(root, entry)
            self.assertEqual(len(list(root.iterdir())), 1)
            with self.assertRaises(ValueError):
                save(root, {"../data": {}})

    def test_retry_only_failed_notice(self):
        import collect

        record = ["sale", "R26BK01773598-001", "2026-10-29"]
        with (
            patch.object(collect, "pending", {"boards": {}}),
            patch.object(collect, "report", {"출처": {}, "검토": []}),
        ):
            collect.dynamic(
                "나라장터",
                dict(listed=True, review=[record], errors=[record[1] + " timeout"]),
                "2026-10-01",
            )
            self.assertEqual(collect.pending["g2b"], [record])
            self.assertEqual(collect.pending["boards"], {})

    @patch.dict("os.environ", {}, clear=True)
    def test_retry_refresh_keeps_original_checkpoint(self):
        import collect as c

        key = "2026-1200-123456"
        row = dict(onbidPbancNo="123", pbctNo="45", scrnIndctCltrMngNo=key,
                   onbidCltrNm="MRI", pbctStatNm="closed")
        url = c.detail(row)
        state = {"details": {url: {key: dict(row, pbctStatNm="open")}}}
        before = digest(state)
        with (
            patch.object(c, "state", state),
            patch.object(c, "pending", {"details": {}, "gaps": {}}),
            patch.object(c, "report", {**report, "출처": {}, "범위": "증분"}),
            patch.object(c, "TERMS", ["MRI"]),
            patch.object(c, "page_of", return_value=(1, [row])),
            patch.object(c, "fetch", side_effect=ValueError("offline")),
        ):
            c.onbid([])
            self.assertEqual(c.pending["details"][url][key]["pbctStatNm"], "closed")
            self.assertEqual(digest(state), before)
