/** Deterministic synthetic market for tests only. Production code never fabricates prices. */
import type { PriceMatrix } from "../src/data/prices.js";
import { DEFAULT_UNIVERSE, type Asset } from "../src/data/universe.js";

function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}
function gauss(r: () => number) { return Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r()); }

/** Funds plus the 40 best-known stocks and 6 Tel Aviv names: enough to exercise every rule quickly. */
export const SMALL = new Set([...DEFAULT_UNIVERSE.filter((a) => a.kind === "etf").map((a) => a.symbol), "AAPL", "MSFT", "NVDA", "GOOGL", "META", "AMZN", "TSLA", "AVGO", "ORCL", "CRM", "AMD", "ADBE", "NFLX", "DIS", "HD", "MCD", "PG", "COST", "WMT", "KO", "PEP", "LLY", "UNH", "JNJ", "MRK", "ABBV", "BRK-B", "JPM", "V", "MA", "BAC", "XOM", "CVX", "NEE", "PLD", "LIN", "CAT", "GE", "RTX", "HON", "LUMI.TA", "POLI.TA", "TEVA.TA", "NICE.TA", "ESLT.TA", "ICL.TA"]);

export function syntheticMatrix(years = 9, seed = 7, all = false): PriceMatrix {
  const r = rng(seed);
  const dates: string[] = [];
  const d = new Date(Date.UTC(2015, 0, 2));
  while (dates.length < years * 252) {
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) dates.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  const assets: Record<string, Asset> = {};
  const prices: Record<string, (number | null)[]> = {};
  const market = dates.map(() => gauss(r));
  DEFAULT_UNIVERSE.filter((a) => a.currency === "USD" && (all || SMALL.has(a.symbol))).forEach((a, k) => {
    assets[a.symbol] = a;
    const bond = a.asset_class === "bond";
    const vol = (bond ? 0.05 : a.kind === "stock" ? 0.28 : 0.17) / Math.sqrt(252);
    const drift = (bond ? 0.03 : 0.05 + (k % 7) * 0.012) / 252;
    const beta = bond ? -0.1 : 0.7;
    let p = 50 + k;
    prices[a.symbol] = dates.map((_, i) => {
      p *= 1 + drift + vol * (beta * market[i] + Math.sqrt(1 - beta * beta) * gauss(r));
      return p;
    });
  });
  return { dates, prices, assets, missing: [] };
}

/** Test-only price provider: deterministic per-symbol random walk on weekdays up to today. */
export function fakeProvider(opts: { fail?: Set<string> } = {}) {
  const series = (symbol: string) => {
    let seed = 0; for (const c of symbol) seed = (seed * 31 + c.charCodeAt(0)) >>> 0;
    const r = rng(seed || 1);
    const bond = ["BND", "TLT", "IEF", "TIP", "SHY"].includes(symbol), fx = symbol.includes("=X");
    const vol = (fx ? 0.06 : bond ? 0.05 : 0.2) / Math.sqrt(252), drift = (fx ? 0 : bond ? 0.03 : 0.04 + (seed % 9) * 0.012) / 252;
    let p = fx ? 3.6 : symbol.endsWith(".TA") ? 3000 + (seed % 5000) : 40 + (seed % 200);
    const out: { date: string; close: number }[] = [];
    const d = new Date(Date.UTC(2014, 0, 2)), end = Date.now();
    while (d.getTime() <= end) {
      if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) { p *= 1 + drift + vol * gauss(r); out.push({ date: d.toISOString().slice(0, 10), close: p }); }
      d.setUTCDate(d.getUTCDate() + 1);
    }
    return out;
  };
  return {
    name: "fake", configured: () => true,
    async history(symbol: string, from: string) { if (opts.fail?.has(symbol)) throw new Error("no data"); return series(symbol).filter((b) => b.date >= from); },
    async quote(symbol: string) { const s = series(symbol); return { price: s[s.length - 1].close, prevClose: s[s.length - 2].close }; },
  };
}
