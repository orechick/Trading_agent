/**
 * Where the stock part of a portfolio is invested: United States, Israel, rest of the world.
 * The split applies to shares and property only. How much is in shares at all is still set by
 * the risk level, and bonds, gold and commodities are left as the strategy chose them.
 */
import type { Asset } from "../data/universe.js";
import { MAX_STOCK } from "./strategies.js";

export type Region = "us" | "il" | "world";
export const REGIONS: Region[] = ["us", "il", "world"];
export type RegionMix = Record<Region, number>;
export const DEFAULT_MIX: RegionMix = { us: 0.65, il: 0.2, world: 0.15 };

const WORLD = new Set(["EFA", "EEM", "VGK", "EWJ", "EWU", "EWG", "EWC", "EWA", "INDA", "MCHI", "EWZ", "EWY", "EWT"]);
/** Broad funds that stand in when a rule has nothing to say about a region, or a stock limit leaves money over. */
export const REGION_FUNDS: Record<Region, [string, number][]> = { us: [["SPY", 1]], il: [["EIS", 1]], world: [["EFA", 0.7], ["EEM", 0.3]] };

/** Null for bonds, gold and commodities. VT counts as US, which is most of what it holds. */
export function regionOf(a: Pick<Asset, "symbol" | "market" | "asset_class">): Region | null {
  if (a.asset_class !== "equity" && a.asset_class !== "reit") return null;
  if (a.market === "IL" || a.symbol === "EIS") return "il";
  return WORLD.has(a.symbol) ? "world" : "us";
}

/** Percentages or fractions in, fractions that add up to 1 out; null means "let the strategy decide". */
export function cleanMix(raw: any): RegionMix | null {
  if (!raw || typeof raw !== "object") return null;
  const v = REGIONS.map((r) => { const n = Number(raw[r]); return Number.isFinite(n) && n > 0 ? n : 0; }), total = v.reduce((a, b) => a + b, 0);
  if (total <= 0) return null;
  return Object.fromEntries(REGIONS.map((r, i) => [r, Math.round((v[i] / total) * 1000) / 1000])) as RegionMix;
}
export const mixKey = (m: RegionMix | null | undefined) => (m ? REGIONS.map((r) => m[r].toFixed(3)).join("/") : "auto");

export function regionShares(w: Record<string, number>, assets: Record<string, Asset>): RegionMix & { total: number } {
  const out = { us: 0, il: 0, world: 0, total: 0 };
  for (const [s, x] of Object.entries(w)) { const r = assets[s] && regionOf(assets[s]); if (r) { out[r] += x; out.total += x; } }
  if (out.total > 0) for (const r of REGIONS) out[r] /= out.total;
  return out;
}

/** Spread `budget` over `parts` (any scale) without a single stock passing its limit; what is left over goes to the region's fund. */
export function fillRegion(region: Region, parts: Record<string, number>, budget: number, assets: Record<string, Asset>, available: (s: string) => boolean, maxStock = MAX_STOCK): Record<string, number> {
  const out: Record<string, number> = {}, total = Object.values(parts).reduce((a, b) => a + b, 0);
  let left = budget;
  if (total > 1e-12) for (const [s, x] of Object.entries(parts)) {
    const want = (x / total) * budget, w = assets[s]?.kind === "stock" ? Math.min(want, maxStock) : want;
    out[s] = w; left -= w;
  }
  if (left > 1e-9) {
    const funds = REGION_FUNDS[region].filter(([s]) => available(s)), ft = funds.reduce((a, [, x]) => a + x, 0);
    if (ft > 0) for (const [s, x] of funds) out[s] = (out[s] ?? 0) + (left * x) / ft;
    else { const k = budget / Math.max(budget - left, 1e-12); for (const s of Object.keys(out)) out[s] *= k; }
  }
  return out;
}

/** Bring finished weights back to the chosen split, after news or a reviewer moved them. */
export function enforceMix(w: Record<string, number>, assets: Record<string, Asset>, mix: RegionMix | null | undefined, available: (s: string) => boolean = (s) => s in assets, maxStock = MAX_STOCK): Record<string, number> {
  if (!mix) return capStocks(w, assets, available, maxStock);
  const have = regionShares(w, assets);
  if (have.total <= 1e-9) return w;
  const out: Record<string, number> = {};
  for (const [s, x] of Object.entries(w)) if (!assets[s] || !regionOf(assets[s])) out[s] = x;
  for (const r of REGIONS) {
    if (mix[r] <= 0) continue;
    const parts = Object.fromEntries(Object.entries(w).filter(([s]) => assets[s] && regionOf(assets[s]) === r));
    for (const [s, x] of Object.entries(fillRegion(r, parts, have.total * mix[r], assets, available, maxStock))) if (x > 1e-9) out[s] = (out[s] ?? 0) + x;
  }
  return out;
}

/** Trim single stocks to the investor's limit; what is trimmed goes to the broad fund of the same region. */
export function capStocks(w: Record<string, number>, assets: Record<string, Asset>, available: (s: string) => boolean = (s) => s in assets, maxStock = MAX_STOCK): Record<string, number> {
  if (maxStock >= MAX_STOCK) return w;
  const out = { ...w };
  for (const [s, x] of Object.entries(w)) {
    if (assets[s]?.kind !== "stock" || x <= maxStock + 1e-9) continue;
    const r = regionOf(assets[s]) ?? "us", funds = REGION_FUNDS[r].filter(([f]) => available(f)), ft = funds.reduce((a, [, k]) => a + k, 0);
    if (ft <= 0) continue;
    out[s] = maxStock;
    for (const [f, k] of funds) out[f] = (out[f] ?? 0) + ((x - maxStock) * k) / ft;
  }
  return out;
}
/** The limit in use: never above the engine's own ceiling for one stock. */
export const cleanMaxStock = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.max(0.02, Math.min(MAX_STOCK, n > 1 ? n / 100 : n)) : MAX_STOCK; };
