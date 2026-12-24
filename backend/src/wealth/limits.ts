/**
 * Keeps the picks from doubling a risk the owner already carries. A company whose shares are already a large part of the
 * owner's money is left out, and shares that move with it are held to a small part of the portfolio together. What is
 * taken out goes to the broad fund of the same region, so the country split stays as chosen.
 */
import type { PriceMatrix } from "../data/prices.js";
import { REGION_FUNDS, regionOf } from "../engine/regions.js";
import type { WealthRule } from "./view.js";

export const RELATED = { stock: 0.6, fund: 0.85, most: 0.15, days: 252 };
const BROAD = new Set(Object.values(REGION_FUNDS).flat().map(([s]) => s));

/** Correlation of daily moves over the last year; null when too few days are shared. */
export function correlation(m: Pick<PriceMatrix, "dates" | "prices">, a: string, b: string): number | null {
  const x = m.prices[a], y = m.prices[b]; if (!x || !y) return null;
  const p: number[] = [], r: number[] = [];
  for (let i = Math.max(1, m.dates.length - RELATED.days); i < m.dates.length; i++) if (x[i] && x[i - 1] && y[i] && y[i - 1]) { p.push(x[i]! / x[i - 1]! - 1); r.push(y[i]! / y[i - 1]! - 1); }
  const n = p.length; if (n < 120) return null;
  const mp = p.reduce((s, v) => s + v, 0) / n, mr = r.reduce((s, v) => s + v, 0) / n; let c = 0, vp = 0, vr = 0;
  for (let i = 0; i < n; i++) { c += (p[i] - mp) * (r[i] - mr); vp += (p[i] - mp) ** 2; vr += (r[i] - mr) ** 2; }
  return vp > 0 && vr > 0 ? c / Math.sqrt(vp * vr) : null;
}

export interface Moved { symbol: string; from: number; to: number; because: string; kind: "owned" | "related" }
export function applyWealth(w: Record<string, number>, m: Pick<PriceMatrix, "dates" | "prices" | "assets">, rule: WealthRule | null | undefined): { weights: Record<string, number>; moved: Moved[] } {
  if (!rule?.avoid.length) return { weights: w, moved: [] };
  const out = { ...w }, moved: Moved[] = [], T = m.dates.length - 1;
  const cut = (s: string, to: number, because: string, kind: Moved["kind"]) => {
    const funds = REGION_FUNDS[regionOf(m.assets[s]) ?? "us"].filter(([f]) => f !== s && m.prices[f]?.[T] != null), total = funds.reduce((a, [, k]) => a + k, 0), freed = out[s] - to;
    if (total <= 0) return;
    if (to > 1e-9) out[s] = to; else delete out[s];
    for (const [f, k] of funds) out[f] = (out[f] ?? 0) + (freed * k) / total;
    moved.push({ symbol: s, from: w[s], to, because, kind });
  };
  for (const s of rule.avoid) if (out[s] > 0 && m.assets[s]) cut(s, 0, s, "owned");
  const related = Object.keys(out).flatMap((s) => {
    const a = m.assets[s]; if (!a || BROAD.has(s) || !regionOf(a)) return [];
    const near = rule.avoid.map((x) => ({ x, c: correlation(m, s, x) ?? 0 })).sort((p, r) => r.c - p.c)[0];
    return near.c >= (a.kind === "stock" ? RELATED.stock : RELATED.fund) ? [{ s, x: near.x }] : [];
  });
  const total = related.reduce((a, r) => a + out[r.s], 0);
  if (total > RELATED.most + 1e-9) for (const r of related) cut(r.s, (out[r.s] * RELATED.most) / total, r.x, "related");
  return { weights: out, moved };
}
