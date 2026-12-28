/** A second opinion on any mix: what it risks, how it would have done, how it differs from Autopilot, and which of the owner's rules it breaks. */
import { addDays, loadMatrix, today } from "../data/prices.js";
import { sectorOf } from "../data/universe.js";
import { wealthRule } from "../wealth/view.js";
import { spreadOf } from "./analysis.js";
import { downsample } from "./backtest.js";
import { sameRisk } from "./core.js";
import { computeMetrics, drawdownBudget } from "./metrics.js";
import { getProfile, paperState } from "./learning.js";
import { cleanWeights, fixedCurve } from "./portfolios.js";
import { regionShares } from "./regions.js";
import { applyOwner, owner } from "./rules.js";
import { followed } from "./switching.js";

export interface Finding { level: "good" | "watch"; text: string }
const pc = (x: number, d = 0) => `${(x * 100).toFixed(d)}%`;
/** Shared part of two portfolios: what would not have to be traded to get from one to the other. */
export const overlap = (a: Record<string, number>, b: Record<string, number>) => Object.entries(a).reduce((s, [k, x]) => s + Math.min(x, b[k] ?? 0), 0);
export function correlationOf(a: number[], b: number[]): number | null {
  const n = Math.min(a.length, b.length) - 1; if (n < 60) return null;
  const r = (v: number[]) => v.slice(v.length - n).map((x, i, all) => (i ? x / all[i - 1] - 1 : 0)).slice(1), x = r(a), y = r(b), mx = x.reduce((p, q) => p + q, 0) / x.length, my = y.reduce((p, q) => p + q, 0) / y.length;
  let c = 0, vx = 0, vy = 0; for (let i = 0; i < x.length; i++) { c += (x[i] - mx) * (y[i] - my); vx += (x[i] - mx) ** 2; vy += (y[i] - my) ** 2; }
  return vx > 0 && vy > 0 ? c / Math.sqrt(vx * vy) : null;
}

export async function checkMix(raw: Record<string, number>, years = 5) {
  const weights = await cleanWeights(raw), [profile, f, paper, wealth, own] = [await getProfile(), await followed(), await paperState(), await wealthRule().catch(() => null), await owner()];
  const auto = f && !f.dropped ? (paper?.positions.length ? Object.fromEntries(paper.positions.filter((p) => p.weight).map((p) => [p.symbol, p.weight!])) : f.weights) : null;
  const m = await loadMatrix({ start: addDays(today(), -Math.round(years * 365.25) - 20), symbols: [...new Set([...Object.keys(weights), ...Object.keys(auto ?? {}), "SPY", "BND"])], includeInactive: true });
  // the longest period in which every holding already traded, up to five years
  const T = m.dates.length - 1, listed = Object.keys(weights).map((s) => m.prices[s]?.findIndex((x) => x != null) ?? -1), unpriced = Object.keys(weights).filter((s) => m.prices[s]?.[T] == null);
  const from = Math.max(0, ...listed.filter((i) => i >= 0)), late = Object.keys(weights).find((s) => m.prices[s]?.findIndex((x) => x != null) === from && from > 25);
  const line = (w: Record<string, number>) => { const c = fixedCurve(m, w, from); return c && c.dates.length >= 40 ? c : null; }, mine = line(weights), spy = line({ SPY: 1 }), other = auto ? line(auto) : null, stats = (c: typeof mine) => (c ? computeMetrics(c.dates, c.equity) : null);
  const near = mine && sameRisk(m, mine, mine.dates[0], mine.dates[mine.dates.length - 1]), same = near ? computeMetrics(near.line.dates, near.line.equity) : null;
  const [a, s, b] = [stats(mine), stats(spy), stats(other)], spread = spreadOf(weights, m.assets), limit = drawdownBudget(profile.riskLevel), out: Finding[] = [];
  if (a) out.push(-a.maxDrawdown > limit ? { level: "watch", text: `Fell ${pc(-a.maxDrawdown)} at worst. Your limit is ${pc(limit)}` } : { level: "good", text: `Fell ${pc(-a.maxDrawdown)} at worst, inside your limit of ${pc(limit)}` });
  if (a && s) out.push({ level: a.cagr >= s.cagr ? "good" : "watch", text: `${pc(a.cagr, 1)} a year, against ${pc(s.cagr, 1)} for SPY` });
  if (a && same) out.push({ level: a.cagr >= same.cagr ? "good" : "watch", text: `SPY and bonds with the same swings earned ${pc(same.cagr, 1)} a year` });
  const single = Object.entries(weights).filter(([x, w]) => m.assets[x]?.kind === "stock" && w > profile.maxStock + 0.001).sort((x, y) => y[1] - x[1]);
  if (single.length) out.push({ level: "watch", text: `${single.map(([x, w]) => `${x} ${pc(w)}`).slice(0, 3).join(", ")} ${single.length === 1 ? "is" : "are"} above your ${pc(profile.maxStock)} limit for one stock` });
  const narrow = spread.sectors.find((x) => x.weight > 0.3 && !["Broad equity", "Bonds"].includes(x.name)); if (narrow) out.push({ level: "watch", text: `${pc(narrow.weight)} is in ${narrow.name}` });
  const limited = applyOwner(weights, m, wealth, own), broken = [...new Set(limited.rules.map((x) => x.rule))];
  for (const r of broken) out.push({ level: "watch", text: `Breaks your rule: ${r}` });
  if (limited.moved.length) out.push({ level: "watch", text: `You already own much of the same outside this portfolio: ${[...new Set(limited.moved.map((x) => x.symbol))].join(", ")}` });
  if (unpriced.length) out.push({ level: "watch", text: `No current price for ${unpriced.join(", ")}` });
  const shared = auto ? overlap(weights, auto) : null;
  if (shared != null) out.push({ level: "good", text: shared > 0.6 ? `${pc(shared)} the same as Autopilot, so it adds little` : `${pc(shared)} the same as Autopilot` });
  return {
    weights, findings: out, from: m.dates[from] ?? null, to: m.dates[T] ?? null, shortBecause: late ?? null, mix: a, spy: s, same, autopilot: b, overlap: shared, correlation: mine && other ? correlationOf(mine.equity, other.equity) : null,
    regions: regionShares(weights, m.assets), sectors: spread.sectors.slice(0, 6), fixed: broken.length || limited.moved.length ? limited.weights : null,
    lines: mine && spy ? downsample(mine.dates, mine.equity, 160).map((p, i) => ({ date: p.date, mix: p.value, spy: downsample(spy.dates, spy.equity, 160)[i]?.value ?? null, autopilot: other ? downsample(other.dates, other.equity, 160)[i]?.value ?? null : null })) : [],
    names: Object.fromEntries(Object.keys(weights).map((x) => [x, { name: m.assets[x]?.name ?? x, sector: m.assets[x] ? sectorOf(m.assets[x]) : "Unknown" }])),
  };
}
