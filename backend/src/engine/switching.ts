/**
 * Keep or switch. A new best strategy appears almost every night, and following each one costs money and tax for an
 * edge that is mostly noise. A steady portfolio comes first: it changes at most once in four weeks, and then only when
 * another strategy is clearly ahead by every test below, or for the monthly update the strategy was tested with.
 * New settings move the same strategy inside the new limits; they are no reason to jump to another one.
 */
import { q1, getSetting, setSetting } from "../db.js";
import { mixKey, type RegionMix } from "./regions.js";
import { seededRandom } from "./optimizers.js";
import { isCore } from "./core.js";
import { MAX_STOCK } from "./strategies.js";
import type { Profile } from "./learning.js";

/**
 * How sure the comparison has to be, how far ahead the new strategy must be a year, the shortest time between two
 * changes, the share of the money an update must move to be worth doing, and the price of a trade.
 */
export const SWITCH_RULE = { sure: 0.9, lead: 0.02, everyDays: 28, band: 0.05, costBps: 10 };

export interface Followed { id: number; rootId: number; name: string | null; strategyKey: string; strategyName: string; weights: Record<string, number>; since: string; settings: string; dropped: boolean; pinned: boolean; origin: string; /** A mix the owner made: only the owner changes it. */ own: boolean }
export interface Move { nav: number; turnover: number; costUsd: number; taxUsd: number }
/** One condition of a switch: what was found, what is needed, and whether it holds. */
export interface Check { key: "sure" | "lead" | "days" | "worth"; value: number; need: number; ok: boolean }
export interface Decision {
  action: "start" | "switch" | "update" | "keep"; reason: string; strategy: string; candidate: string | null;
  /** Chance that the new pick is really better than the followed one, on the years the choice may learn from. */
  sure: number | null; turnover: number; costUsd: number; taxUsd: number; days: number;
  /** The conditions for a switch, when tonight's pick is another strategy. All of them must hold. */
  checks: Check[];
}

export const settingsKey = (p: { riskLevel: number; horizonDays: number; learnUntil?: string | null; mix?: RegionMix | null; maxStock?: number | null; avoid?: string[] | null; rules?: string | null }) =>
  [p.riskLevel, p.horizonDays, p.learnUntil ?? "auto", mixKey(p.mix ?? null), p.maxStock ?? MAX_STOCK, ...(p.avoid?.length ? [`without ${p.avoid.join(",")}`] : []), ...(p.rules ? [`rules ${p.rules}`] : [])].join("|");
export const profileKey = (p: Profile, avoid?: string[] | null, rules?: string | null) => settingsKey({ ...p, avoid, rules, learnUntil: p.learnUntilYear ? `${p.learnUntilYear}-12-31` : null });

/** The portfolio the autopilot follows: remembered, or on first use the last daily one with its review. */
export async function followed(): Promise<Followed | null> {
  const set = await getSetting<{ id: number; since?: string | null } | null>("following", null), id = set?.id
    ?? (await q1<{ id: number }>(`SELECT coalesce(p.reviewed_id, p.target_id) AS id FROM review_packets p ORDER BY p.created_at DESC LIMIT 1`))?.id;
  const r = id == null ? null : await q1<any>(`SELECT * FROM portfolio_targets WHERE id = $1`, [id]);
  if (!r) return null;
  // a reviewed or adjusted version belongs to the portfolio it came from, and is as old as that one
  const root = await q1<any>(`WITH RECURSIVE up AS (SELECT id, parent_id, origin, created_at FROM portfolio_targets WHERE id = $1
    UNION ALL SELECT t.id, t.parent_id, t.origin, t.created_at FROM portfolio_targets t JOIN up ON t.id = up.parent_id WHERE up.origin IN ('reviewed', 'override')) SELECT * FROM up ORDER BY id LIMIT 1`, [id]);
  const s = r.explain?.selection ?? {};
  return { id: r.id, rootId: root.id, name: r.name, strategyKey: r.strategy_key, strategyName: r.explain?.strategy?.name ?? r.strategy_key, weights: r.weights, since: set?.since ?? new Date(root.created_at).toISOString(), pinned: r.pinned, origin: r.origin, own: r.strategy_key === "custom" || !!r.explain?.override?.own,
    settings: settingsKey({ riskLevel: r.risk_level, horizonDays: r.horizon_days, learnUntil: s.learnUntil, mix: s.mix, maxStock: s.maxStock, avoid: s.avoid, rules: s.rules }), dropped: r.deleted_at != null || r.archived_at != null };
}
/** Follow a portfolio. `since` starts the time until the next switch; without it the portfolio's own date counts. */
export const follow = (id: number, since: string | null = null) => setSetting("following", { id, since });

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
  current: Pick<Followed, "strategyKey" | "strategyName" | "since" | "settings" | "dropped"> & { own?: boolean } | null; settings: string;
  candidate: { key: string; name: string; cagr: number }; incumbent: { cagr: number; sure: number } | null;
  /** What moving to the new pick takes, and what bringing the followed strategy up to date takes. */
  move: Move; refresh?: Move; horizonDays: number; unpriced: string[]; now?: Date;
  /** The owner's controls: paused until a day, or a change the owner said no to (a strategy key, "update"). */
  paused?: string | null; declined?: string | null;
}
export function decideSwitch(x: SwitchInput): Decision {
  const c = x.current, days = c ? Math.floor(((x.now ?? new Date()).getTime() - Date.parse(c.since)) / 86400000) : 0, other = !!c && c.strategyKey !== x.candidate.key, sure = x.incumbent && other ? x.incumbent.sure : null, refresh = x.refresh ?? x.move;
  const checks: Check[] = [];
  const out = (action: Decision["action"], reason: string): Decision => {
    const stay = action === "keep" || action === "update", m = action === "update" || (action === "keep" && !other) ? refresh : x.move;
    return { action, reason, strategy: stay ? c!.strategyName : x.candidate.name, candidate: other ? x.candidate.name : null, sure, turnover: m.turnover, costUsd: m.costUsd, taxUsd: m.taxUsd, days, checks };
  };
  if (!c) return out("start", "First portfolio");
  if (c.dropped) return out("switch", "You removed the one followed before");
  if (c.own) return out("keep", "Autopilot holds your own mix, so only you change it");
  if (x.paused) return out("keep", `You paused Autopilot until ${x.paused}`);
  if (isCore(x.candidate.key) && !isCore(c.strategyKey) && x.declined !== x.candidate.key) return out("switch", "Autopilot now starts from an index core");
  if (!x.incumbent) return out("switch", "Its strategy is no longer in the list");
  const changed = c.settings !== x.settings, due = days >= SWITCH_RULE.everyDays;
  if (other) {
    // past advantages shrink, so only half of this one is counted on
    const lead = x.candidate.cagr - x.incumbent.cagr, gain = 0.5 * lead * (Math.min(365, x.horizonDays) / 365) * x.move.nav, price = x.move.costUsd + x.move.taxUsd;
    checks.push({ key: "sure", value: sure!, need: SWITCH_RULE.sure, ok: sure! >= SWITCH_RULE.sure }, { key: "lead", value: lead, need: SWITCH_RULE.lead, ok: lead >= SWITCH_RULE.lead },
      { key: "worth", value: gain, need: price, ok: gain > price }, { key: "days", value: days, need: SWITCH_RULE.everyDays, ok: due || changed });
    if (checks.every((k) => k.ok) && x.declined !== x.candidate.key) return out("switch", changed ? "Your settings changed, and another strategy is clearly better for them" : "Clearly better, and worth the cost of moving");
  }
  if (x.declined === "update") return out("keep", "You said no to the last update");
  if (x.unpriced.length) return out("update", `${x.unpriced.slice(0, 3).join(", ")} stopped trading`);
  if (changed) return out("update", "Your settings, or what you own elsewhere, changed. The strategy stays the same");
  if (due) return refresh.turnover >= SWITCH_RULE.band ? out("update", "Monthly update of the same strategy") : out("keep", "The monthly update would move too little to be worth trading");
  if (!other) return out("keep", "The same strategy is still the best");
  const failed = checks.filter((k) => !k.ok).map((k) => k.key);
  if (!failed.length) return out("keep", "You said no to this strategy a short while ago");
  return out("keep", failed.length === 1 && failed[0] === "days" ? "A better strategy exists, but the last change was too recent" : failed.length === 1 && failed[0] === "worth" ? "A better strategy exists, but moving costs more than it is likely to earn" : "The new pick is not clearly better");
}
