/** Deterministic synthetic market for tests only. Production code never fabricates prices. */
import type { PriceMatrix } from "../src/data/prices.js";
import { DEFAULT_UNIVERSE, type Asset } from "../src/data/universe.js";

function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}
function gauss(r: () => number) { return Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r()); }

export function syntheticMatrix(years = 9, seed = 7): PriceMatrix {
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
  DEFAULT_UNIVERSE.filter((a) => a.currency === "USD").forEach((a, k) => {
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
