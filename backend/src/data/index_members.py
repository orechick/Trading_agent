"""Who was in the S&P 500 and the Nasdaq-100, and when.
stdout: {"sp500": {"rows": [["MMM", "1957-03-04", null], ...], "names": {"MMM": ["3M", "Industrials"], ...}} | {"error": "..."},
         "ndx": {...}}
Sources: github.com/fja05680/sp500 (MIT licence) and Wikipedia (CC BY-SA). SP500_DIR and NDX_DIR read saved copies instead.
"""
import csv
import datetime as dt
import io
import json
import os
import re
import sys
import urllib.parse
import urllib.request

from bs4 import BeautifulSoup

SP = "https://raw.githubusercontent.com/fja05680/sp500/master/"
WIKI = "https://en.wikipedia.org/wiki/"
SECTORS = {
    "Information Technology": "Technology", "Technology": "Technology", "Communication Services": "Communication", "Telecommunications": "Communication",
    "Health Care": "Healthcare", "Financials": "Financials", "Consumer Discretionary": "Consumer", "Consumer Staples": "Consumer", "Industrials": "Industrials",
    "Energy": "Energy", "Materials": "Materials", "Basic Materials": "Materials", "Utilities": "Utilities", "Real Estate": "Real Estate",
}
symbol = lambda s: s.strip().upper().replace(".", "-")
SUFFIX = re.compile(r"[,\s]+(\(.*\)|Inc\.?|Incorporated|Corporation|Corp\.?|Company|Co\.|plc|N\.V\.|Ltd\.?|Limited)$", re.I)


def short(name):
    for _ in range(3):
        name = SUFFIX.sub("", name.strip())
    return name[:80]


def read(folder, base, name):
    if os.environ.get(folder):
        with open(os.path.join(os.environ[folder], name), encoding="utf-8") as f:
            return f.read()
    req = urllib.request.Request(base + urllib.parse.quote(name), headers={"User-Agent": "Mozilla/5.0 (portfolio research)"})
    return urllib.request.urlopen(req, timeout=30).read().decode("utf-8")


def sp500():
    intervals = list(csv.DictReader(io.StringIO(read("SP500_DIR", SP, "S&P 500 Ticker Intervals.csv"))))
    current = {symbol(r["Symbol"]): r for r in csv.DictReader(io.StringIO(read("SP500_DIR", SP, "S&P 500 Current Components.csv")))}
    rows, names = [], {}
    for r in intervals:
        s, start, end = symbol(r["ticker"]), r["start_date"], r["end_date"] or None
        if not end and s in current and re.fullmatch(r"\d{4}-\d\d-\d\d", current[s]["Date added"] or ""):
            start = min(start, current[s]["Date added"])   # a new ticker for the same company does not restart its membership
        rows.append([s, start, end])
        names.setdefault(s, [short(r["company"]), None])
    for s, r in current.items():
        names[s] = [short(r["Security"]), SECTORS.get(r["GICS Sector"])]
    return {"rows": rows, "names": names}


def table(html, tid):
    cells = lambda tr: [re.sub(r"\s*\[.*?\]", "", c.get_text(" ", strip=True)) for c in tr.find_all(["td", "th"])]
    return [cells(tr) for tr in BeautifulSoup(html, "html.parser").find(id=tid).find_all("tr")]


def ndx():
    now = table(read("NDX_DIR", WIKI, "List_of_NASDAQ-100_companies"), "constituents")[1:]
    names = {symbol(r[0]): [short(r[1]), SECTORS.get(r[3])] for r in now if len(r) > 3}
    changes = []
    for r in table(read("NDX_DIR", WIKI, "Historical_components_of_the_Nasdaq-100"), "changes"):
        try:
            changes.append((dt.datetime.strptime(r[0], "%B %d, %Y").date().isoformat(), r[1:5]))
        except (ValueError, IndexError):
            continue
    # today's list, walked back through every change
    open_, rows = {s: None for s in names}, []
    for day, (added, _, removed, removed_name) in sorted(changes, key=lambda c: c[0], reverse=True):
        a, b = symbol(added), symbol(removed)
        if a in open_:
            rows.append([a, day, open_.pop(a)])
        if b and b not in open_:
            open_[b] = day
            names.setdefault(b, [short(removed_name), None])
    first = min(c[0] for c in changes)
    rows += [[s, first, end] for s, end in open_.items()]
    return {"rows": rows, "names": names}


out = {}
for name, load in (("sp500", sp500), ("ndx", ndx)):
    try:
        out[name] = load()
    except Exception as e:  # one source down must not lose the other
        out[name] = {"error": f"{type(e).__name__}: {e}"[:200]}
json.dump(out, sys.stdout)
