"""Public, read-only dynamic boards. Container receives dates only."""

import json
import re
import sys
from urllib.parse import urljoin, urlsplit
from playwright.sync_api import sync_playwright
from boards import BOARDS, DYNAMIC


def crawl(page, name, start, result):
    url = BOARDS[name]
    samsung = name == "삼성서울병원"
    page.set_default_timeout(16000)
    page.goto(url, wait_until="domcontentloaded", timeout=30000)
    if name == "나라장터":
        from public_search import g2b

        return g2b(page, start, result)
    if name == "제주대병원":
        from public_search import jeju

        return jeju(page, start, result)
    seen = set()
    selector = "tbody tr" if samsung else "tbody tr:has(.tit a)"
    items = result["items"]
    for number in range(1, 101):
        if number > 1:
            if samsung:
                page.goto(
                    url.split("?")[0] + "?pageno=" + str(number),
                    wait_until="domcontentloaded",
                )
            else:
                link = page.locator("ul.page a").filter(
                    has_text=re.compile("^" + str(number) + "$")
                )
                if not link.count():
                    raise ValueError("다음 페이지 확인 필요")
                page.locator("div.tit").first.wait_for()
                link.first.click()
                page.wait_for_function(
                    "n=>document.querySelector('ul.page li.active a')?.innerText.trim()===String(n)",
                    arg=number,
                )
                page.wait_for_timeout(450)
        page.wait_for_selector(selector)
        rows = page.locator(selector).evaluate_all(
            """rows=>rows.map(row=>[row.innerText,row.querySelector('a')?.innerText,row.querySelector('a')?.getAttribute('href')])"""
        )
        days = []
        for text, title, href in rows:
            match = re.search(r"20\d\d-\d\d-\d\d", text)
            if not title or not href or not match:
                continue
            day = match[0]
            days.append(day)
            if day < start or text in seen:
                continue
            seen.add(text)
            if samsung:
                code = re.fullmatch(
                    r"javascript:biddingdetailviewmain\('([A-Za-z0-9+/=]+)'\)", href
                )
                href = "detailViewMain.do?pagecode=" + code[1] if code else ""
            if href.startswith("javascript:"):
                items.append([title, "", day])
                continue
            link = urljoin(url, href) if href else ""
            if urlsplit(link).netloc != urlsplit(url).netloc:
                raise ValueError("상세 경로 확인 필요")
            items.append([title, link, day])
        if not days:
            raise ValueError("목록 날짜 확인 실패")
        if max(days) < start or (len(days) >= 2 and max(days[-2:]) < start):
            break
        if len(rows) < 10:
            break
    else:
        raise ValueError("페이지 상한")
    for title, link, day in items:
        if not re.search("불용|매각|처분|양도|폐기 대상", title):
            continue
        if not link.startswith("https://"):
            result["errors"].append("종료 또는 상세 비공개 " + title)
            continue
        page.goto(link, wait_until="domcontentloaded")
        page.wait_for_timeout(1500)
        body = page.locator("body").inner_text()
        if not re.search("불용|매각|처분|양도|폐기 대상", body):
            raise ValueError("상세 본문 미확인")
        result["review"].append([day, title, link])
        if re.search("첨부파일|다운로드", body):
            result["errors"].append("동적 첨부 검토 필요 " + link)


def main(starts):
    output = {}
    with sync_playwright() as pw:
        browser = pw.chromium.launch(
            executable_path="/usr/bin/chromium", args=["--disable-dev-shm-usage"]
        )
        for name in DYNAMIC:
            if name not in starts:
                continue
            page = browser.new_page(locale="ko-KR", accept_downloads=True)
            result = output[name] = dict(items=[], review=[], errors=[])
            if name == "나라장터":
                result["retry"] = starts.get("_g2b", [])
            try:
                crawl(page, name, starts[name], result)
            except Exception as e:
                result["errors"].append(str(e).splitlines()[0][:140])
            finally:
                page.close()
            print(name, len(result["items"]), result["errors"][:1], file=sys.stderr)
        browser.close()
    return output


if __name__ == "__main__":
    print(json.dumps(main(json.load(sys.stdin)), ensure_ascii=False))
