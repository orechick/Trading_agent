import type { MarketQuote } from "./types";

const FALLBACK_PRICES: Record<string, number> = {
  SPY: 754.37, VT: 155.30, XLK: 170.28, XLF: 58.68, XLE: 64.96,
  XLV: 188.85, EFA: 104.17, EEM: 60.92, IWM: 277.54, BND: 70.56,
  TLT: 79.38, TIP: 104.61, GLD: 355.45, VNQ: 96.47, DBC: 30.79,
};

const YAHOO_BASE = "https://query1.finance.yahoo.com/v8/finance/chart";
const FETCH_TIMEOUT_MS = 10_000;

function abortAfter(ms: number): AbortSignal {
  const ctrl = new AbortController();
  setTimeout(() => ctrl.abort(), ms);
  return ctrl.signal;
}

export async function fetchQuote(ticker: string): Promise<MarketQuote> {
  try {
    const url = `${YAHOO_BASE}/${encodeURIComponent(ticker)}?interval=1d&range=1d`;
    const res = await fetch(url, { signal: abortAfter(FETCH_TIMEOUT_MS), next: { revalidate: 300 } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const result = json?.chart?.result?.[0];
    if (!result) throw new Error("No chart result");

    const meta = result.meta;
    const price = meta.regularMarketPrice ?? 0;
    const prevClose = meta.chartPreviousClose ?? price;
    const change = price - prevClose;
    const changePct = prevClose ? (change / prevClose) * 100 : 0;
    const volume = meta.regularMarketVolume ?? result.indicators?.quote?.[0]?.volume?.slice(-1)[0] ?? 0;

    return {
      ticker,
      price,
      change,
      changePct,
      volume,
      fiftyTwoWeekHigh: meta.fiftyTwoWeekHigh,
      fiftyTwoWeekLow: meta.fiftyTwoWeekLow,
    };
  } catch {
    const fallback = FALLBACK_PRICES[ticker] ?? 0;
    return { ticker, price: fallback, change: 0, changePct: 0, volume: 0 };
  }
}

export async function fetchAllQuotes(tickers: string[]): Promise<Record<string, MarketQuote>> {
  const results = await Promise.allSettled(tickers.map((t) => fetchQuote(t)));
  const out: Record<string, MarketQuote> = {};
  for (let i = 0; i < tickers.length; i++) {
    const r = results[i];
    if (r.status === "fulfilled") {
      out[tickers[i]] = r.value;
    } else {
      const fallback = FALLBACK_PRICES[tickers[i]] ?? 0;
      out[tickers[i]] = { ticker: tickers[i], price: fallback, change: 0, changePct: 0, volume: 0 };
    }
  }
  return out;
}

export interface HistoricalRow {
  date: string;
  prices: Record<string, number | null>;
}

export async function fetchHistoricalPrices(
  tickers: string[],
  range = "5y",
): Promise<HistoricalRow[]> {
  const allSeries: Record<string, { timestamps: number[]; closes: (number | null)[] }> = {};

  await Promise.allSettled(
    tickers.map(async (ticker) => {
      try {
        const url = `${YAHOO_BASE}/${encodeURIComponent(ticker)}?interval=1wk&range=${range}`;
        const res = await fetch(url, { signal: abortAfter(FETCH_TIMEOUT_MS) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        const result = json?.chart?.result?.[0];
        if (!result) throw new Error("No result");
        const timestamps: number[] = result.timestamp ?? [];
        const closes: (number | null)[] = result.indicators?.quote?.[0]?.close ?? [];
        allSeries[ticker] = { timestamps, closes };
      } catch {
        allSeries[ticker] = { timestamps: [], closes: [] };
      }
    }),
  );

  const dateSet = new Set<number>();
  for (const s of Object.values(allSeries)) {
    for (const ts of s.timestamps) dateSet.add(ts);
  }
  const sortedDates = Array.from(dateSet).sort((a, b) => a - b);

  return sortedDates.map((ts) => {
    const prices: Record<string, number | null> = {};
    for (const ticker of tickers) {
      const s = allSeries[ticker];
      const idx = s.timestamps.indexOf(ts);
      prices[ticker] = idx >= 0 ? s.closes[idx] : null;
    }
    return { date: new Date(ts * 1000).toISOString().slice(0, 10), prices };
  });
}

export function rowsToArrays(rows: HistoricalRow[]): {
  prices: Record<string, number[]>;
  dates: string[];
} {
  const dates = rows.map((r) => r.date);
  const prices: Record<string, number[]> = {};
  for (const row of rows) {
    for (const [ticker, val] of Object.entries(row.prices)) {
      if (!prices[ticker]) prices[ticker] = [];
      prices[ticker].push(val ?? 0);
    }
  }
  return { prices, dates };
}

export async function fetchFxRate(pair = "USDILS=X"): Promise<number> {
  try {
    const quote = await fetchQuote(pair);
    return quote.price > 0 ? quote.price : 3.2066;
  } catch {
    return 3.2066;
  }
}
