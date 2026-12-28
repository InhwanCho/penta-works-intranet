"""Public Procurement Service optional key. Never send the key to document/browser workers."""

import json
import os
import sys
import time
from datetime import date, timedelta
from urllib.parse import unquote
import requests


def search(start, today, key, get=requests.get):
    result = {"items": [], "review": [], "errors": []}
    seen = set()
    while start <= today:
        end = min(start + timedelta(days=6), today)
        for kind in ("Thng", "Etc"):
            endpoint = (
                "https://apis.data.go.kr/1230000/ad/BidPublicInfoService02/getBidPblancListInfo"
                + kind
                + "PPSSrch02"
            )
            for word in ("매각", "불용"):
                try:
                    for page in range(1, 101):
                        params = dict(
                            serviceKey=unquote(key),
                            pageNo=page,
                            numOfRows=100,
                            inqryDiv=1,
                            type="json",
                            bidNtceNm=word,
                            inqryBgnDt=start.strftime("%Y%m%d0000"),
                            inqryEndDt=end.strftime("%Y%m%d2359"),
                        )
                        for attempt in range(2):
                            try:
                                time.sleep(0.2 + attempt)
                                response = get(
                                    endpoint,
                                    params=params,
                                    timeout=15,
                                    allow_redirects=False,
                                )
                                response.raise_for_status()
                                payload = response.json()["response"]
                                break
                            except requests.RequestException:
                                if attempt or getattr(
                                    locals().get("response"), "status_code", 0
                                ) in (401, 403, 429):
                                    raise
                        if str(payload["header"]["resultCode"]) not in ("00", "0"):
                            raise ValueError("API response error")
                        body = payload["body"]
                        count = int(body["totalCount"])
                        items = body.get("items") or []
                        if len(items) != min(100, count - (page - 1) * 100):
                            raise ValueError("Incomplete page")
                        for item in items:
                            token = (item["bidNtceNo"], item["bidNtceOrd"])
                            if token in seen:
                                continue
                            seen.add(token)
                            row = [
                                item["bidNtceNm"],
                                item.get("bidNtceDtlUrl", ""),
                                item.get("bidNtceDt", ""),
                            ]
                            result["items"].append(row)
                            result["review"].append(row)
                        if page * 100 >= count:
                            break
                    else:
                        raise ValueError("Page limit")
                except Exception as e:
                    result["errors"].append(
                        f"{start}~{end} {kind} {word} {type(e).__name__}"
                    )
        start = end + timedelta(days=1)
    return result


if __name__ == "__main__":
    dates = json.load(sys.stdin)
    print(
        json.dumps(
            search(
                date.fromisoformat(dates["나라장터"]),
                date.today(),
                os.environ["G2B_SERVICE_KEY"],
            )
        )
    )
