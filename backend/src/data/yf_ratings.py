"""Rating changes by analyst firms from Yahoo through yfinance.
stdin:  {"symbols": ["MU", ...], "since": "2026-11-20"}
stdout: {"data": {"MU": [{"at", "firm", "to", "from", "action", "target", "before"}, ...]}, "none": ["LUMI.TA"], "failed": {"X": "..."}}
"""
import json
import logging
import os
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor

import yfinance as yf

logging.getLogger("yfinance").setLevel(logging.CRITICAL)
yf.set_tz_cache_location(os.path.join(tempfile.gettempdir(), "yf-cache"))

request = json.load(sys.stdin)
since = request["since"]


def number(x):
    try:
        x = float(x)
        return x if x == x and x > 0 else None
    except (TypeError, ValueError):
        return None


def text(x):
    return x.strip() if isinstance(x, str) else ""


def ratings(symbol):
    try:
        frame = yf.Ticker(symbol).upgrades_downgrades
    except Exception as e:
        return symbol, None, f"{type(e).__name__}: {e}"[:160]
    if frame is None or not len(frame):
        return symbol, None, None
    seen.append((str(frame.index.max())[:19], len(frame), symbol, {k: str(v)[:40] for k, v in frame.iloc[0].items()}))
    rows = []
    for at, r in frame.iterrows():
        if str(at)[:10] >= since and text(r.get("Firm")):
            rows.append({"at": str(at)[:19], "firm": text(r.get("Firm")), "to": text(r.get("ToGrade")), "from": text(r.get("FromGrade")), "action": text(r.get("Action")),
                         "target": number(r.get("currentPriceTarget")), "before": number(r.get("priorPriceTarget"))})
    return symbol, rows, None


seen = []
out = {"data": {}, "none": [], "failed": {}}
with ThreadPoolExecutor(4) as pool:
    for symbol, rows, error in pool.map(ratings, request["symbols"]):
        if error:
            out["failed"][symbol] = error
        elif rows is None:
            out["none"].append(symbol)
        else:
            out["data"][symbol] = rows
# what Yahoo sent before the date limit, to tell "no news" from "old data"
if seen:
    newest = max(seen, key=lambda x: x[0])
    out["newest"], out["rows"], out["sample"] = newest[0], sum(x[1] for x in seen), newest[3]
json.dump(out, sys.stdout)
