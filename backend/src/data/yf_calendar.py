"""Next earnings dates from Yahoo through yfinance.
stdin:  ["MU", "TEVA.TA", ...]
stdout: {"MU": "2026-12-30", ...} (symbols without a known date are left out)
"""
import datetime as dt
import json
import logging
import os
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor

import yfinance as yf

logging.getLogger("yfinance").setLevel(logging.CRITICAL)
yf.set_tz_cache_location(os.path.join(tempfile.gettempdir(), "yf-cache"))
today = dt.date.today()


def next_date(symbol):
    try:
        days = (yf.Ticker(symbol).calendar or {}).get("Earnings Date") or []
        ahead = sorted(d for d in days if d >= today)
        return symbol, ahead[0].isoformat() if ahead else None
    except Exception:
        return symbol, None


with ThreadPoolExecutor(4) as pool:
    json.dump({s: d for s, d in pool.map(next_date, json.load(sys.stdin)) if d}, sys.stdout)
