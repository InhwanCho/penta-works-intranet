"""Persist only verified, public Yonsei sale evidence. No network or DB configuration."""

import base64
import hashlib
import json
from pathlib import Path
import re
import sys


def save(root, entries, limit=512 * 1024**2):
    used = sum(p.stat().st_size for p in root.iterdir() if p.is_file())
    for key, entry in entries.items():
        if not re.fullmatch(r"BD\d{9}-[a-f0-9]{64}", key):
            raise ValueError("invalid identifier")
        dst = root / key
        if dst.exists():
            continue
        data = base64.b64decode(entry["content"], validate=True)
        if len(data) > 24 * 1024**2 or hashlib.sha256(data).hexdigest() != key[12:]:
            raise ValueError("invalid source")
        serialized = json.dumps(entry, ensure_ascii=False).encode()
        used += len(serialized)
        if used > limit:
            raise ValueError("연세의료원 원문 보관 상한 확인 필요")
        temp = dst.with_suffix(".partial")
        temp.write_bytes(serialized)
        temp.replace(dst)


if __name__ == "__main__":
    save(Path("/archive"), json.load(sys.stdin)["archive"])
