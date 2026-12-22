import { getProviders } from "../data/providers.js";

export interface Quote {
  ticker: string;
  price: number;
  change: number;
  changePct: number;
  volume: number;
  high52w?: number;
  low52w?: number;
  /** provider name, or "unavailable" when no provider answered — never a made-up number */
  source: string;
}

export interface HistoricalData {
  ticker: string;
  dates: string[];
  prices: number[];
  source: string;
}

const unavailable = (ticker: string): Quote => ({ ticker, price: 0, change: 0, changePct: 0, volume: 0, source: "unavailable" });
export const isLive = (q: Quote | undefined | null): q is Quote => !!q && q.source !== "unavailable" && q.price > 0;

export async function fetchQuote(ticker: string): Promise<Quote> {
  for (const p of getProviders().filter((x) => x.supports?.(ticker) ?? true)) {
    try {
      const q = p.quote ? await p.quote(ticker) : null;
      if (!q || !(q.price > 0)) continue;
      const prev = q.prevClose || q.price;
      return { ticker, price: q.price, change: q.price - prev, changePct: prev ? ((q.price - prev) / prev) * 100 : 0, volume: q.volume ?? 0, high52w: q.high52w, low52w: q.low52w, source: p.name };
    } catch { /* try the next provider */ }
  }
  return unavailable(ticker);
}

export async function fetchQuotes(tickers: string[]): Promise<Record<string, Quote>> {
  const results = await Promise.all(tickers.map(fetchQuote));
  return Object.fromEntries(tickers.map((t, i) => [t, results[i]]));
}

const RANGE_DAYS: Record<string, number> = { "1mo": 31, "3mo": 92, "6mo": 183, "1y": 366, "2y": 731, "5y": 1827 };

export async function fetchHistorical(ticker: string, range = "1y", _interval = "1d"): Promise<HistoricalData> {
  const to = new Date().toISOString().slice(0, 10);
  const from = new Date(Date.now() - (RANGE_DAYS[range] ?? 366) * 86400000).toISOString().slice(0, 10);
  for (const p of getProviders().filter((x) => x.supports?.(ticker) ?? true)) {
    try {
      const bars = (await p.history(ticker, from)).filter((b) => b.date <= to);
      if (bars.length) return { ticker, dates: bars.map((b) => b.date), prices: bars.map((b) => b.close), source: p.name };
    } catch { /* try the next provider */ }
  }
  return { ticker, dates: [], prices: [], source: "unavailable" };
}

export function generateSignals(prices: number[]): {
  rsi: number; macdHist: number; stochK: number; sma20: number; sma50: number;
  trend: "up" | "down" | "sideways"; momentum: number; score: number;
} | null {
  if (prices.length < 50) return null;
  const recent = prices.slice(-50);
  const sma20 = avg(recent.slice(-20));
  const sma50 = avg(recent);
  const rsi = calcRSI(recent, 14);
  const macdHist = calcMACDHist(recent);
  const stochK = calcStochastic(recent, 14);
  const trend = sma20 > sma50 * 1.01 ? "up" : sma20 < sma50 * 0.99 ? "down" : "sideways";
  const momentum = (recent[recent.length - 1] - recent[recent.length - 10]) / recent[recent.length - 10];
  const score = (rsi / 100) * 0.35 + (macdHist > 0 ? 0.35 : 0) + (stochK / 100) * 0.3;
  return { rsi, macdHist, stochK, sma20, sma50, trend, momentum, score };
}

function avg(arr: number[]): number { return arr.reduce((a, b) => a + b, 0) / arr.length; }

function calcRSI(prices: number[], period: number): number {
  let gains = 0, losses = 0;
  for (let i = prices.length - period; i < prices.length; i++) {
    const d = prices[i] - prices[i - 1];
    if (d > 0) gains += d; else losses -= d;
  }
  const rs = losses === 0 ? 100 : gains / losses;
  return 100 - 100 / (1 + rs);
}

function calcMACDHist(prices: number[]): number {
  const ema12 = ema(prices, 12);
  const ema26 = ema(prices, 26);
  const macdLine = ema12 - ema26;
  return macdLine;
}

function ema(prices: number[], period: number): number {
  const k = 2 / (period + 1);
  let val = prices[0];
  for (let i = 1; i < prices.length; i++) val = prices[i] * k + val * (1 - k);
  return val;
}

function calcStochastic(prices: number[], period: number): number {
  const slice = prices.slice(-period);
  const high = Math.max(...slice);
  const low = Math.min(...slice);
  const close = slice[slice.length - 1];
  return high === low ? 50 : ((close - low) / (high - low)) * 100;
}
