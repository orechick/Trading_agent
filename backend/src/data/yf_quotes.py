"""Latest quotes from Yahoo through yfinance, a hundred at a time.
stdin:  ["MU", "TEVA.TA", "^NDX", ...]
stdout: {"quotes": {"MU": {"price": ..., "day": ..., "cap": ..., ...}}, "errors": ["..."]}
"""
import json
import logging
import os
import sys
import tempfile

import yfinance as yf
from yfinance.data import YfData

logging.getLogger("yfinance").setLevel(logging.CRITICAL)
yf.set_tz_cache_location(os.path.join(tempfile.gettempdir(), "yf-cache"))
FIELDS = {
    "price": "regularMarketPrice", "day": "regularMarketChangePercent", "at": "regularMarketTime", "cap": "marketCap", "volume": "regularMarketVolume",
    "avgVolume": "averageDailyVolume3Month", "pe": "trailingPE", "high": "fiftyTwoWeekHigh", "low": "fiftyTwoWeekLow", "dividend": "trailingAnnualDividendYield",
    "earnings": "earningsTimestampStart", "currency": "currency",
}
symbols, quotes, errors, data = json.load(sys.stdin), {}, [], YfData()
for i in range(0, len(symbols), 100):
    try:
        r = data.get("https://query1.finance.yahoo.com/v7/finance/quote", params={"symbols": ",".join(symbols[i:i + 100]), "formatted": "false"})
        for q in r.json()["quoteResponse"]["result"]:
            quotes[q["symbol"]] = {k: q[v] for k, v in FIELDS.items() if q.get(v) is not None}
    except Exception as e:
        errors.append(f"{type(e).__name__}: {e}"[:160])
json.dump({"quotes": quotes, "errors": errors}, sys.stdout)
