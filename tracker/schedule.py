"""Calendar windows are inclusive and use Korean local dates."""

import calendar
from datetime import date, timedelta

DAY = timedelta(days=1)


def since(today, months):
    year, month = divmod(today.year * 12 + today.month - 1 - months, 12)
    return date(
        year, month + 1, min(today.day, calendar.monthrange(year, month + 1)[1])
    )


def plan(today, last, full=False):
    if full or not last:
        return "전체", since(today, 3)
    previous = date.fromisoformat(last)
    if previous.replace(day=1) < today.replace(day=1) or today.day == 1:
        return "월간", min(since(today, 3), previous - 2 * DAY)
    if (
        previous < today - timedelta(days=(today.weekday() + 1) % 7)
        or today.weekday() == 6
    ):
        return "주간", min(since(today, 1), previous - 2 * DAY)
    return "증분", min(today - 2 * DAY, previous - DAY)


def windows(start, end, gaps):
    spans = [(start, end)] + [
        (date.fromisoformat(a), date.fromisoformat(b)) for a, b in gaps
    ]
    merged = []
    for a, b in sorted(spans):
        if merged and a <= merged[-1][1] + DAY:
            merged[-1] = (merged[-1][0], max(b, merged[-1][1]))
        else:
            merged.append((a, b))
    return merged


def scan(start, end, read, consume, missing, split, unit=100, threshold=600):
    """Never advance over a failed child interval or trust an incomplete page."""
    try:
        count, rows = read(start, end, 1, unit)
        if count > threshold and start < end:
            mid = start + (end - start) // 2
            split()
            scan(start, mid, read, consume, missing, split, unit, threshold)
            scan(mid + DAY, end, read, consume, missing, split, unit, threshold)
            return
        fingerprints = set()
        page = 1
        while True:
            if len(rows) != min(unit, count - (page - 1) * unit):
                raise ValueError("검색 응답 건수 불일치")
            token = tuple(
                (a.get("onbidPbancNo"), a.get("pbctNo"), a.get("onbidCltrno"))
                for a in rows
            )
            if token in fingerprints:
                raise ValueError("페이지 반복")
            fingerprints.add(token)
            for row in rows:
                consume(row)
            if page * unit >= count:
                return
            page += 1
            if page > 100:
                raise ValueError("단일 구간 페이지 제한")
            total, rows = read(start, end, page, unit)
            if total != count:
                raise ValueError("조회 도중 검색 건수 변경")
    except Exception as error:
        missing(start, end, str(error))
