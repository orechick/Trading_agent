const YAHOO = "https://query1.finance.yahoo.com/v8/finance/chart";
const TIMEOUT = 8000;

export interface Quote {
  ticker: string;
  price: number;
  change: number;
  changePct: number;
  volume: number;
  high52w?: number;
  low52w?: number;
  source: "yahoo" | "fallback";
}

export interface HistoricalData {
  ticker: string;
  dates: string[];
  prices: number[];
  source: "yahoo" | "fallback";
}

const US_FALLBACKS: Record<string, number> = {
  SPY: 754, VT: 155, XLK: 170, XLF: 59, XLE: 65, XLV: 189,
  EFA: 104, EEM: 61, IWM: 278, BND: 71, TLT: 79, TIP: 105,
  GLD: 355, VNQ: 96, DBC: 31, QQQ: 530,
  "^VIX": 18, "^GSPC": 6050, "GC=F": 2650, "USDILS=X": 3.65,
  "^TA125.TA": 2200, "SI=F": 31,
};

const IL_FALLBACKS: Record<string, number> = {
  "1159250.TA": 48, "5121481.TA": 15, "1159169.TA": 95,
  "5118435.TA": 18, "5113345.TA": 22, "1115864.TA": 45,
  "1146547.TA": 12, "1159235.TA": 32, "1159094.TA": 60,
  "5131529.TA": 110,
};

const ALL_FALLBACKS = { ...US_FALLBACKS, ...IL_FALLBACKS };

function ctrl(ms: number): AbortSignal {
  const c = new AbortController();
  setTimeout(() => c.abort(), ms);
  return c.signal;
}

export async function fetchQuote(ticker: string): Promise<Quote> {
  try {
    const url = `${YAHOO}/${encodeURIComponent(ticker)}?interval=1d&range=1d`;
    const res = await fetch(url, { signal: ctrl(TIMEOUT) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const meta = json?.chart?.result?.[0]?.meta;
    if (!meta?.regularMarketPrice) throw new Error("No price");
    const price = meta.regularMarketPrice;
    const prev = meta.chartPreviousClose ?? price;
    return {
      ticker, price, change: price - prev,
      changePct: prev ? ((price - prev) / prev) * 100 : 0,
      volume: meta.regularMarketVolume ?? 0,
      high52w: meta.fiftyTwoWeekHigh, low52w: meta.fiftyTwoWeekLow,
      source: "yahoo",
    };
  } catch {
    const fb = ALL_FALLBACKS[ticker] ?? 0;
    return { ticker, price: fb, change: 0, changePct: 0, volume: 0, source: "fallback" };
  }
}

export async function fetchQuotes(tickers: string[]): Promise<Record<string, Quote>> {
  const results = await Promise.allSettled(tickers.map(fetchQuote));
  const out: Record<string, Quote> = {};
  for (let i = 0; i < tickers.length; i++) {
    const r = results[i];
    out[tickers[i]] = r.status === "fulfilled" ? r.value
      : { ticker: tickers[i], price: ALL_FALLBACKS[tickers[i]] ?? 0, change: 0, changePct: 0, volume: 0, source: "fallback" };
  }
  return out;
}

export async function fetchHistorical(ticker: string, range = "1y", interval = "1wk"): Promise<HistoricalData> {
  try {
    const url = `${YAHOO}/${encodeURIComponent(ticker)}?interval=${interval}&range=${range}`;
    const res = await fetch(url, { signal: ctrl(TIMEOUT) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const result = json?.chart?.result?.[0];
    if (!result?.timestamp?.length) throw new Error("No data");
    const timestamps: number[] = result.timestamp;
    const closes: number[] = result.indicators.quote[0].close;
    const dates: string[] = [];
    const prices: number[] = [];
    for (let i = 0; i < timestamps.length; i++) {
      if (closes[i] != null) {
        dates.push(new Date(timestamps[i] * 1000).toISOString().slice(0, 10));
        prices.push(closes[i]);
      }
    }
    return { ticker, dates, prices, source: "yahoo" };
  } catch {
    return generateFallbackHistory(ticker, range);
  }
}

function generateFallbackHistory(ticker: string, range: string): HistoricalData {
  const basePrice = ALL_FALLBACKS[ticker] ?? 100;
  const weeks = range === "1y" ? 52 : range === "6mo" ? 26 : 12;
  const dates: string[] = [];
  const prices: number[] = [];
  const now = Date.now();
  for (let i = weeks; i >= 0; i--) {
    const d = new Date(now - i * 7 * 86400000);
    dates.push(d.toISOString().slice(0, 10));
    const drift = (Math.random() - 0.48) * 0.03;
    const prev = prices.length > 0 ? prices[prices.length - 1] : basePrice * 0.92;
    prices.push(prev * (1 + drift));
  }
  return { ticker, dates, prices, source: "fallback" };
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
