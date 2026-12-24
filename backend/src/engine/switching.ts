/**
 * Keep or switch. A new best strategy appears almost every night, and following each one costs money and tax for an
 * edge that is mostly noise. So the portfolio that is followed stays until its strategy is clearly beaten, it is due
 * for the monthly update the strategy was tested with, or the investor changed something.
 */
import { q1, getSetting, setSetting } from "../db.js";
import { mixKey, type RegionMix } from "./regions.js";
import { seededRandom } from "./optimizers.js";
import { MAX_STOCK } from "./strategies.js";
import type { Profile } from "./learning.js";

/** How sure the comparison has to be, how often the followed strategy is updated, and the price of a trade. */
export const SWITCH_RULE = { sure: 0.9, everyDays: 28, costBps: 10 };

export interface Followed { id: number; rootId: number; name: string | null; strategyKey: string; strategyName: string; weights: Record<string, number>; since: string; settings: string; dropped: boolean; pinned: boolean }
export interface Decision {
  action: "start" | "switch" | "update" | "keep"; reason: string; strategy: string; candidate: string | null;
  /** Chance that the new pick is really better than the followed one, on the years the choice may learn from. */
  sure: number | null; turnover: number; costUsd: number; taxUsd: number; days: number;
}

export const settingsKey = (p: { riskLevel: number; horizonDays: number; learnUntil?: string | null; mix?: RegionMix | null; maxStock?: number | null; avoid?: string[] | null }) =>
  [p.riskLevel, p.horizonDays, p.learnUntil ?? "auto", mixKey(p.mix ?? null), p.maxStock ?? MAX_STOCK, ...(p.avoid?.length ? [`without ${p.avoid.join(",")}`] : [])].join("|");
export const profileKey = (p: Profile, avoid?: string[] | null) => settingsKey({ ...p, avoid, learnUntil: p.learnUntilYear ? `${p.learnUntilYear}-12-31` : null });

/** The portfolio the autopilot follows: remembered, or on first use the last daily one with its review. */
export async function followed(): Promise<Followed | null> {
  const id = (await getSetting<{ id: number } | null>("following", null))?.id
    ?? (await q1<{ id: number }>(`SELECT coalesce(p.reviewed_id, p.target_id) AS id FROM review_packets p ORDER BY p.created_at DESC LIMIT 1`))?.id;
  const r = id == null ? null : await q1<any>(`SELECT * FROM portfolio_targets WHERE id = $1`, [id]);
  if (!r) return null;
  // a reviewed version belongs to the daily portfolio it came from, and is as old as that one
  const root = await q1<any>(`WITH RECURSIVE up AS (SELECT id, parent_id, origin, created_at FROM portfolio_targets WHERE id = $1
    UNION ALL SELECT t.id, t.parent_id, t.origin, t.created_at FROM portfolio_targets t JOIN up ON t.id = up.parent_id WHERE up.origin = 'reviewed') SELECT * FROM up ORDER BY id LIMIT 1`, [id]);
  const s = r.explain?.selection ?? {};
  return { id: r.id, rootId: root.id, name: r.name, strategyKey: r.strategy_key, strategyName: r.explain?.strategy?.name ?? r.strategy_key, weights: r.weights, since: new Date(root.created_at).toISOString(), pinned: r.pinned,
    settings: settingsKey({ riskLevel: r.risk_level, horizonDays: r.horizon_days, learnUntil: s.learnUntil, mix: s.mix, maxStock: s.maxStock, avoid: s.avoid }), dropped: r.deleted_at != null || r.archived_at != null };
}
export const follow = (id: number) => setSetting("following", { id });

/** What moving the money costs: trading costs on everything bought or sold, and tax on gains that are cashed in. */
export function switchCost(positions: { symbol: string; shares: number; avg_cost: number; price: number | null }[], cash: number, target: Record<string, number>, taxRate: number) {
  const held = positions.filter((p) => p.price != null && p.price > 0), nav = cash + held.reduce((a, p) => a + p.shares * p.price!, 0);
  if (nav <= 0) return { nav: 0, turnover: 0, costUsd: 0, taxUsd: 0 };
  let traded = 0, sold = 0, gains = 0;
  for (const p of held) {
    const value = p.shares * p.price!, out = value - (target[p.symbol] ?? 0) * nav;
    traded += Math.abs(out);
    if (out > 0) { sold += out; gains += (out / p.price!) * (p.price! - p.avg_cost); }
  }
  for (const [s, w] of Object.entries(target)) if (!held.some((p) => p.symbol === s)) traded += w * nav;
  return { nav, turnover: Math.max(sold, traded - sold) / nav, costUsd: (traded * SWITCH_RULE.costBps) / 10000, taxUsd: Math.max(0, gains) * taxRate };
}

/** Chance that `a` earns more than `b`, from resampled months of the same days. Two equal series give one half. */
export function chanceBetter(a: number[], b: number[], draws = 1000, block = 21): number {
  const n = Math.min(a.length, b.length); if (n < block * 6) return 0.5;
  const sum = new Float64Array(n + 1); for (let i = 0; i < n; i++) sum[i + 1] = sum[i] + Math.log1p(a[i]) - Math.log1p(b[i]);
  if (Math.abs(sum[n]) < 1e-12 && sum.every((x) => Math.abs(x) < 1e-12)) return 0.5;
  const r = seededRandom(17), k = Math.ceil(n / block); let wins = 0;
  for (let d = 0; d < draws; d++) { let s = 0; for (let j = 0; j < k; j++) { const i = Math.floor(r() * (n - block + 1)); s += sum[i + block] - sum[i]; } if (s > 0) wins++; }
  return wins / draws;
}

export interface SwitchInput {
  current: Pick<Followed, "strategyKey" | "strategyName" | "since" | "settings" | "dropped"> | null; settings: string;
  candidate: { key: string; name: string; cagr: number }; incumbent: { cagr: number; sure: number } | null;
  move: { nav: number; turnover: number; costUsd: number; taxUsd: number }; horizonDays: number; unpriced: string[]; now?: Date;
}
export function decideSwitch(x: SwitchInput): Decision {
  const c = x.current, days = c ? Math.floor(((x.now ?? new Date()).getTime() - Date.parse(c.since)) / 86400000) : 0, sure = x.incumbent && c?.strategyKey !== x.candidate.key ? x.incumbent.sure : null;
  const out = (action: Decision["action"], reason: string): Decision => ({ action, reason, strategy: action === "keep" || action === "update" ? c!.strategyName : x.candidate.name, candidate: c && x.candidate.key !== c.strategyKey ? x.candidate.name : null, sure, turnover: x.move.turnover, costUsd: x.move.costUsd, taxUsd: x.move.taxUsd, days });
  if (!c) return out("start", "First portfolio");
  if (c.dropped) return out("switch", "You removed the one followed before");
  if (c.settings !== x.settings) return out("switch", "Your settings, or what you own elsewhere, changed");
  if (!x.incumbent) return out("switch", "Its strategy is no longer in the list");
  if (sure != null && sure >= SWITCH_RULE.sure) {
    // past advantages shrink, so only half of this one is counted on
    const gain = 0.5 * (x.candidate.cagr - x.incumbent.cagr) * (Math.min(365, x.horizonDays) / 365) * x.move.nav, price = x.move.costUsd + x.move.taxUsd;
    if (gain > price) return out("switch", "Clearly better, and worth the cost of moving");
    if (days < SWITCH_RULE.everyDays && !x.unpriced.length) return out("keep", "A better strategy exists, but moving costs more than it is likely to earn");
  }
  if (x.unpriced.length) return out("update", `${x.unpriced.slice(0, 3).join(", ")} stopped trading`);
  if (days >= SWITCH_RULE.everyDays) return out("update", "Monthly update of the same strategy");
  return out("keep", sure == null ? "The same strategy is still the best" : "The new pick is not clearly better");
}
