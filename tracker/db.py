import copy
import hashlib
import json
import os
import sys
from datetime import datetime

import pymysql
from merge import merge


def encode(obj):
    return json.dumps(obj, default=str, ensure_ascii=False, sort_keys=True)


def snapshot(cur, lock=False):
    suffix = " FOR UPDATE" if lock else ""
    cur.execute("SELECT * FROM mri_auctions ORDER BY item_no" + suffix)
    rows = json.loads(encode(cur.fetchall()))
    for row in rows:
        row["events"] = json.loads(row["events"])
    cur.execute(
        "SELECT notice_no,seq,filename,source_url,digest FROM mri_attachments ORDER BY notice_no,seq"
        + suffix
    )
    files = list(cur.fetchall())
    version = hashlib.sha256(encode([rows, files]).encode()).hexdigest()
    return rows, files, version


def write(cur, old, db, files):
    for k, x in db.items():
        if old.get(k) == x:
            continue
        values = dict(x, events=encode(x["events"]))
        if k not in old:
            cur.execute(
                "INSERT INTO mri_auctions ("
                + ",".join(values)
                + ") VALUES ("
                + ",".join(["%s"] * len(values))
                + ")",
                tuple(values.values()),
            )
        else:
            changed = [c for c in x if x[c] != old[k][c]]
            cur.execute(
                "UPDATE mri_auctions SET "
                + ",".join(c + "=%s" for c in changed)
                + " WHERE item_no=%s",
                [values[c] for c in changed] + [k],
            )
    for f in files:
        cur.execute(
            "INSERT INTO mri_attachments (notice_no,seq,filename,source_url,digest) VALUES "
            "(%(notice_no)s,%(seq)s,%(filename)s,%(source_url)s,%(digest)s)",
            f,
        )


def checkpoint(cur, lock=False):
    cur.execute(
        "SELECT checkpoint FROM imaging_tracker_state WHERE id=1"
        + (" FOR UPDATE" if lock else "")
    )
    row = cur.fetchone()
    return json.loads(row["checkpoint"]) if row else {}


def save(cur, state, summary):
    cur.execute(
        """INSERT INTO imaging_tracker_state (id,checkpoint,summary,updated_kst)
                   VALUES (1,%s,%s,%s) ON DUPLICATE KEY UPDATE checkpoint=VALUES(checkpoint),
                   summary=VALUES(summary),updated_kst=VALUES(updated_kst)""",
        (encode(state), encode(summary), datetime.now()),
    )


def digest(state):
    return hashlib.sha256(encode(state).encode()).hexdigest()


def public_summary(r):
    sites = {}
    for name, v in r["출처"].items():
        site = "온비드" if name.startswith("온비드") else name
        entry = sites.setdefault(site, dict(count=0, errors=[], warnings=[]))
        if name == "온비드 상세" or site != "온비드":
            entry["count"] += v["조회"]
        for field, prop in [("오류", "errors"), ("경고", "warnings")]:
            if v.get(field):
                # Keep each affected public notice visible, even on repeated failures.
                for message in v[field]:
                    entry[prop].append(name + " · " + message[:145])
    return dict(
        started=r["시작"],
        scope=r["범위"],
        period=r["기간"],
        sites=sites,
        additions=r["신규"],
        updates=r["갱신"],
        files=len(r["추가첨부"]),
        changes=[
            dict(facility=c["기관"], model=c["모델"], kind=c["구분"]) for c in r["변경"]
        ],
        gaps=sum(map(len, r["재처리구간"].values())),
        details=r["미완료상세"],
    )


def main(mode):
    data = json.load(sys.stdin)
    con = pymysql.connect(
        host=os.environ["DB_HOST"],
        port=int(os.getenv("DB_PORT", 3306)),
        user=os.environ["DB_USER"],
        password=os.environ["DB_PASSWORD"],
        database=os.environ["DB_NAME"],
        charset="utf8mb4",
        cursorclass=pymysql.cursors.DictCursor,
        connect_timeout=8,
        read_timeout=25,
        write_timeout=25,
    )
    try:
        cur = con.cursor()
        if mode == "failure":
            save(
                cur,
                checkpoint(cur, True),
                dict(failed=True, started=datetime.now().isoformat(timespec="seconds")),
            )
            con.commit()
            return 0
        if mode == "snapshot":
            rows, files, version = snapshot(cur)
            print(
                encode(
                    dict(rows=rows, version=version, cache=data, state=checkpoint(cur))
                )
            )
            return 0
        cur.execute("SELECT GET_LOCK('intranet_imaging_tracker',0) AS acquired")
        if cur.fetchone()["acquired"] != 1:
            raise ValueError("실행 중")
        cur.execute("SET SESSION innodb_lock_wait_timeout=8")
        rows, files, version = snapshot(cur, mode == "apply")
        if digest(checkpoint(cur, mode == "apply")) != data["base"]:
            raise ValueError("조사 도중 기준 구간 변경")
        if version != data["version"]:
            raise ValueError("조사 도중 원본이 변경됨")
        old = {r["item_no"]: r for r in rows}
        db = copy.deepcopy(old)
        n = len(files)
        merge(db, files, data)
        r = data["report"]
        r.update(
            기존=[len(old), n],
            예상=[len(db), len(files)],
            추가첨부=files[n:],
            모드=mode,
        )
        if mode == "apply":
            write(cur, old, db, files[n:])
            check, stored, _ = snapshot(cur)
            if (
                db != {x["item_no"]: x for x in check}
                or sorted(files, key=lambda f: (f["notice_no"], f["seq"])) != stored
            ):
                raise ValueError("기록 검증 오류")
            if r["범위"] != "기등록":
                save(cur, data["state"], public_summary(r))
            con.commit()
        else:
            con.rollback()
        rows, files, _ = snapshot(cur)
        r.update(
            재조회=[len(rows), len(files)],
            소요초=int(
                (datetime.now() - datetime.fromisoformat(r["시작"])).total_seconds()
            ),
            조사수=len(r["출처"]),
            조회합계=sum(v["조회"] for v in r["출처"].values()),
            실패=[k for k, v in r["출처"].items() if v["오류"]],
            DB오류=False,
        )
        r["경고"] = [k for k, v in r["출처"].items() if v.get("경고")]
        r["상태"] = (
            "일부 조사 실패"
            if r["실패"]
            else "경고 있음"
            if r["경고"]
            else ("변경 있음" if r["변경"] or r["추가첨부"] else "변경 없음")
        )
        r["근거"] = data["observed"]
        summary = {
            k: r[k]
            for k in (
                "시작",
                "범위",
                "모드",
                "상태",
                "기존",
                "재조회",
                "신규",
                "갱신",
                "신규낙찰",
                "분석",
                "캐시",
                "실패",
                "소요초",
            )
        }
        print(encode(summary), file=sys.stderr)
        print(json.dumps(r, ensure_ascii=False, indent=2))
        return 3 if r["실패"] else 0
    finally:
        con.close()


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1]))
    except Exception as e:
        print(
            json.dumps(
                dict(
                    DB오류=True,
                    원인=str(e) if isinstance(e, ValueError) else type(e).__name__,
                    코드=e.args[0] if e.args and isinstance(e.args[0], int) else None,
                ),
                ensure_ascii=False,
            )
        )
        sys.exit(1)
