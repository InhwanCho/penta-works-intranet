"""Merge allowlisted Korean Onbid observations. Never infer an award from elapsed time."""

import re
from datetime import datetime

MODEL = [
    (
        "CT",
        "Siemens Healthineers",
        r"SOMATOM\s+(?:Definition\s+(?:AS\+|Flash|Edge)|Force|Drive|go\.\w+)",
    ),
    ("MRI", "Philips", r"(?:Achieva|Ingenia|Intera)\s+[13](?:\.\d)?\s*T"),
    ("MRI", "GE Healthcare", r"(?:Signa\s+\w+|Discovery MR\w+)\s+[13](?:\.\d)?\s*T"),
    ("CT", "GE Healthcare", r"(?:Optima\s+CT\d+|Revolution\s+(?:CT|EVO))"),
    ("MRI", "Siemens Healthineers", r"MAGNETOM\s+(?:Skyra|Avanto|Vida|Verio|Aera)"),
    ("CT", "Canon", r"Aquilion\s+(?:ONE|Prime|Lightning|\d+)"),
    ("PET-CT", "GE Healthcare", r"Discovery\s+(?:600|690|710|MI)\b"),
    ("PET-CT", "Siemens Healthineers", r"Biograph\s+(?:mCT|Vision)\b"),
]
BUNDLE = re.compile(r"일괄|외\s*\d|[2-9]\s*(대|종|식)|등\s*\d|묶음")
BLOCK = re.compile(
    r"부품|코일|튜브|수리|임대|구매|신규|유지보수|용역|도입|부속품만|부분품|폐기물|부품용|tube|coil|parts?",
    re.IGNORECASE,
)
RESULT_URL = r"https://www\.onbid\.co\.kr/op/cltrpbancinf/pbanc/pbancdtlinf/PbancDtlInqController/mvmnPbancDtl\.do\?onbidPbancNo=\d+&pbctNo=\d+"
FILE_URL = r"https://(?:www\.onbid\.co\.kr/op/cm/syc/filemng/filemngprcs/FileMngPrcsController/dnldFile\.do\?atchFileLstNo=\d+&atchSn=\d+&hashCrpsNo=[A-Za-z0-9]+|sevit\.yuhs\.ac/rest/api/download\.do\?id=[a-f0-9-]{36}-file)"


def positive(v):
    return int(v) if re.fullmatch(r"[1-9]\d{0,15}", str(v)) else None


def identify(a):
    title = a["title"]
    text = title + " " + a["notice"]
    if (
        BLOCK.search(text)
        or BUNDLE.search(text)
        or a["batcBidYn"] != "N"
        or "매각" not in text
    ):
        return
    found = [
        (m, brand, obj[0])
        for m, brand, pat in MODEL
        for obj in re.finditer(pat, title, re.IGNORECASE)
    ]
    if len(found) != 1 or re.search(r"외\s*\d|(?:^|\s)(?:[2-9]|\d{2,})\s*대", text):
        return
    modality, brand, model = found[0]
    if modality == "PET-CT" and not re.search(
        "PET[ /-]*CT|양전자", text, re.IGNORECASE
    ):
        return
    if model.upper().endswith("AS+"):
        model = "SOMATOM Definition AS+"
    return modality, brand, model


def valid(no, a):
    if not (
        re.fullmatch(r"\d{6}-\d{5}-\d\d", no)
        and re.fullmatch(RESULT_URL, a["url"])
        and a["dspsMthodNm"] == "매각"
        and a["pbancDt"]
        and a["pbctDdlnDt"]
    ):
        return False
    try:
        datetime.fromisoformat(a["pbancDt"])
        datetime.fromisoformat(a["pbctDdlnDt"])
        if a["pbctExctDt"]:
            datetime.fromisoformat(a["pbctExctDt"])
    except ValueError:
        return False
    return True


def apply_cancellations(db, report, changes):
    for record in report.get("나라장터상세", []):
        number, ref = record.get("no", ""), record.get("ref") or ""
        if (
            record.get("status") != "취소공고"
            or record.get("url") != "https://www.g2b.go.kr/"
            or not re.fullmatch(r"BD\d{9}", ref)
            or not re.fullmatch(r"R\d\d[A-Z]{2}\d{8}-\d{3}", number)
            or not re.search(r"매각|불용", record.get("title", ""))
        ):
            continue
        day = datetime.strptime(record["day"], "%Y-%m-%d").date()
        if day > datetime.now().date():
            continue
        for key, x in db.items():
            if x["source_name"] != "연세의료원":
                continue
            events = x["events"]
            notices = [
                e
                for e in events
                if e.get("no") == ref and e.get("status") in ("공고", "재공고")
            ]
            posted = day.strftime("%Y.%m.%d")
            if not notices or any(
                e.get("g2b") == number
                or (e["status"] == "취소" and e.get("round") == ref)
                for e in events
            ):
                continue
            if not any(
                e["date"] <= posted
                and e.get("url", "").startswith(
                    "https://recruit.severance.healthcare/news/"
                )
                for e in notices
            ):
                continue
            if key == ref and x["result_label"] and x["result_label"] != "취소":
                report["검토"].append([key, number, "기존 결과와 취소공고 충돌"])
                continue
            events.append(
                dict(
                    date=posted,
                    status="취소",
                    note=f"{ref} · 나라장터 {number}",
                    round=ref,
                    g2b=number,
                )
            )
            events.sort(key=lambda e: e["date"], reverse=True)
            if key == ref and not any(
                e.get("no") and e["date"] > posted for e in events
            ):
                x["result_label"] = "취소"
            changes.append(
                dict(
                    구분="갱신",
                    번호=key,
                    기관=x["facility"],
                    장비=x["modality"],
                    모델=x["model"],
                    가격=x["amount"],
                    기준=x["price_label"],
                    내용=[ref + " 취소 · " + number],
                    원문=[notices[0]["url"], record["url"]],
                )
            )


def merge(db, files, data):
    report = data["report"]
    # Keep separate evidence for individual assets even in a shared sale.
    report["장비후보"] = []
    for notice, evidence in report.get("문서근거", {}).items():
        for filename, url, digest, lines in evidence:
            for page, line in lines:
                for modality, maker, pattern in MODEL:
                    for model in re.finditer(pattern, line, re.I):
                        report["장비후보"].append(
                            dict(
                                공고=notice,
                                파일=filename,
                                위치=page,
                                종류=modality,
                                제조사=maker,
                                모델=model[0],
                                행=line,
                                해시=digest,
                                원문=url,
                            )
                        )
    notices = {e["no"]: k for k, x in db.items() for e in x["events"] if e.get("no")}
    changes = []
    duplicates = 0
    for key, values in data["observed"].items():
        if not re.fullmatch(r"\d{4}-\d{4}-\d{6}", key):
            continue
        rounds = sorted(
            ((n, a) for n, a in values.items() if valid(n, a)),
            key=lambda pair: (pair[1]["pbctDdlnDt"], pair[0]),
        )
        if not rounds:
            continue
        x = db.get(key)
        new = x is None
        no, a = rounds[-1]
        if new:
            # The operator may add reviewed facts bound to the exact public file.
            identity = identify(a)
            if any(
                set(data["attachments"].get(n, {})) & {f["digest"] for f in files}
                for n, _ in rounds
            ):
                report["검토"].append([key, no, "기존 물건과 첨부 일치", a["url"]])
                continue
            if (
                not identity
                or not a["regOrgNm"]
                or not a["sdnm"]
                or any(n in notices for n, _ in rounds)
            ):
                continue
            mod, brand, model = identity

            def institution(t):
                return re.sub(r"주식회사|사단법인|\(사\)|광역시|특별시|\s", "", t)

            if any(
                (
                    institution(y["facility"]) == institution(a["regOrgNm"])
                    or (
                        y["model"].casefold() == model.casefold()
                        and y["region"] == a["sdnm"]
                    )
                )
                and y["modality"] == mod
                for y in db.values()
            ):
                continue
            if any(
                identify(r) != identity or r["regOrgNm"] != a["regOrgNm"]
                for n, r in rounds
            ):
                continue
            x = dict(
                item_no=key,
                facility=a["regOrgNm"][:160],
                region=a["sdnm"][:24],
                manufacturer=brand,
                model=model,
                vintage="연식 미확인",
                modality=mod,
                source_name="온비드",
                bundled=0,
                events=[],
                deadline_kst=a["pbctDdlnDt"] + ":00",
                price_label="최저입찰가",
                amount=positive(a["lowstBidPrc"]),
                result_label=None,
                awarded_on=None,
                final_floor=None,
            )
            if (
                key == "2026-0700-039549"
                and no == "202607-24136-00"
                and "7964d68faffccfa43cdf26701c53e59c2e455e074aa553f77fe9ce4d7ae90740"
                in data["attachments"].get(no, {})
            ):
                x["vintage"] = "2010년 6월 15일 취득"
            db[key] = x
        if x["source_name"] != "온비드":
            continue
        edits = []
        events = x["events"]
        old_deadline = x["deadline_kst"][:16]
        for i, (no, a) in enumerate(rounds):
            if notices.get(no, key) != key:
                report["검토"].append([key, no, "다른 물건과 공고번호 공유", a["url"]])
                continue
            identity = identify(a)
            if identity and (
                identity[0] != x["modality"]
                or identity[1].split()[0] != x["manufacturer"].split()[0]
            ):
                report["검토"].append([key, no, "제조사 또는 장비 충돌", a["url"]])
                continue
            notices[no] = key
            floor = positive(a["lowstBidPrc"])
            posted = a["pbancDt"][:10].replace("-", ".")
            existing = next((e for e in events if e.get("no") == no), None)
            state = a["pbctStatNm"] or ""
            closed = (
                a["exctStatNm"] == "개찰완료"
                and a["pbctExctDt"]
                and a["pbctExctDt"] <= datetime.now().isoformat(" ")[:16]
            )
            status = (
                "취소"
                if state == "취소"
                else "유찰"
                if closed and state.startswith("유찰")
                else "낙찰"
                if closed and state == "낙찰"
                else None
            )
            recent = a["pbctDdlnDt"] >= old_deadline and i == len(rounds) - 1
            if not existing:
                label = (
                    "취소"
                    if status == "취소"
                    else (
                        "재공고"
                        if i or any(e["date"] < posted for e in events)
                        else "공고"
                    )
                )
                note = a["title"][:105] + (f" · 최저 {floor:,}원" if floor else "")
                if status == "취소":
                    note += " · 공고일 기준"
                events.append(
                    dict(
                        date=posted,
                        status=label,
                        note=note,
                        no=no,
                        url=a["url"],
                        start=a["pbctBgngDt"],
                        deadline=a["pbctDdlnDt"],
                        opening=a["pbctExctDt"],
                        floor=floor,
                        appraisal=positive(a["cltrApslEvlAvgAmt"]),
                    )
                )
                edits.append(no + " " + label)
            else:
                duplicates += 1
            if x["result_label"] != "낙찰" and recent and status != "취소":
                if a["pbctDdlnDt"] > old_deadline and not existing and floor:
                    x.update(
                        deadline_kst=a["pbctDdlnDt"] + ":00",
                        price_label="최저입찰가",
                        amount=floor,
                        result_label=None,
                    )
                elif (
                    existing
                    and floor
                    and x["amount"] != floor
                    and not status
                    and x["price_label"] == "최저입찰가"
                ):
                    if (
                        existing.get("floor") == x["amount"]
                        and existing.get("deadline") == a["pbctDdlnDt"]
                    ):
                        existing.setdefault("floorHistory", []).append(
                            existing["floor"]
                        )
                        existing["floor"] = floor
                        existing["note"] = a["title"][:105] + f" · 최저 {floor:,}원"
                        x.update(amount=floor)
                        edits.append(no + " 최저가 수정")
                    else:
                        report["검토"].append(
                            [key, no, "최저가 변경 확인", x["amount"], floor, a["url"]]
                        )
            if (
                status == "취소"
                and existing
                and not any(
                    e.get("round") == no
                    or (e.get("no") == no and e["status"] == "취소")
                    for e in events
                )
            ):
                events.append(
                    dict(
                        date=posted, status="취소", note="공고일 기준 · " + no, round=no
                    )
                )
                edits.append(no + " 취소")
            if (
                existing
                and existing.get("deadline")
                and existing["deadline"] != a["pbctDdlnDt"]
            ):
                report["검토"].append(
                    [
                        key,
                        no,
                        "마감일 변경",
                        existing["deadline"],
                        a["pbctDdlnDt"],
                        a["url"],
                    ]
                )
            if not status or status == "취소":
                continue
            date = a["pbctExctDt"][:10]
            amount = positive(a["onbidBidAmt"]) if status == "낙찰" else None
            bundle = (
                x["bundled"]
                or a["batcBidYn"] == "Y"
                or BUNDLE.search(a["title"] + " " + a["notice"])
            )
            if bundle:
                amount = None
            if not any(
                e["status"] == status
                and (e.get("no") == no or e["date"] == date.replace("-", "."))
                for e in events
            ):
                note = (
                    f"{amount:,}원"
                    if amount
                    else ("일괄 매각" if bundle else "온비드 개찰")
                )
                events.append(
                    dict(
                        date=date.replace("-", "."), status=status, note=note, round=no
                    )
                )
                edits.append(no + " " + status)
            if recent and status == "낙찰" and bundle and x["result_label"] != "낙찰":
                report["검토"].append(
                    [key, no, "일괄 낙찰, 개별 가격 미반영", a["onbidBidAmt"], a["url"]]
                )
            if recent and x["result_label"] != "낙찰":
                if status == "낙찰" and not bundle:
                    x.update(
                        result_label=status,
                        price_label="낙찰가",
                        amount=amount,
                        awarded_on=date,
                        final_floor=floor or x["final_floor"],
                    )
                    edits.append("낙찰 확인")
                elif status == "유찰" and x["result_label"] != "유찰":
                    x.update(result_label=status)
                    edits.append("유찰 확인")
            elif (
                recent
                and status == "낙찰"
                and amount
                and x["amount"] is None
                and x["price_label"] == "낙찰가"
            ):
                x.update(amount=amount)
                edits.append("낙찰가 확인")
        if edits:
            events.sort(key=lambda e: e["date"], reverse=True)
            changes.append(
                dict(
                    구분="신규" if new else "갱신",
                    번호=key,
                    기관=x["facility"],
                    장비=x["modality"],
                    모델=x["model"],
                    가격=x["amount"],
                    기준=x["price_label"],
                    내용=edits,
                    원문=[a["url"] for n, a in rounds if any(n in t for t in edits)]
                    or [a["url"]],
                )
            )
    apply_cancellations(db, report, changes)
    known = {(f["notice_no"], f["digest"]) for f in files}
    seq = {}
    for f in files:
        seq[f["notice_no"]] = max(seq.get(f["notice_no"], 0), f["seq"])
    for no, group in data["attachments"].items():
        if no not in notices:
            continue
        for digest, (name, url) in group.items():
            if (
                (no, digest) in known
                or not re.fullmatch(FILE_URL, url)
                or not re.fullmatch("[a-f0-9]{64}", digest)
            ):
                continue
            seq[no] = seq.get(no, 0) + 1
            files.append(
                dict(
                    notice_no=no,
                    seq=seq[no],
                    filename=name,
                    source_url=url,
                    digest=digest,
                )
            )
    report.update(
        변경=changes,
        신규=sum(c["구분"] == "신규" for c in changes),
        갱신=sum(c["구분"] == "갱신" for c in changes),
        중복제외=duplicates,
        미결=[
            k
            for k, x in db.items()
            if x["result_label"] != "취소"
            and (x["result_label"] != "낙찰" or not x["amount"])
        ],
        신규낙찰=sum("낙찰 확인" in c["내용"] for c in changes),
        유찰=sum(t.endswith(" 유찰") for c in changes for t in c["내용"]),
        재공고=sum(t.endswith(" 재공고") for c in changes for t in c["내용"]),
    )
