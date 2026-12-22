"""Daily adjusted closes from Yahoo through yfinance.
stdin:  [{"symbol": "LUMI.TA", "from": "2014-12-01"}, ...]
stdout: {"LUMI.TA": {"bars": [["2014-12-01", 123.4], ...]} | {"error": "..."}}
"""
import datetime as dt
import json
import logging
import os
import sys
import tempfile

import yfinance as yf

logging.getLogger("yfinance").setLevel(logging.CRITICAL)
yf.set_tz_cache_location(os.path.join(tempfile.gettempdir(), "yf-cache"))

requests = json.load(sys.stdin)
recent_cutoff = (dt.date.today() - dt.timedelta(days=60)).isoformat()
out = {}
# a short top-up and a full reload are separate downloads, so a few new symbols do not make every request long
for group in ([r for r in requests if r["from"] >= recent_cutoff], [r for r in requests if r["from"] < recent_cutoff]):
    if not group:
        continue
    symbols = sorted({r["symbol"] for r in group})
    try:
        frame = yf.download(symbols, start=min(r["from"] for r in group), auto_adjust=True, progress=False, threads=4, group_by="column")
        errors = getattr(getattr(yf, "shared", None), "_ERRORS", None) or {}
        closes = frame["Close"] if len(frame) else {}
        for s in symbols:
            col = closes[s].dropna() if s in closes else []
            out[s] = {"bars": [[str(i)[:10], float(v)] for i, v in col.items()]} if len(col) else {"error": str(errors.get(s) or "no data")[:200]}
    except Exception as e:  # one bad group must not lose the other
        for s in symbols:
            out[s] = {"error": f"{type(e).__name__}: {e}"[:200]}
json.dump(out, sys.stdout)
