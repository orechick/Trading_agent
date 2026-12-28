/**
 * The index core. Every pick starts from plain index funds at the chosen risk level: the S&P 500 with a quarter in the
 * Nasdaq 100, the funds of the other regions in the chosen split, and BND. A strategy may add to it, for at most 30% of
 * the money, and only when it earned more than the same index funds at the same risk in both halves of the learning years.
 */
import { REGION_FUNDS, REGIONS, type Region, type RegionMix } from "./regions.js";
import { computeMetrics, type Metrics } from "./metrics.js";
import { seededRandom } from "./optimizers.js";
import { riskyCap, specKey, type StrategySpec } from "./strategies.js";
import type { PriceMatrix } from "../data/prices.js";
import { fixedCurve } from "./portfolios.js";

export const CORE = {
  /** Share of the US part in the Nasdaq 100. */
  nasdaq: 0.25,
  /** Most the extra part can be, and what it gets while its lead could still be luck. */
  most: 0.3, some: 0.15,
  /** Chance the lead is real, before and after allowing for how many strategies were tried. */
  sure: 0.9,
  /** First day of the tests: BND exists, and the crash of 2008 is still ahead. */
  from: "2007-05-01",
};
export const CORE_KEY = specKey("core", { extra: null, nasdaq: CORE.nasdaq, share: 0 });
export const isCore = (key: string | null | undefined) => !!key?.startsWith("core(");

const pct = (x: number) => `${Math.round(x * 100)}%`;
export function coreSpec(extra: StrategySpec | null = null, share = 0): StrategySpec {
  const params = { nasdaq: CORE.nasdaq, extra: extra?.key ?? null, share: extra ? share : 0 };
  return { key: specKey("core", params), family: "core", params, origin: extra ? "ensemble" : "builtin", name: extra ? `Index core + ${pct(share)} ${extra.name}` : "Index core",
    rationale: `S&P 500, Nasdaq 100 and bond funds at the chosen risk level${extra ? `, with ${pct(share)} in a strategy that beat them at the same risk in both halves of the learning years` : ""}.` };
}

/** What the core holds. A region whose fund did not trade yet gives its share to the others. */
export function coreWeights(shares: number, mix: RegionMix | null | undefined, nasdaq: number, priced: (s: string) => boolean): Record<string, number> {
  const out: Record<string, number> = {}, split: RegionMix = mix ?? { us: 1, il: 0, world: 0 };
  const funds = (r: Region): [string, number][] => (r === "us" ? ([["SPY", 1 - nasdaq], ["QQQ", nasdaq]] as [string, number][]) : REGION_FUNDS[r]).filter(([s, w]) => w > 0 && priced(s));
  const open = REGIONS.filter((r) => split[r] > 0 && funds(r).length), total = open.reduce((a, r) => a + split[r], 0);
  if (total > 0) for (const r of open) { const f = funds(r), t = f.reduce((a, [, w]) => a + w, 0); for (const [s, w] of f) out[s] = (out[s] ?? 0) + (shares * split[r] * w) / total / t; }
  if (shares < 1 && priced("BND")) out.BND = 1 - shares;
  return Object.fromEntries(Object.entries(out).filter(([, w]) => w > 1e-9));
}
export const coreAt = (riskLevel: number, mix: RegionMix | null | undefined, nasdaq: number, priced: (s: string) => boolean) => coreWeights(riskyCap(riskLevel), mix, nasdaq, priced);

// ---------- the same risk ----------
export interface Line { dates: string[]; equity: number[] }
const between = (l: Line, start: string, end: string) => { let i = 0, j = l.dates.length - 1; while (i < l.dates.length && l.dates[i] < start) i++; while (j >= 0 && l.dates[j] > end) j--; return [i, j] as const; };
/** Daily returns of a line on the given days; a day it does not have counts as no change. */
function onDays(l: Line, days: string[]): number[] {
  const at = new Map(l.dates.map((d, i) => [d, l.equity[i]])), out: number[] = []; let last = at.get(days[0]) ?? null;
  for (const d of days.slice(1)) { const v = at.get(d) ?? last; out.push(last && v ? v / last - 1 : 0); last = v; }
  return out;
}
/** Share of `shares`, the rest in `bonds`, that swings as much as `target` did. Above all shares there is nothing to compare with, so it stops at 100%. */
export function shareForRisk(target: number[], shares: number[], bonds: number[]): number {
  const n = target.length, mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / n, [mt, ms, mb] = [mean(target), mean(shares), mean(bonds)];
  let vt = 0, vs = 0, vb = 0, c = 0; for (let i = 0; i < n; i++) { vt += (target[i] - mt) ** 2; vs += (shares[i] - ms) ** 2; vb += (bonds[i] - mb) ** 2; c += (shares[i] - ms) * (bonds[i] - mb); }
  const risk = (x: number) => x * x * vs + 2 * x * (1 - x) * c + (1 - x) ** 2 * vb;
  // below the calmest mix more shares do not mean more risk, so the search starts there
  const calm = Math.max(0, Math.min(1, (vb - c) / Math.max(vs + vb - 2 * c, 1e-18)));
  if (vt >= risk(1)) return 1; if (vt <= risk(calm)) return calm;
  let lo = calm, hi = 1; for (let k = 0; k < 40; k++) { const mid = (lo + hi) / 2; if (risk(mid) < vt) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}
/** SPY and BND, mixed so that they swung as much as this line between two days. */
export function sameRisk(m: PriceMatrix, line: Line, start: string, end: string): { share: number; line: Line } | null {
  const from = m.dates.indexOf(line.dates[0]); if (from < 0 || !m.prices.SPY || !m.prices.BND) return null;
  const spy = fixedCurve(m, { SPY: 1 }, from), bnd = fixedCurve(m, { BND: 1 }, from); if (!spy || !bnd || bnd.coverage < 1) return null;
  const [i, j] = between(line, start, end); if (j - i < 20) return null;
  const days = line.dates.slice(i, j + 1), share = shareForRisk(onDays(line, days), onDays(spy, days), onDays(bnd, days)), mix = fixedCurve(m, { SPY: share, BND: 1 - share }, from);
  return mix && { share, line: { dates: mix.dates, equity: mix.equity } };
}

// ---------- did a strategy earn its place ----------
export interface Trial { early: number; late: number; lead: number; share: number; excess: Float64Array }
/** One strategy against the core funds at the same risk, over the learning years only. It must have run through all of them. */
export function trial(line: Line, shares: Line, bonds: Line, [a, middle, z]: [string, string, string]): Trial | null {
  const [i, j] = between(line, a, z); if (j - i < 250 || Date.parse(line.dates[i]) - Date.parse(a) > 10 * 86400000) return null;
  const days = line.dates.slice(i, j + 1), own = onDays(line, days), rs = onDays(shares, days), rb = onDays(bonds, days), share = shareForRisk(own, rs, rb), excess = new Float64Array(own.length);
  let mine = 0, theirs = 0, half: [number, number, number] | null = null;
  for (let k = 0; k < own.length; k++) {
    const b = share * rs[k] + (1 - share) * rb[k]; mine += Math.log1p(own[k]); theirs += Math.log1p(b); excess[k] = Math.log1p(own[k]) - Math.log1p(b);
    if (!half && days[k + 1] > middle) half = [mine, theirs, k + 1];
  }
  if (!half) return null;
  const n = own.length, year = (x: number, count: number) => Math.expm1((x * 252) / count);
  return { share, excess, lead: year(mine, n) - year(theirs, n), early: year(half[0], half[2]) - year(half[1], half[2]), late: year(mine - half[0], n - half[2]) - year(theirs - half[1], n - half[2]) };
}
/**
 * How sure the lead of one strategy is: alone, and after allowing for the best of everything tried being picked. Months are
 * drawn again and again from the learning years with every strategy's average lead taken out; the second figure asks
 * how often the luckiest of all of them would then look as good as this one.
 */
export function certainty(chosen: Float64Array, tried: Float64Array[], draws = 1000, block = 21): { alone: number; amongAll: number } {
  const all = [chosen, ...tried].filter((x) => x.length === chosen.length), n = chosen.length, r = seededRandom(29), k = Math.ceil(n / block);
  const sums = all.map((x) => { let mean = 0; for (const v of x) mean += v / n; const s = new Float64Array(n + 1); for (let i = 0; i < n; i++) s[i + 1] = s[i] + x[i] - mean; return { mean, s }; });
  const drawn = sums.map(() => new Float64Array(draws));
  for (let d = 0; d < draws; d++) { const at = Array.from({ length: k }, () => Math.floor(r() * (n - block + 1))); sums.forEach(({ s }, i) => { let t = 0; for (const a of at) t += s[a + block] - s[a]; drawn[i][d] = t / (k * block); }); }
  const spread = drawn.map((v) => { let q = 0; for (const x of v) q += x * x; return Math.sqrt(q / draws) || 1e-12; }), z = sums[0].mean / spread[0];
  let one = 0, any = 0;
  for (let d = 0; d < draws; d++) { if (drawn[0][d] / spread[0] >= z) one++; let top = -Infinity; for (let i = 0; i < drawn.length; i++) top = Math.max(top, drawn[i][d] / spread[i]); if (top >= z) any++; }
  return { alone: 1 - one / draws, amongAll: 1 - any / draws };
}
/** The size of the extra part. */
export const extraShare = (t: Pick<Trial, "early" | "late">, c: { alone: number; amongAll: number }) => (t.early <= 0 || t.late <= 0 || c.alone < CORE.sure ? 0 : c.amongAll >= CORE.sure ? CORE.most : CORE.some);

export interface FairRow { name: string; what: "pick" | "core" | "extra" | "same" | "spy"; learn: Pick<Metrics, "cagr" | "vol" | "maxDrawdown"> | null; test: Pick<Metrics, "cagr" | "vol" | "maxDrawdown"> | null }
export function sliceStats(l: Line, start: string, end: string): FairRow["test"] {
  const [i, j] = between(l, start, end); if (j - i < 20) return null;
  const { cagr, vol, maxDrawdown } = computeMetrics(l.dates.slice(i, j + 1), l.equity.slice(i, j + 1)); return { cagr, vol, maxDrawdown };
}
