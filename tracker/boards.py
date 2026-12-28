BOARDS = {
    "나라장터": "https://www.g2b.go.kr/",
    "근로복지공단": "https://www.comwel.or.kr/comwel/noti/cont.jsp",
    "서울의료원": "https://www.seoulmc.or.kr/pms/board/list.do?boardidn=127&decorator=pmsweb&menucdv=06040300&sitecdv=S0000100",
    "부산의료원": "https://www.busanmc.or.kr/busanmc/index.php?pCode=bid_info1&pg=1",
    "보훈공단": "https://www.bohun.or.kr/main/na/ntt/selectNttList.do?mi=32388&bbsId=1160",
    "인천보훈병원": "https://www.bohun.or.kr/incheon/na/ntt/selectNttList.do?mi=33640&bbsId=1160",
    "서울대병원": "https://www.snuh.org/board/B004/list.do",
    "분당서울대병원": "https://www.snubh.org/intro/news/bid/list.do?cPage=1",
    "서울아산병원": "https://www.amc.seoul.kr/asan/information/tender/tenderList.do?pageIndex=1",
    **{
        "고려대" + n: f"https://{h}.kumc.or.kr/kr/NEWS_TENDER/list.do"
        for h, n in [("anam", "안암"), ("guro", "구로"), ("ansan", "안산")]
    },
    "전북대병원": "https://www.jbuh.co.kr/prog/bidPbanc/main/sub04_03/list.do",
    "삼성서울병원": "https://srm.samsunghospital.com/srm/biddingList.do?pageno=1",
    "부산대병원": "https://www.pnuh.or.kr/pnuh/hospital/forum/bidding-information.do",
    "충남대병원": "https://www.cnuh.co.kr/prog/bid/list.do",
    "제주대병원": "https://www.jejunuh.co.kr/prog/pbanc/main/sub05_03_04/list.do",
    "제주대구매": "https://jps.jejunuh.co.kr/mb/mb3210.ep?boardGb=02",
}

import re
from urllib.parse import urljoin


def resolve(src, url, a):
    target = a.get("href", "")
    if a.has_attr("data-id"):
        return url.replace("selectNttList", "selectNttInfo") + "&nttSn=" + a["data-id"]
    if a.has_attr("data-key-no"):
        return urljoin(url, "view.do?bidId=" + a["data-key-no"])
    for marker, route in [
        ("viewPage", "view.do?bbs_no="),
        ("fn_search_detail", "view.do?bidPbancSn="),
        ("BNO", "view.do?BNO="),
        ("fnDetail", "tenderDetail.do?tenderId="),
        ("gotoView", "detail.do?boardidn=127&boardseqn="),
    ]:
        code = target + a.get("onclick", "")
        if marker in code:
            return urljoin(url, route + re.findall(r"\d+", code)[-1])
    if target.startswith(("#", "javascript:")):
        return ""
    return urljoin(url, target)


def listings(src, url, fetch, start):
    from bs4 import BeautifulSoup

    if src == "제주대구매":
        import json

        body = json.loads(
            fetch(
                url.replace("mb3210.ep?boardGb=02", "mb3210L.act"),
                post={"boardGb": "02", "step": "0"},
            )
        )
        if body["Result"]["Code"] != "0000":
            raise ValueError("공개 전자구매 조회 실패")
        for row in body["DATA"]:
            day = re.sub(r"[^0-9]", "", row["noticeDate"])
            if day >= start.replace("-", ""):
                yield (
                    row["totTitle"],
                    urljoin(url, "mb3140.ep?totBidNo=" + str(row["totBidNo"])),
                )
        return
    last = None
    for page in range(1, 101):
        if src == "연세의료원":
            data = fetch(url, post={"pageNum": page})
            if data.strip() == b"noData" and last:
                return
        else:
            key = {
                "근로복지공단": "pager.offset",
                "서울의료원": "currentPage",
                "부산의료원": "pg",
                "분당서울대병원": "cPage",
                "인천보훈병원": "currPage",
                "보훈공단": "currPage",
                "부산대병원": "article.offset",
            }.get(src, "pageIndex")
            path = re.sub(r"[?&]" + re.escape(key) + r"=\d+", "", url)
            number = (
                (page - 1) * {"부산대병원": 20, "근로복지공단": 10}[src]
                if src in ("부산대병원", "근로복지공단")
                else page
            )
            data = fetch(path, params={key: number} if page > 1 else None)
        soup = BeautifulSoup(data.decode("utf-8", "replace"), "html.parser")
        rows = (
            soup.select(".bbs-item")
            if src == "연세의료원"
            else soup.select("tbody tr, li:has(> a.nttInfoBtn)")
        )
        if not rows:
            raise ValueError(
                "목록 미확인 "
                + (soup.title.get_text(strip=True) if soup.title else "동적 페이지")
            )
        dates = []
        links = []
        for row in rows:
            a = row.select_one("a.inner,a.nttInfoBtn,a.button_view,a[href]")
            if not a:
                continue
            matches = re.findall(
                r"(20\d\d)[./-](\d\d)[./-](\d\d)", row.get_text(" ", strip=True)
            )
            if matches:
                dates.append("-".join(matches[0]))
                if dates[-1] < start:
                    continue
            title = (row.select_one(".subject") or a).get_text(" ", strip=True)
            if title:
                links.append(title)
                yield (
                    title,
                    resolve(src, url, a)
                    if re.search("매각|불용|처분|양도|폐기", title)
                    else "",
                )
        if not dates:
            raise ValueError("등록일 미확인")
        if max(dates) < start or (
            len(dates) > 1 and dates[-1] < start and dates[-2] < start
        ):
            return
        if last == links:
            raise ValueError("페이지 반복")
        last = links
    raise ValueError("100페이지 상한")


DYNAMIC = [
    "제주대병원",
    "고려대안암",
    "고려대구로",
    "고려대안산",
    "삼성서울병원",
    "나라장터",
]
