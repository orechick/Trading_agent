/**
 * Real market-data providers. Every function either returns real bars or throws —
 * nothing in this file (or anywhere else) fabricates prices.
 */

export interface Bar { date: string; close: number }
export interface LiveQuote { price: number; prevClose: number; currency?: string; high52w?: number; low52w?: number; volume?: number }

export interface PriceProvider {
  name: string;
  configured(): boolean;
  /** Daily adjusted closes from `from` (YYYY-MM-DD) to today, ascending. */
  history(symbol: string, from: string): Promise<Bar[]>;
  quote?(symbol: string): Promise<LiveQuote>;
}

// Yahoo rejects requests without a browser-like User-Agent (the root cause of the old "random data" fallback).
const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const TIMEOUT = 15000;

async function getJson(url: string, headers: Record<string, string> = {}): Promise<any> {
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json", ...headers }, signal: AbortSignal.timeout(TIMEOUT) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

// ---------- Yahoo Finance (no key) ----------
async function yahooChart(symbol: string, query: string): Promise<any> {
  let lastErr: unknown;
  for (const host of ["query1", "query2"]) {
    try {
      const json = await getJson(`https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?${query}`);
      const result = json?.chart?.result?.[0];
      if (!result) throw new Error(json?.chart?.error?.description || "No data");
      return result;
    } catch (e) { lastErr = e; }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

export const yahoo: PriceProvider = {
  name: "yahoo",
  configured: () => true,
  async history(symbol, from) {
    const p1 = Math.floor(new Date(from + "T00:00:00Z").getTime() / 1000);
    const p2 = Math.floor(Date.now() / 1000) + 86400;
    const r = await yahooChart(symbol, `interval=1d&period1=${p1}&period2=${p2}&events=div%2Csplits`);
    const ts: number[] = r.timestamp ?? [];
    const adj: (number | null)[] = r.indicators?.adjclose?.[0]?.adjclose ?? r.indicators?.quote?.[0]?.close ?? [];
    const offset = (r.meta?.gmtoffset ?? 0) * 1000;
    const byDate = new Map<string, number>();
    for (let i = 0; i < ts.length; i++) {
      const c = adj[i];
      if (c != null && Number.isFinite(c) && c > 0) byDate.set(isoDay(ts[i] * 1000 + offset), c);
    }
    const bars = [...byDate].map(([date, close]) => ({ date, close })).sort((a, b) => a.date.localeCompare(b.date));
    if (bars.length === 0) throw new Error("No bars");
    return bars;
  },
  async quote(symbol) {
    const r = await yahooChart(symbol, "interval=1d&range=5d");
    const m = r.meta ?? {};
    if (!(m.regularMarketPrice > 0)) throw new Error("No price");
    const closes: number[] = (r.indicators?.quote?.[0]?.close ?? []).filter((x: unknown) => typeof x === "number");
    // chartPreviousClose is the close before the 5-day window; the previous session is the second-to-last bar.
    const prev = closes.length >= 2 ? closes[closes.length - 2] : m.chartPreviousClose ?? m.regularMarketPrice;
    return { price: m.regularMarketPrice, prevClose: prev, currency: m.currency, high52w: m.fiftyTwoWeekHigh, low52w: m.fiftyTwoWeekLow, volume: m.regularMarketVolume };
  },
};

// ---------- Twelve Data (TWELVEDATA_API_KEY) ----------
function tdSymbol(symbol: string): string {
  if (symbol.endsWith(".TA")) return `symbol=${encodeURIComponent(symbol.slice(0, -3))}&exchange=TASE`;
  if (symbol === "USDILS=X") return "symbol=USD%2FILS";
  return `symbol=${encodeURIComponent(symbol.replace("-", "."))}`;
}
export const twelveData: PriceProvider = {
  name: "twelvedata",
  configured: () => !!process.env.TWELVEDATA_API_KEY,
  async history(symbol, from) {
    const json = await getJson(`https://api.twelvedata.com/time_series?${tdSymbol(symbol)}&interval=1day&start_date=${from}&outputsize=5000&adjust=all&order=ASC&apikey=${process.env.TWELVEDATA_API_KEY}`);
    if (json?.status === "error" || !Array.isArray(json?.values)) throw new Error(json?.message || "No data");
    const bars = (json.values as any[]).map((v) => ({ date: String(v.datetime).slice(0, 10), close: parseFloat(v.close) })).filter((b) => b.close > 0);
    if (bars.length === 0) throw new Error("No bars");
    return bars;
  },
  async quote(symbol) {
    const json = await getJson(`https://api.twelvedata.com/quote?${tdSymbol(symbol)}&apikey=${process.env.TWELVEDATA_API_KEY}`);
    const price = parseFloat(json?.close);
    if (!(price > 0)) throw new Error(json?.message || "No price");
    return { price, prevClose: parseFloat(json.previous_close) || price, currency: json.currency };
  },
};

// ---------- Alpha Vantage (ALPHAVANTAGE_API_KEY; 25 calls/day on the free tier) ----------
export const alphaVantage: PriceProvider = {
  name: "alphavantage",
  configured: () => !!process.env.ALPHAVANTAGE_API_KEY,
  async history(symbol, from) {
    if (symbol.includes("=") || symbol.endsWith(".TA")) throw new Error("Symbol not supported");
    const json = await getJson(`https://www.alphavantage.co/query?function=TIME_SERIES_DAILY&symbol=${encodeURIComponent(symbol)}&outputsize=full&apikey=${process.env.ALPHAVANTAGE_API_KEY}`);
    const series = json?.["Time Series (Daily)"];
    if (!series) throw new Error(json?.Note || json?.Information || json?.["Error Message"] || "No data");
    const bars = Object.entries(series as Record<string, any>)
      .map(([date, v]) => ({ date, close: parseFloat(v["4. close"]) }))
      .filter((b) => b.date >= from && b.close > 0)
      .sort((a, b) => a.date.localeCompare(b.date));
    if (bars.length === 0) throw new Error("No bars");
    return bars;
  },
};

let chain: PriceProvider[] = [yahoo, twelveData, alphaVantage];
export function getProviders(): PriceProvider[] { return chain.filter((p) => p.configured()); }
export function allProviders(): PriceProvider[] { return chain; }
/** Test hook: swap the provider chain. */
export function setProviders(p: PriceProvider[]): void { chain = p; }
