import calendar
import hashlib
import html
import json
import os
import re
import signal
import subprocess
import sys
import tempfile
import time
from datetime import datetime
from urllib.parse import urljoin, urlsplit

import requests
from boards import BOARDS, listings
from bs4 import BeautifulSoup
from files import EQUIP, MB

BASE = "https://www.onbid.co.kr/op/"
SEARCH = BASE + "cltrpbancinf/toppagemng/unfsrch/UnfSrchController/srchUnf.do"
DETAIL = BASE + "cltrpbancinf/pbanc/pbancdtlinf/PbancDtlInqController/mvmnPbancDtl.do"
DOWNLOAD = BASE + "cm/syc/filemng/filemngprcs/FileMngPrcsController/dnldFile.do"
SEV = "https://recruit.severance.healthcare/news/bid-notice2list.do"
TODAY = datetime.now().date()
prior = TODAY.replace(
    day=1, year=TODAY.year - (TODAY.month <= 3), month=(TODAY.month - 4) % 12 + 1
)
START = prior.replace(
    day=min(TODAY.day, calendar.monthrange(prior.year, prior.month)[1])
)
TERMS = [
    "MRI",
    "CT",
    "PET-CT",
    "PET/CT",
    "MR System",
    "자기공명",
    "단층촬영",
    "양전자",
    "의무장비",
    "의료장비",
    "의료기기",
    "의료영상",
    "연구장비",
    "유휴장비",
    "불용품",
    "불용물품",
    "자산 매각",
    "물품 매각",
    "일괄 매각",
    "내용연수",
    "폐기 대상",
    "Magnetic Resonance",
    "Computed Tomography",
    "SOMATOM",
    "Achieva",
    "Aquilion",
    "Magnetom",
]
GENERAL = re.compile(
    "의료|의무|보건|의과|병원|건강|군수|대학교|연구|국군|방사선|불용장비|의과학"
)
EXCLUDE = re.compile(
    "유지보수|임대|수리용역|신규도입|부품만|부품매각|단가계약|안압측정|치과용|덴탈|일반\\s*폐기물|폐기물\\s*처리"
)
report = {
    "시작": datetime.now().isoformat(timespec="seconds"),
    "기간": [str(START), str(TODAY)],
    "출처": {},
    "분석": 0,
    "캐시": 0,
    "검토": [],
}
observed = {}
attachments = {}
cache = {}
previous = {}
session = requests.Session()
session.headers["Accept"] = (
    "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
)


def stat(src):
    return report["출처"].setdefault(src, {"조회": 0, "오류": []})


def fail(src, msg):
    errors = stat(src)["오류"]
    if len(errors) < 25 and str(msg)[:180] not in errors:
        errors.append(str(msg)[:180])


def fetch(url, post=None, params=None, limit=5 * MB):
    for attempt in range(2):
        try:
            time.sleep(0.16 + attempt)
            with session.request(
                "POST" if post else "GET",
                url,
                data=post,
                params=params,
                timeout=(5, 12),
                stream=True,
                allow_redirects=False,
            ) as r:
                if r.status_code != 200:
                    if r.status_code in (429, 403, 401) or r.is_redirect:
                        raise ValueError("HTTP " + str(r.status_code))
                    r.raise_for_status()
                data = bytearray()
                for part in r.iter_content(65536):
                    data.extend(part)
                    if len(data) > limit:
                        raise ValueError("크기 제한")
                return bytes(data)
        except requests.RequestException as e:
            if attempt or (e.response is not None and e.response.status_code < 500):
                raise ValueError(
                    type(e).__name__ + " " + str(getattr(e.response, "status_code", ""))
                ) from None


def analyse(data):
    with tempfile.TemporaryDirectory() as folder:
        proc = subprocess.Popen(
            [sys.executable, "files.py"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
            env=dict(os.environ, TMPDIR=folder),
        )
        try:
            result = proc.communicate(data, timeout=65)[0]
        except subprocess.TimeoutExpired:
            os.killpg(proc.pid, signal.SIGKILL)
            proc.wait()
            raise ValueError("분석 시간 제한")
        if proc.returncode == 4:
            raise ValueError("보호 문서(DRM)")
        if proc.returncode:
            raise ValueError("형식/추출 실패")
        return json.loads(result)


def inspect_files(src, no, links, store=True):
    evidence = []
    for name, url in links:
        try:
            data = fetch(url, limit=24 * MB)
            digest = hashlib.sha256(data).hexdigest()
            if digest in previous or digest in cache:
                report["캐시"] += 1
                info = cache.get(digest, previous.get(digest))
            else:
                info = analyse(data)
                report["분석"] += 1
            cache[digest] = info
            if store:
                attachments.setdefault(no, {})[digest] = [name[:255], url]
            if any(EQUIP.search(line) for _, line in info):
                evidence.append([name, url, digest, info])
        except Exception as e:
            fail(src, f"{no} {name} {e}")
    return evidence


def search(kind, word, dated=True):
    params = dict(swd=word, srchDiv=kind, pageUnit=50, pageSize=50, sortSq="DESC")
    if dated:
        for prefix in ("opbdDt", "pbancDt"):
            params.update(
                {
                    prefix + "Div": "0004",
                    prefix + "BgngYmd": str(START),
                    prefix + "EndYmd": str(TODAY),
                }
            )
    for page in range(1, 101):
        d = json.loads(fetch(SEARCH, params=dict(params, pageIndex=page)))
        count = int(d["paginationInfo"]["totalRecordCount"])
        rows = d["unfSrchOtptVO"][kind + "SrchRslt"] or []
        if count and not rows:
            raise ValueError("검색 응답 불일치")
        yield from rows
        if page * 50 >= count:
            return
    raise ValueError(f"{word} {count}건 중 5000건 상한")


def clean(t):
    return html.unescape(re.sub("<[^>]*>", "", t or "")).strip()


def item(a):
    return (a.get("scrnIndctCltrMngNo") or "").split("|")[0]


def detail(a):
    return DETAIL + f"?onbidPbancNo={int(a['onbidPbancNo'])}&pbctNo={int(a['pbctNo'])}"


def onbid(db):
    known = {x["item_no"] for x in db if x["source_name"] == "온비드"}
    track = known | {"2026-0700-039549"}
    todo = {}

    def add(a, force=False):
        title = " ".join(clean(a.get(k)) for k in ("onbidPbancNm", "onbidCltrNm"))
        org = clean(a.get("regOrgNm"))
        if not force and (
            EXCLUDE.search(title)
            or not (EQUIP.search(title) or GENERAL.search(org + title))
        ):
            return
        if a.get("dspsMthodNm") not in (None, "매각"):
            return
        url = detail(a)
        rows = todo.setdefault(url, {})
        key = item(a)
        if key or not rows:
            rows[key] = a

    for kind, label in [
        ("bidRslt", "입찰결과"),
        ("bidCltr", "진행물건"),
        ("pbanc", "진행공고"),
        ("pbancRslt", "공고결과"),
    ]:
        src = "온비드 " + label
        if os.getenv("TRACK_ONLY") and not kind.startswith("bid"):
            continue
        seen = set()
        for word in sorted(track) if kind.startswith("bid") else []:
            try:
                for a in search(kind, word, False):
                    if item(a) == word:
                        add(a, True)
                        seen.add((detail(a), word))
            except Exception as e:
                fail(src, word + " " + str(e))
        for word in [] if os.getenv("TRACK_ONLY") else TERMS:
            try:
                for a in search(kind, word):
                    seen.add((detail(a), item(a)))
                    add(a)
            except Exception as e:
                fail(src, word + " " + str(e))
        stat(src)["조회"] = len(seen)
        print(src, len(seen), len(todo), file=sys.stderr)
    src = "온비드 상세"
    print(src, len(todo), file=sys.stderr)
    # Exact item lookups and device-specific notices are visited before broad disposal searches.
    ordered = sorted(
        todo.items(),
        key=lambda entry: (
            0
            if track.intersection(entry[1])
            else 1
            if any(
                EQUIP.search(
                    clean(a.get("onbidCltrNm")) + " " + clean(a.get("onbidPbancNm"))
                )
                for a in entry[1].values()
            )
            else 2
        ),
    )
    for i, (url, rows) in enumerate(ordered):
        if (
            i
            and (
                datetime.now() - datetime.fromisoformat(report["시작"])
            ).total_seconds()
            > 5280
        ):
            fail(src, f"시간 상한, 상세 {len(todo) - i}건 미처리")
            break
        try:
            if i % 20 == 0:
                print(src, i, datetime.now().isoformat(), file=sys.stderr)
            s = fetch(url).decode()
            no = re.search('getPbancMngNo">([0-9-]+)', s)[1]
            posted = re.search(
                r'공고일</span>.*?class="txt01">(\d{4}-\d{2}-\d{2})', s, re.DOTALL
            )
            for row in rows.values():
                if posted and not row.get("pbancDt"):
                    row["pbancDt"] = posted[1]
            stat(src)["조회"] += 1
            links = [
                (
                    html.unescape(t.strip()),
                    DOWNLOAD + f"?atchFileLstNo={n}&atchSn={j}&hashCrpsNo={h}",
                )
                for n, j, h, t in re.findall(
                    r"""fn_chkPdfRead\('(\d+)','(\d+)','[^']*','[^']+','(\w+)'\);.*?class="txt01">([^<]+)""",
                    s,
                    re.DOTALL,
                )
            ]
            evidence = inspect_files(src, no, links)
            if evidence:
                report.setdefault("문서근거", {})[no] = evidence
            if not links and "fn_chkPdfRead('" in s:
                fail(src, no + " 첨부 구조 확인")
            for key, a in rows.items():
                if a.get("pbancMngNo") and a["pbancMngNo"] != no:
                    fail(src, no + " 공고번호 불일치")
                    continue
                title = clean(a.get("onbidCltrNm"))
                notice = clean(a.get("onbidPbancNm"))
                if not (key in track or EQUIP.search(title + notice) or evidence):
                    continue
                if key and re.fullmatch(r"\d{4}-\d{4}-\d{6}", key):
                    fields = [
                        "regOrgNm",
                        "sdnm",
                        "pbctBgngDt",
                        "pbctDdlnDt",
                        "pbctExctDt",
                        "pbctStatNm",
                        "exctStatNm",
                        "lowstBidPrc",
                        "onbidBidAmt",
                        "cltrApslEvlAvgAmt",
                        "batcBidYn",
                        "pbancDt",
                        "dspsMthodNm",
                    ]
                    observed.setdefault(key, {})[no] = dict(
                        {k: a.get(k) for k in fields},
                        title=title,
                        notice=notice,
                        url=url,
                        resultUrl=SEARCH
                        + f"?swd={key}&srchDiv=bidRslt&pageIndex=1&pageUnit=50"
                        if a.get("pbctStatNm")
                        else None,
                    )
                if (
                    key not in known
                    and (key or len(rows) == 1)
                    and not any(k in known for k in rows)
                ):
                    report["검토"].append([no, key, notice, title, url, evidence])
        except Exception as e:
            fail(src, url + " " + str(e))
    for key in track - observed.keys():
        fail(src, key + " 물건 미확인")


def board(src, url, existing):
    seen = set()

    def visit(link, title):
        if link in seen:
            return
        seen.add(link)
        try:
            if urlsplit(link).hostname != urlsplit(url).hostname or not link.startswith(
                "https://"
            ):
                raise ValueError("외부 도메인")
            soup = BeautifulSoup(fetch(link).decode("utf-8", "replace"), "html.parser")
            text = soup.get_text(" ", strip=True)
            if src == "연세의료원":
                no = re.search(r"\bBD\d{9}\b", text)[0]
                links = [
                    (a.get_text(strip=True), a["href"])
                    for a in soup.select("a[href]")
                    if re.fullmatch(
                        r"https://sevit\.yuhs\.ac/rest/api/download\.do\?id=[a-f0-9-]{36}-file",
                        a["href"],
                    )
                ]
            else:
                no = link
                links = []
                for a in soup.select("a[href]"):
                    href = urljoin(link, a["href"])
                    if (
                        re.search(r"download|mode=fdn|fileDown", href, re.IGNORECASE)
                        and urlsplit(href).netloc == urlsplit(link).netloc
                        and href.startswith("https://")
                    ):
                        links.append((a.get_text(strip=True), href))
            ev = inspect_files(src, no, links, src == "연세의료원")
            if not links and re.search("첨부파일|다운로드", text):
                fail(src, "첨부 링크 확인 필요 " + link)
            if ev or EQUIP.search(title) or no in existing:
                report["검토"].append(
                    [
                        no,
                        src,
                        title,
                        link,
                        ev,
                        [
                            s[:120]
                            for s in soup.stripped_strings
                            if re.search("유찰|낙찰|취소", s)
                        ][:6],
                    ]
                )
        except Exception as e:
            fail(src, link + " " + str(e))

    for link in existing.values():
        stat(src)["조회"] += 1
        visit(link, "기존 미결")
    if os.getenv("TRACK_ONLY"):
        return
    try:
        for title, link in listings(src, url, fetch, str(START)):
            stat(src)["조회"] += 1
            if re.search(
                "매각|불용|처분|양도|폐기|매각결과", title
            ) and not EXCLUDE.search(title):
                if link:
                    visit(link, title)
                else:
                    fail(src, "상세 비공개 또는 링크 미확인 " + title)
    except Exception as e:
        fail(src, e)
    print(src, stat(src)["조회"], file=sys.stderr)


if __name__ == "__main__":
    inp = json.load(sys.stdin)
    previous = inp.get("cache", {})
    db = inp["rows"]
    existing = {
        e["no"]: e["url"]
        for x in db
        if not x["result_label"]
        for e in x["events"]
        if e.get("url", "").startswith("https://recruit.severance.healthcare/news/")
    }
    board("연세의료원", SEV, existing)
    for src, url in ({} if os.getenv("TRACK_ONLY") else BOARDS).items():
        board(src, url, {})
    onbid(db)
    report["대상URL"] = {"온비드": SEARCH, "연세의료원": SEV}
    if not os.getenv("TRACK_ONLY"):
        report["대상URL"].update(BOARDS)
    report["범위"] = "기등록 및 참고 장비" if os.getenv("TRACK_ONLY") else "전체"
    report["사이트수"] = 1 + sum(not k.startswith("온비드") for k in report["출처"])
    report["공고수"] = stat("온비드 상세")["조회"] + sum(
        v["조회"] for k, v in report["출처"].items() if not k.startswith("온비드")
    )
    json.dump(
        dict(
            report=report,
            observed=observed,
            attachments=attachments,
            cache=cache,
            version=inp["version"],
        ),
        sys.stdout,
        ensure_ascii=False,
    )
