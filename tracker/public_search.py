"""Read the public listing produced by the visible G2B search form."""

import re
import sys
from datetime import date, timedelta
from urllib.parse import urljoin


def g2b(page, start, result):
    page.wait_for_timeout(8200)
    for _ in range(8):
        buttons = page.locator(
            '[role=dialog] a[id$="_close"]:visible,[role=dialog] button[id$="_close"]:visible'
        )
        if not buttons.count():
            break
        buttons.last.press("Enter")
        page.wait_for_timeout(200)
    page.get_by_text("입찰", exact=True).filter(visible=True).first.hover()
    page.wait_for_timeout(800)
    page.get_by_text("입찰공고목록", exact=True).filter(visible=True).first.click()
    page.wait_for_timeout(4000)
    page.locator("select[id$=sbxRecordCountPerPage1]:visible").select_option(
        label="100"
    )
    page.wait_for_timeout(600)
    box = page.locator('input[title="입찰마감제외"]:visible').first
    if box.is_checked():
        box.press("Space")
    seen = set()

    def search(word, first, last):
        page.locator('input[title="공고명"]:visible').first.fill(word)
        fields = [("Str", first), ("End", last)]
        if page.locator(
            'input[id$="ibxEndDay"]:visible'
        ).first.input_value() < first.strftime("%Y/%m/%d"):
            fields.reverse()
        for sel, day in fields:
            field = page.locator('input[id$="ibx' + sel + 'Day"]:visible').first
            if field.input_value() == day.strftime("%Y/%m/%d"):
                continue
            field.focus()
            field.press("Control+a")
            field.press_sequentially(day.strftime("%Y%m%d"), delay=45)
            field.press("Tab")
            page.wait_for_timeout(350)
            if field.input_value() != day.strftime("%Y/%m/%d"):
                raise ValueError(f"검색 날짜 불일치 {sel} {day} {field.input_value()}")
        with page.expect_response(
            lambda r: (
                r.url.startswith("https://www.g2b.go.kr/")
                and "selectBidPbacScrollTypeList.do" in r.url
            )
        ) as response:
            page.locator('input[value="검색"]:visible').first.click()
        payload = response.value.json()
        if str(payload["ErrorCode"]) not in ("0", "0000") or not isinstance(
            payload.get("result"), list
        ):
            raise ValueError("검색 결과 확인 실패")
        rows = payload["result"]
        if len(rows) >= 100:
            if first == last:
                raise ValueError("하루 100건 이상")
            middle = first + (last - first) // 2
            search(word, first, middle)
            search(word, middle + timedelta(days=1), last)
            return
        for row in rows:
            number = row["bidPbancUntyNoOrd"]
            title = row["bidPbancNm"]
            day = row["pbancPstgDt"][:10].replace("/", "-")
            if not str(first) <= day <= str(last):
                raise ValueError("응답 날짜 불일치")
            if number in seen:
                continue
            seen.add(number)
            record = [title, number, day]
            result["items"].append(record)
            if re.search(
                "의료|병원|의무|연구장비|자기공명|단층|MRI|CT|보건", title, re.I
            ):
                result["review"].append(record)
        page.wait_for_timeout(1200)

    first = date.fromisoformat(start)
    while first <= date.today():
        last = min(date.today(), first + timedelta(days=26))
        for word in ["매각", "불용"]:
            search(word, first, last)
        first = last + timedelta(days=1)

    for record in result.pop("retry", []):
        if record[1] not in seen:
            result["review"].append(record)
    result["listed"] = True
    g2b_details(page, result)


def jeju(page, start, result):
    url = page.url
    seen = set()
    for i in range(1, 101):
        if i > 1:
            page.goto(url + "?pageIndex=" + str(i), wait_until="domcontentloaded")
        rows = page.locator("tbody tr").evaluate_all(
            """rows=>rows.map(row=>[row.innerText,row.querySelector('a')?.innerText,row.querySelector('a')?.getAttribute('href')])"""
        )
        if not rows:
            raise ValueError("목록 미확인")
        for text, title, href in rows:
            posted = re.search(r"20\d\d-\d\d-\d\d", text)
            if not posted or not href:
                raise ValueError("공고일 확인 필요")
            day = posted[0]
            if day < start:
                return
            if href in seen:
                raise ValueError("목록 반복")
            seen.add(href)
            no = re.search(r"fn_search_detail\('(\d+)'\)", href)[1]
            link = urljoin(url, "view.do?bidPbancSn=" + no)
            result["items"].append([title, link, day])
            if re.search("불용|매각|처분", title):
                result["review"].append([title, link, day])
                page.goto(link, wait_until="domcontentloaded")
                files = page.locator("a.board-file__link")
                if not files.count() and "첨부" in page.locator("body").inner_text():
                    result["errors"].append("첨부 검토 필요 " + link)
                for index in range(files.count()):
                    downloads = []

                    def watch(tab):
                        tab.on("download", lambda download: downloads.append(download))

                    page.context.on("page", watch)
                    try:
                        files.nth(index).click(timeout=5000)
                        for _ in range(80):
                            page.wait_for_timeout(150)
                            if downloads:
                                break
                        if not downloads:
                            raise ValueError("첨부 응답 없음")
                        keep_download(result, link, downloads[0])
                    except Exception as e:
                        result["errors"].append(link + " " + type(e).__name__)
                    finally:
                        page.context.remove_listener("page", watch)
                        for tab in page.context.pages:
                            if tab != page:
                                tab.close()
    raise ValueError("100페이지 상한")


def keep_download(result, number, download):
    import base64

    try:
        path = download.path()
        length = path.stat().st_size
        if length > 24 * 1024**2 or result.get("bytes", 0) + length > 48 * 1024**2:
            raise ValueError("첨부 용량 상한")
        result["bytes"] = result.get("bytes", 0) + length
        result.setdefault("files", []).append(
            [
                number,
                download.suggested_filename,
                base64.b64encode(path.read_bytes()).decode("ascii"),
            ]
        )
    finally:
        download.delete()


def close_announcements(page):
    for _ in range(8):
        dialogs = page.locator("[role=dialog]:visible").filter(
            has_text=re.compile("공지사항|업로드 제한 조치|알림")
        )
        buttons = dialogs.locator(
            'a[id$="_close"]:visible,button[id$="_close"]:visible'
        )
        if not buttons.count():
            break
        buttons.last.press("Enter")
        page.wait_for_timeout(200)


def g2b_details(page, result):
    import html

    for raw, number, day in result["review"]:
        title = html.unescape(raw).strip()
        if re.search("구급차|검진차량", title):
            continue
        try:
            code, seq = number.split("-")
            if not re.fullmatch(r"R[0-9]{2}[A-Z]{2}[0-9]{8}", code) or not re.fullmatch(
                r"\d{3}", seq
            ):
                raise ValueError("공고번호 형식")
            link = "https://www.g2b.go.kr/"
            field = page.locator('input[title="입찰공고번호"]:visible').first
            field.fill(code)
            with page.expect_response(
                lambda r: (
                    r.url.startswith(link) and "selectBidPbacScrollTypeList.do" in r.url
                )
            ) as response:
                page.locator('input[value="검색"]:visible').first.click()
            rows = response.value.json()["result"]
            selected = next(a for a in rows if a["bidPbancUntyNoOrd"] == number)
            if html.unescape(selected["bidPbancNm"]).strip() != title:
                raise ValueError("목록 제목 불일치")
            page.wait_for_timeout(700)
            page.locator("tr:visible").filter(has_text=number).locator("a").filter(
                has_text=title
            ).first.click(timeout=6000)
            page.get_by_text("공고일반", exact=True).filter(
                visible=True
            ).first.wait_for()
            page.wait_for_timeout(1800)
            close_announcements(page)
            text = page.locator("body").inner_text()
            if title not in text:
                raise ValueError("상세 제목 불일치")
            reference = re.search(r"\bBD\d{9}\b", text)
            result.setdefault("details", []).append(
                dict(
                    no=number,
                    title=title,
                    day=day,
                    url=link,
                    status=selected.get("pbancSttsNm"),
                    ref=reference[0] if reference else None,
                )
            )
            cells = page.locator("td[col_id=orgnlAtchFileNm]:visible")
            if not cells.count() and not reference:
                if re.search(
                    "X-RAY UNIT, C-ARM, MOBILE", title, re.I
                ) and not re.search("MRI|CT|외 [0-9]", title, re.I):
                    result.setdefault("warnings", []).append(
                        number + " X선 장비 단독 공고 · 공개 첨부 없음"
                    )
                else:
                    result["errors"].append(number + " 첨부 미확인")
            for i in range(cells.count()):
                cell = cells.nth(i)
                if not cell.inner_text().strip():
                    continue
                try:
                    with page.expect_download(timeout=10000) as downloaded:
                        cell.dblclick(timeout=6000)
                    keep_download(result, number, downloaded.value)
                except Exception as e:
                    result["errors"].append(
                        number + " 다운로드 실패 " + type(e).__name__
                    )
        except Exception as e:
            result["errors"].append(number + " " + str(e).splitlines()[0][:90])
        finally:
            back = page.locator("input[id$=btnBackList]:visible")
            if back.count():
                back.first.click(timeout=5000)
                page.wait_for_timeout(1400)
        print(
            number, len(result.get("files", [])), result["errors"][-1:], file=sys.stderr
        )
