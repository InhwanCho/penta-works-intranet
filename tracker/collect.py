from schedule import scan, windows, plan, since
import base64
import copy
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
from boards import BOARDS, listings, DYNAMIC
from bs4 import BeautifulSoup
from files import EQUIP, MB, needs_full

BASE = "https://www.onbid.co.kr/op/"
SEARCH = BASE + "cltrpbancinf/toppagemng/unfsrch/UnfSrchController/srchUnf.do"
DETAIL = BASE + "cltrpbancinf/pbanc/pbancdtlinf/PbancDtlInqController/mvmnPbancDtl.do"
DOWNLOAD = BASE + "cm/syc/filemng/filemngprcs/FileMngPrcsController/dnldFile.do"
SEV = "https://recruit.severance.healthcare/news/bid-notice2list.do"
TODAY = datetime.now().date()
START = since(TODAY, 3)
state = {}
pending = {"gaps": {}, "details": {}, "boards": {}, "through": str(TODAY)}
TERMS = [
    "MRI",
    "CT",
    "PET-CT",
    "PET/CT",
    "MR System",
    "자기공명",
    "단층촬영",
    "양전자방출",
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
    "양전자",
    "전산화단층",
    "불용장비",
    "고정자산 매각",
]
GENERAL = re.compile(
    "의료|의무|보건|의과|병원|건강|군수|대학교|연구|국군|방사선|불용장비|의과학"
)
EXCLUDE = re.compile(
    "유지보수|임대|수리용역|신규도입|부품만|부품매각|구급차|단가계약|안압측정|치과용|덴탈|일반\\s*폐기물|폐기물\\s*처리"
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
archive = {}
archive_bytes = 0
cache = {}
previous = {}
session = requests.Session()
session.headers["Accept"] = (
    "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
)


PROTECTED_HWPX = "암호화된 HWPX · 본문 확인 불가"
DOCUMENT_WARNINGS = {
    4: "보호 문서(DRM)",
    5: PROTECTED_HWPX,
    6: "암호화된 Office 문서 · 본문 확인 불가",
    7: "미지원 통합문서 버전 · 원문 확인 필요",
}


def stat(src):
    return report["출처"].setdefault(src, {"조회": 0, "오류": [], "경고": []})


def fail(src, msg):
    warning = str(msg).endswith(tuple(DOCUMENT_WARNINGS.values())) or str(msg).startswith(
        ("종료 또는 상세 비공개", "종료 공고 상세 비공개")
    )
    errors = stat(src)["경고" if warning else "오류"]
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


def scan_file(data, full):
    with tempfile.TemporaryDirectory() as folder:
        proc = subprocess.Popen(
            [sys.executable, "files.py"] + (["--full"] if full else []),
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
            env=dict(os.environ, TMPDIR=folder),
        )
        try:
            # Scanned appraisals can require OCR on dozens of pages.
            timeout = 420 if data.startswith((b"%PDF-", b"PK")) else 65
            result = proc.communicate(data, timeout=timeout)[0]
        except subprocess.TimeoutExpired:
            os.killpg(proc.pid, signal.SIGKILL)
            proc.wait()
            raise ValueError("분석 시간 제한")
        if proc.returncode in DOCUMENT_WARNINGS:
            raise ValueError(DOCUMENT_WARNINGS[proc.returncode])
        if proc.returncode:
            raise ValueError("형식/추출 실패")
        return json.loads(result)


def analyse(data):
    return scan_file(data, False)["lines"]


def cached_scan(data, digest, full):
    result = cache.get(digest, previous.get(digest))
    # Before staged OCR every cached document had been scanned in full.
    if isinstance(result, list):
        result = dict(lines=result, partial=False,
                      expand=any(needs_full(line) for _, line in result))
    if result is None or (full and result["partial"]):
        result = scan_file(data, full)
        report["분석"] += 1
    else:
        report["캐시"] += 1
    cache[digest] = result
    return result


def inspect_files(src, no, links, store=True, supplied=None, context="", force_full=False):
    errors = 0
    evidence = []
    global archive_bytes
    full = force_full or needs_full(context) or any(needs_full(name) for name, _ in links)
    deferred = []
    queue = [(i, None) for i in range(len(links))]
    photo_seen = False
    # Append skipped previews only once if a later attachment changes the scope.
    for index, expected in queue:
        name, url = links[index]
        if not full and re.search(r"\.(jpe?g|png)$", name, re.I):
            if photo_seen:
                deferred.append((index, None))
                continue
        try:
            limit = (48 if src == "온비드 상세" else 24) * MB
            if isinstance(supplied, list):
                data = base64.b64decode(supplied[index], validate=True)
            else:
                data = fetch(url, limit=limit) if supplied is None else supplied
            if len(data) > limit:
                raise ValueError("크기 제한")
            digest = hashlib.sha256(data).hexdigest()
            if expected and digest != expected:
                raise ValueError("재분석 중 첨부 변경")
            result = cached_scan(data, digest, full)
            if data.startswith((b"\xff\xd8\xff", b"\x89PNG\r\n\x1a\n")):
                photo_seen = True
            info = result["lines"]
            if result["partial"]:
                deferred.append((index, digest))
            if not full and result["expand"]:
                full = True
                queue.extend(deferred)
                deferred.clear()
            if (
                not expected and src == "연세의료원"
                and re.fullmatch(r"BD\d{9}", no)
                and re.fullmatch(
                    r"https://sevit[.]yuhs[.]ac/rest/api/download[.]do[?]id=[a-f0-9-]{36}-file",
                    url,
                )
            ):
                if archive_bytes + len(data) > 72 * MB:
                    fail(src, "공개 첨부 보관 한도 초과")
                else:
                    archive_bytes += len(data)
                    archive[no + "-" + digest] = dict(
                        name=name[:255],
                        url=url,
                        content=base64.b64encode(data).decode("ascii"),
                    )
            if store:
                attachments.setdefault(no, {})[digest] = [name[:255], url]
            if any(EQUIP.search(line) for _, line in info):
                evidence.append([name, url, digest, info])
        except Exception as e:
            if str(e) not in tuple(DOCUMENT_WARNINGS.values()):
                errors += 1
            fail(src, f"{no} {name} {e}")
    if errors:
        stat(src)["첨부실패"] = stat(src).get("첨부실패", 0) + errors
    return evidence


def page_of(kind, word, start, end, page, unit):
    params = dict(
        swd=word,
        srchDiv=kind,
        pageIndex=page,
        pageUnit=unit,
        pageSize=unit,
        sortSq="DESC",
    )
    if start:
        for prefix in ("opbdDt", "pbancDt"):
            params.update(
                {
                    prefix + "Div": "0004",
                    prefix + "BgngYmd": str(start),
                    prefix + "EndYmd": str(end),
                }
            )
    d = json.loads(fetch(SEARCH, params=params, limit=12 * MB))
    return int(d["paginationInfo"]["totalRecordCount"]), d["unfSrchOtptVO"][
        kind + "SrchRslt"
    ] or []


def clean(t):
    return html.unescape(re.sub("<[^>]*>", "", t or "")).strip()


def item(a):
    return (a.get("scrnIndctCltrMngNo") or "").split("|")[0]


def detail(a):
    return DETAIL + f"?onbidPbancNo={int(a['onbidPbancNo'])}&pbctNo={int(a['pbctNo'])}"


def onbid(db):
    known = {x["item_no"] for x in db if x["source_name"] == "온비드"}
    tracked = bool(os.getenv("TRACK_ONLY"))
    track = {
        x["item_no"]
        for x in db
        if x["item_no"] in known
        and (
            tracked
            or report["범위"] in ("전체", "월간")
            or x["result_label"] != "낙찰"
            or not x["amount"]
        )
    }
    todo = {} if tracked else copy.deepcopy(state.get("details", {}))
    report["분할"] = 0
    report["재시도상세"] = len(todo)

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
            rows[key] = {
                k: a.get(k)
                for k in "regOrgNm sdnm pbctBgngDt pbctDdlnDt pbctExctDt pbctStatNm exctStatNm lowstBidPrc onbidBidAmt cltrApslEvlAvgAmt batcBidYn pbancDt dspsMthodNm onbidCltrNm onbidPbancNm pbancMngNo onbidPbancNo pbctNo".split()
            }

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

        def split():
            report["분할"] += 1

        for word in sorted(track) if kind.startswith("bid") else []:

            def exact(a):
                if item(a) == word:
                    add(a, True)
                    seen.add((detail(a), word))

            scan(
                TODAY,
                TODAY,
                lambda a, b, p, n: page_of(kind, word, None, None, p, n),
                exact,
                lambda a, b, e: fail(src, word + " " + e),
                split,
            )
        for word in [] if tracked else TERMS:
            token = kind + "/" + word

            def take(a):
                seen.add((detail(a), item(a)))
                add(a)

            def miss(a, b, reason):
                pending["gaps"].setdefault(token, []).append([str(a), str(b)])
                fail(src, f"{word} {a}~{b} {reason}")

            # Live lots ignore calendar parameters. Read this changing list once.
            spans = (
                [(TODAY, TODAY)]
                if kind == "bidCltr"
                else windows(START, TODAY, state.get("gaps", {}).get(token, []))
            )
            for first, last in spans:
                scan(
                    first,
                    last,
                    lambda a, b, p, n: page_of(
                        kind, word, None if kind == "bidCltr" else a, b, p, n
                    ),
                    take,
                    miss,
                    split,
                )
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
            pending["details"].update(ordered[i:])
            fail(src, f"시간 상한, 상세 {len(todo) - i}건 미처리")
            break
        try:
            if i % 20 == 0:
                print(src, i, datetime.now().isoformat(), file=sys.stderr)
            if not url.startswith(DETAIL + "?") or url != detail(
                next(iter(rows.values()))
            ):
                raise ValueError("공고 주소 확인")
            before = stat(src).get("첨부실패", 0)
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
            context = " ".join(
                clean(a.get(k)) for a in rows.values()
                for k in ("onbidCltrNm", "onbidPbancNm")
            )
            if len(rows) > 1 or any(a.get("batcBidYn") == "Y" for a in rows.values()):
                context += " 일괄"
            evidence = inspect_files(
                src, no, links, context=context, force_full=bool(known.intersection(rows))
            )
            if stat(src).get("첨부실패", 0) > before:
                pending["details"][url] = rows
            if evidence:
                report.setdefault("문서근거", {})[no] = evidence
            if not links and re.search(r"fn_chkPdfRead\('\d", s):
                pending["details"][url] = rows
                fail(src, no + " 첨부 구조 확인")
            for key, a in rows.items():
                if a.get("pbancMngNo") and a["pbancMngNo"] != no:
                    pending["details"][url] = rows
                    fail(src, no + " 공고번호 불일치")
                    continue
                title = clean(a.get("onbidCltrNm"))
                notice = clean(a.get("onbidPbancNm"))
                if not (key in known or EQUIP.search(title + notice) or evidence):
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
            pending["details"][url] = rows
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
            document = fetch(link)
            soup = BeautifulSoup(document.decode("utf-8", "replace"), "html.parser")
            text = soup.get_text(" ", strip=True)
            if src == "연세의료원":
                no = re.search(r"\bBD\d{9}\b", text)[0]
                global archive_bytes
                if len(document) <= 5 * MB and archive_bytes + len(document) <= 72 * MB:
                    archive_bytes += len(document)
                    archive[no + "-" + hashlib.sha256(document).hexdigest()] = dict(
                        name=no + ".html",
                        url=link,
                        content=base64.b64encode(document).decode("ascii"),
                    )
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
                    if src in ("보훈공단", "인천보훈병원"):
                        match = re.fullmatch(
                            r"fn_fileDownload\('([a-f0-9]{32})', *'(main|incheon)'\);?",
                            a.get("onclick", ""),
                        )
                        if match:
                            href = urljoin(
                                link,
                                f"/common/nttFileDownload.do?fileKey={match[1]}&bbsSysId={match[2]}",
                            )
                    if (
                        re.search(r"download|mode=fdn|fileDown", href, re.IGNORECASE)
                        and urlsplit(href).netloc == urlsplit(link).netloc
                        and href.startswith("https://")
                    ):
                        links.append((a.get_text(strip=True), href))
            ev = inspect_files(
                src, no, links, src == "연세의료원", context=title, force_full=no in existing
            )
            if (
                not links
                and re.search("첨부파일|다운로드", text)
                and not (
                    soup.select_one(".bbsV_file")
                    and not soup.select_one(".bbsV_file li")
                )
            ):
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
    start = min(str(START), state.get("boards", {}).get(src, str(START)))
    stat(src)["시작일"] = start
    try:
        for title, link in listings(src, url, fetch, start):
            stat(src)["조회"] += 1
            if re.search(
                "매각|불용|처분|양도|폐기|매각결과", title
            ) and not EXCLUDE.search(title):
                if (
                    src in ("보훈공단", "인천보훈병원")
                    and re.search(
                        "음식물류 폐기물|의료폐기물 전용용기|전산비품|카니발[0-9]{4}|이동형 엑스선 투시촬영장치",
                        title,
                    )
                    and not EQUIP.search(title)
                    and not re.search(r"외\s*\d|일괄", title)
                ):
                    continue
                if link:
                    visit(link, title)
                else:
                    fail(
                        src,
                        (
                            "종료 공고 상세 비공개 "
                            if src == "연세의료원"
                            else "상세 링크 미확인 "
                        )
                        + title,
                    )
    except Exception as e:
        fail(src, e)
    if stat(src)["오류"]:
        pending["boards"][src] = start
    print(src, stat(src)["조회"], file=sys.stderr)


def dynamic(src, row, start):
    stat(src).update(조회=len(row.get("items", [])), 시작일=start)
    report["검토"].extend([[src, *item] for item in row.get("review", [])])
    stat(src)["경고"].extend(row.get("warnings", [])[:25])
    for error in row.get("errors", []):
        fail(src, error)
    if src == "나라장터":
        report["나라장터상세"] = row.get("details", [])
    groups = {}
    for notice, filename, encoded in row.get("files", []):
        groups.setdefault(notice, []).append((filename, encoded))
    for notice, group in groups.items():
        context = " ".join(str(r[0]) for r in row.get("review", []) if str(notice) in str(r[1]))
        evidence = inspect_files(
            src, notice, [(name, BOARDS[src]) for name, _ in group],
            False, [encoded for _, encoded in group], context=context,
        )
        if evidence:
            report.setdefault("문서근거", {}).setdefault(notice, []).extend(evidence)
    if stat(src)["오류"]:
        if src == "나라장터":
            pending["g2b"] = state.get("g2b", [])
            if row.get("listed"):
                errors = row.get("errors", []) + stat(src)["오류"]
                retry = [
                    record
                    for record in row["review"]
                    if any(error.startswith(record[1]) for error in errors)
                ]
                if (
                    retry
                    and len(stat(src)["오류"]) < 25
                    and all(
                        any(error.startswith(record[1]) for record in retry)
                        for error in errors
                    )
                ):
                    pending["g2b"] = retry
                    return
        pending["boards"][src] = start


def other_sites(inp, extra):
    global previous, state, START

    previous = inp.get("cache", {})
    db = inp["rows"]
    state = inp.get("state", {})
    scope, START = plan(TODAY, state.get("through"), bool(os.getenv("FULL_SCAN")))
    report.update(
        범위="기등록" if os.getenv("TRACK_ONLY") else scope,
        기간=[str(START), str(TODAY)],
    )
    existing = {
        e["no"]: e["url"]
        for x in db
        if not x["result_label"]
        for e in x["events"]
        if e.get("url", "").startswith("https://recruit.severance.healthcare/news/")
    }
    board("연세의료원", SEV, existing)
    for src, url in ({} if os.getenv("TRACK_ONLY") else BOARDS).items():
        start = min(str(START), state.get("boards", {}).get(src, str(START)))
        if src in DYNAMIC:
            row = extra.get(src, {"errors": ["외부 수집기 실행 실패"]})
            dynamic(src, row, start)
        else:
            board(src, url, {})
    report["대상URL"] = {"온비드": SEARCH, "연세의료원": SEV}
    if not os.getenv("TRACK_ONLY"):
        report["대상URL"].update(BOARDS)
    report["재처리구간"] = pending["gaps"]
    report["미완료상세"] = len(pending["details"])
    report["사이트수"] = 1 + sum(not k.startswith("온비드") for k in report["출처"])
    report["공고수"] = stat("온비드 상세")["조회"] + sum(
        v["조회"] for k, v in report["출처"].items() if not k.startswith("온비드")
    )
    json.dump(
        dict(
            base=hashlib.sha256(
                json.dumps(state, ensure_ascii=False, sort_keys=True).encode()
            ).hexdigest(),
            archive=archive,
            state=pending,
            report=report,
            observed=observed,
            attachments=attachments,
            cache={**{k: v for k, v in previous.items() if k not in cache}, **cache},
            version=inp["version"],
        ),
        sys.stdout,
        ensure_ascii=False,
    )


if __name__ == "__main__":
    inp = json.loads(sys.stdin.readline())
    state = inp.get("state", {})
    scope, START = plan(TODAY, state.get("through"), bool(os.getenv("FULL_SCAN")))
    report["범위"] = "기등록" if os.getenv("TRACK_ONLY") else scope
    if "--dates" in sys.argv:
        print(
            json.dumps(
                {
                    k: min(str(START), state.get("boards", {}).get(k, str(START)))
                    for k in DYNAMIC
                }
                | {"_g2b": state.get("g2b", [])}
            )
        )
    else:
        extra = json.loads(sys.stdin.readline() or "{}")
        api_result = sys.stdin.readline()
        if api_result:
            api = json.loads(api_result)
            browser = extra.get("나라장터", {})
            if not browser or (browser.get("errors") and not browser.get("items")):
                api.setdefault("errors", []).append("공개 화면 상세 조회 실패")
                extra["나라장터"] = api
            elif not api["errors"]:
                browser.setdefault("review", []).extend(api.get("review", []))
            else:
                browser.setdefault("warnings", []).append(
                    "공식 API 일부 실패 · 공개 화면 사용"
                )
        previous = inp.get("cache", {})
        onbid(inp["rows"])
        other_sites(inp, extra)
