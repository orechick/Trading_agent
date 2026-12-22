/**
 * Real market-data providers. Every function either returns real bars or throws —
 * nothing in this file (or anywhere else) fabricates prices.
 */

import { yfinance } from "./yfinance.js";

export interface Bar { date: string; close: number }
export interface LiveQuote { price: number; prevClose: number; currency?: string; high52w?: number; low52w?: number; volume?: number }

export interface PriceProvider {
  name: string;
  configured(): boolean;
  /** Left out when the provider covers every symbol. */
  supports?(symbol: string): boolean;
  /** Daily adjusted closes from `from` (YYYY-MM-DD) to today, ascending. */
  history(symbol: string, from: string): Promise<Bar[]>;
  quote?(symbol: string): Promise<LiveQuote>;
}

// Yahoo rejects requests without a browser-like User-Agent (the root cause of the old "random data" fallback).
const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const TIMEOUT = 20000;

/** Keys are often pasted with quotes or a stray space or line break around them. */
export const cleanKey = (v?: string) => (v ?? "").trim().replace(/^["']|["']$/g, "").trim();
const tdKey = () => cleanKey(process.env.TWELVEDATA_API_KEY), avKey = () => cleanKey(process.env.ALPHAVANTAGE_API_KEY);

async function getJson(url: string, headers: Record<string, string> = {}): Promise<any> {
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json", ...headers }, signal: AbortSignal.timeout(TIMEOUT) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

// ---------- Yahoo Finance (no key) ----------
// Yahoo rate-limits many cloud IP ranges (HTTP 429). A cookie + crumb session sometimes gets through;
// when it does not, a circuit breaker stops hammering it and the next provider takes over.
let session: { cookie: string; crumb: string; exp: number } | null = null;
let yahooFailures = 0, yahooPausedUntil = 0;

async function yahooSession(): Promise<{ cookie: string; crumb: string }> {
  if (session && session.exp > Date.now()) return session;
  const first = await fetch("https://fc.yahoo.com/", { headers: { "User-Agent": UA }, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT) });
  const cookie = (first.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
  if (!cookie) throw new Error("no session cookie");
  const res = await fetch("https://query2.finance.yahoo.com/v1/test/getcrumb", { headers: { "User-Agent": UA, Cookie: cookie }, signal: AbortSignal.timeout(TIMEOUT) });
  const crumb = (await res.text()).trim();
  if (!res.ok || !crumb || crumb.length > 40 || crumb.includes("<")) throw new Error(`crumb HTTP ${res.status}`);
  session = { cookie, crumb, exp: Date.now() + 3600_000 };
  return session;
}

async function yahooChart(symbol: string, query: string): Promise<any> {
  if (Date.now() < yahooPausedUntil) throw new Error("paused after repeated failures (rate-limited)");
  let lastErr: unknown;
  const parse = (json: any) => { const result = json?.chart?.result?.[0]; if (!result) throw new Error(json?.chart?.error?.description || "No data"); return result; };
  for (const host of ["query1", "query2"]) {
    try {
      const r = parse(await getJson(`https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?${query}`));
      yahooFailures = 0;
      return r;
    } catch (e) { lastErr = e; }
  }
  if (/HTTP (401|429)/.test(String(lastErr))) {
    try {
      const s = await yahooSession();
      const r = parse(await getJson(`https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?${query}&crumb=${encodeURIComponent(s.crumb)}`, { Cookie: s.cookie }));
      yahooFailures = 0;
      return r;
    } catch (e) { session = null; lastErr = new Error(`${String(lastErr).replace("Error: ", "")}; session retry: ${e instanceof Error ? e.message : e}`); }
  }
  if (/HTTP (401|429)|session retry/.test(String(lastErr)) && ++yahooFailures >= 6) { yahooPausedUntil = Date.now() + 30 * 60_000; yahooFailures = 0; }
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
// The free plan allows 8 requests a minute, so calls are spaced out through one queue.
let tdQueue: Promise<unknown> = Promise.resolve();
function tdThrottled<T>(fn: () => Promise<T>): Promise<T> {
  const gap = Math.ceil(60_000 / Math.max(1, Number(process.env.TWELVEDATA_RPM) || 8)) + 250;
  const run = tdQueue.then(fn);
  tdQueue = run.catch(() => {}).then(() => new Promise((r) => setTimeout(r, gap)));
  return run;
}
const DAY_USED = "daily allowance used up, resumes at midnight UTC";
let tdPausedUntil = 0, tdPauseReason = DAY_USED;
/** One Twelve Data call. The daily allowance running out pauses the provider until midnight UTC; a per-minute refusal waits and retries once. */
async function tdGet(url: string, retry = true): Promise<any> {
  if (Date.now() < tdPausedUntil) throw new Error(tdPauseReason);
  let json: any;
  try { json = await tdThrottled(() => getJson(url)); }
  catch (e) {
    if (/HTTP 401/.test(String(e))) {
      tdPausedUntil = Date.now() + 3600_000; tdPauseReason = `key refused (HTTP 401, ${tdKey().length} characters${/^[0-9a-f]{32}$/.test(tdKey()) ? "" : "; a Twelve Data key is 32 letters a-f and digits"}). Copy it again from twelvedata.com/account/api-keys`;
      throw new Error(tdPauseReason);
    }
    if (!/HTTP 429/.test(String(e))) throw e; json = { status: "error", code: 429, message: "rate limited" }; }
  if (json?.code === 429) {
    if (/for the day|daily/i.test(json.message ?? "")) { tdPausedUntil = Math.ceil((Date.now() + 1000) / 86400000) * 86400000; tdPauseReason = DAY_USED; throw new Error(DAY_USED); }
    if (retry) { await new Promise((r) => setTimeout(r, 61_000)); return tdGet(url, false); }
  }
  return json;
}
export const twelveData: PriceProvider = {
  name: "twelvedata",
  configured: () => !!tdKey(),
  async history(symbol, from) {
    const json = await tdGet(`https://api.twelvedata.com/time_series?${tdSymbol(symbol)}&interval=1day&start_date=${from}&outputsize=5000&adjust=all&order=ASC&apikey=${encodeURIComponent(tdKey())}`);
    if (json?.status === "error" || !Array.isArray(json?.values)) throw new Error(json?.message || "No data");
    const bars = (json.values as any[]).map((v) => ({ date: String(v.datetime).slice(0, 10), close: parseFloat(v.close) })).filter((b) => b.close > 0);
    if (bars.length === 0) throw new Error("No bars");
    return bars;
  },
  async quote(symbol) {
    const json = await tdGet(`https://api.twelvedata.com/quote?${tdSymbol(symbol)}&apikey=${encodeURIComponent(tdKey())}`);
    const price = parseFloat(json?.close);
    if (!(price > 0)) throw new Error(json?.message || "No price");
    return { price, prevClose: parseFloat(json.previous_close) || price, currency: json.currency };
  },
};

// ---------- Alpha Vantage (ALPHAVANTAGE_API_KEY; 25 calls/day on the free tier) ----------
export const alphaVantage: PriceProvider = {
  name: "alphavantage",
  configured: () => !!avKey(),
  async history(symbol, from) {
    if (symbol.includes("=") || symbol.endsWith(".TA")) throw new Error("Symbol not supported");
    const json = await getJson(`https://www.alphavantage.co/query?function=TIME_SERIES_DAILY&symbol=${encodeURIComponent(symbol)}&outputsize=full&apikey=${encodeURIComponent(avKey())}`);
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

// ---------- European Central Bank reference rates (no key; USD/ILS only) ----------
export const ecb: PriceProvider = {
  name: "ecb",
  configured: () => true,
  supports: (symbol) => symbol === "USDILS=X",
  async history(_symbol, from) {
    const json = await getJson(`https://api.frankfurter.dev/v1/${from}..?base=USD&symbols=ILS`);
    const bars = Object.entries((json?.rates ?? {}) as Record<string, { ILS?: number }>).map(([date, r]) => ({ date, close: Number(r.ILS) }))
      .filter((b) => b.date >= from && b.close > 0).sort((a, b) => a.date.localeCompare(b.date));
    if (bars.length === 0) throw new Error("No bars");
    return bars;
  },
};

let chain: PriceProvider[] = [yfinance, yahoo, twelveData, alphaVantage, ecb];
export function getProviders(): PriceProvider[] { return chain.filter((p) => p.configured()); }
export function allProviders(): PriceProvider[] { return chain; }
/** Test hook: swap the provider chain. */
export function setProviders(p: PriceProvider[]): void { chain = p; }
