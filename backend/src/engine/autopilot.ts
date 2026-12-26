/**
 * The controls of the Autopilot, the one paper portfolio the system manages: decide alone or ask first, pause, change
 * the plan, add or end a rule, take over another portfolio, and undo the last change. Every change is shown before it
 * is made, with what it moves and costs. Nothing here places a real order.
 */
import { q, q1, getSetting, setSetting } from "../db.js";
import { latestUsdPrices, loadMatrix, today } from "../data/prices.js";
import { wealthRule } from "../wealth/view.js";
import { getProfile, markPaper, paperState, rebalancePaper, type Profile } from "./learning.js";
import { REGIONS } from "./regions.js";
import { activeRules, applyOwner, cleanRule, endRules, ownerWith, reviveRules, rulesKey, ruleText, saveRule, type Rule, type RuleInput } from "./rules.js";
import { currentWeights, loadPool } from "./scenarios.js";
import { follow, followed, switchCost, type Decision, type Followed } from "./switching.js";
import { defaultName, portfolioRow, setArchived } from "./portfolios.js";
import { plainName } from "./strategies.js";

export interface Controls { mode: "auto" | "ask"; pausedUntil: string | null }
export async function getControls(day = today()): Promise<Controls> {
  const c = { mode: "auto", pausedUntil: null, ...(await getSetting<Partial<Controls>>("autopilot", {})) } as Controls;
  return { ...c, pausedUntil: c.pausedUntil && c.pausedUntil >= day ? c.pausedUntil : null };
}
export async function saveControls(b: any): Promise<Controls> {
  const cur = await getControls(), p = b?.pausedUntil;
  if (p != null && (!/^\d{4}-\d\d-\d\d$/.test(String(p)) || String(p) < today())) throw new Error("Pause until today or a later day.");
  const next: Controls = { mode: b?.mode === "ask" || b?.mode === "auto" ? b.mode : cur.mode, pausedUntil: p === undefined ? cur.pausedUntil : p };
  await setSetting("autopilot", next); return next;
}

// ---------- waiting for the owner ----------
export interface Pending { targetId: number; kind: "start" | "switch" | "update" | "review"; key: string; name: string; reason: string; at: string; turnover: number; costUsd: number; taxUsd: number }
export async function pending(): Promise<Pending | null> {
  const p = await getSetting<Pending | null>("autopilot_pending", null);
  return p && (await q1(`SELECT 1 FROM portfolio_targets WHERE id = $1`, [p.targetId])) ? p : null;
}
/** What a waiting change would move, largest first. */
export async function pendingMoves(targetId: number) {
  const to = ((await q1<{ weights: Record<string, number> }>(`SELECT weights FROM portfolio_targets WHERE id = $1`, [targetId]))?.weights ?? {}), from = await heldWeights({});
  return [...new Set([...Object.keys(from), ...Object.keys(to)])].map((symbol) => ({ symbol, from: from[symbol] ?? 0, to: to[symbol] ?? 0 })).filter((x) => Math.abs(x.to - x.from) >= 0.002).sort((a, b) => Math.abs(b.to - b.from) - Math.abs(a.to - a.from)).slice(0, 12);
}
export const askOwner = (p: Pending) => setSetting("autopilot_pending", p);
export const clearPending = () => setSetting("autopilot_pending", null);
/** Something the owner said no to is not proposed again for four weeks. */
export const NO_DAYS = 28;
export const declined = async (day = today()) => { const d = await getSetting<{ key: string; until: string } | null>("autopilot_declined", null); return d && d.until >= day ? d.key : null; };
const decline = (key: string) => setSetting("autopilot_declined", { key, until: new Date(Date.now() + NO_DAYS * 86400000).toISOString().slice(0, 10) });

// ---------- undo ----------
interface Undo { what: string; at: string; day: string; followingId: number | null; since: string | null; newKey: string | null; positions: { symbol: string; shares: number; avg_cost: number }[]; cash: number; trade: number; archived: number[]; profile?: Profile; added?: number[]; ended?: number[] }
const newest = async () => (await q1<{ d: string | null }>(`SELECT max(date)::text AS d FROM prices WHERE symbol IN ('SPY', 'EIS', 'BND')`))?.d ?? today();
/** Remember how everything stood, just before a change. */
export async function remember(what: string, extra: Partial<Undo> = {}): Promise<void> {
  const f = await followed(), acct = await q1<{ cash: number }>(`SELECT cash::float8 AS cash FROM paper_account WHERE id = 1`); if (!acct) return;
  await setSetting("autopilot_undo", { what, at: new Date().toISOString(), day: await newest(), followingId: f?.id ?? null, since: f?.since ?? null, newKey: null, cash: acct.cash, archived: [],
    positions: await q(`SELECT symbol, shares::float8 AS shares, avg_cost::float8 AS avg_cost FROM paper_positions`), trade: (await q1<{ id: number }>(`SELECT coalesce(max(id), 0)::int AS id FROM paper_trades`))!.id, ...extra } satisfies Undo);
}
export const amendUndo = async (x: Partial<Undo>) => { const u = await getSetting<Undo | null>("autopilot_undo", null); if (u) await setSetting("autopilot_undo", { ...u, ...x }); };
export async function undoable() {
  const u = await getSetting<Undo | null>("autopilot_undo", null); if (!u || !u.followingId) return null;
  return { what: u.what, at: u.at, free: u.day === (await newest()) };
}
/** Back to how it stood. Before the next closing prices this is free; later the shares are traded back at today's prices. */
export async function undo() {
  const u = await getSetting<Undo | null>("autopilot_undo", null); if (!u || !u.followingId) return null;
  const free = u.day === (await newest());
  if (free) {
    const s = u.positions; await q(`DELETE FROM paper_positions WHERE NOT symbol = ANY($1)`, [s.map((p) => p.symbol)]);
    await q(`INSERT INTO paper_positions (symbol, shares, avg_cost) SELECT symbol, shares, avg_cost FROM jsonb_to_recordset($1::jsonb) AS t(symbol text, shares numeric, avg_cost numeric) ON CONFLICT (symbol) DO UPDATE SET shares = EXCLUDED.shares, avg_cost = EXCLUDED.avg_cost`, [JSON.stringify(s)]);
    await q(`UPDATE paper_account SET cash = $1 WHERE id = 1`, [u.cash]); await q(`UPDATE paper_trades SET undone = TRUE WHERE id > $1`, [u.trade]); await markPaper();
  } else {
    const px = await latestUsdPrices(u.positions.map((p) => p.symbol)), v = u.positions.map((p) => [p.symbol, p.shares * (px[p.symbol]?.price ?? p.avg_cost)] as const), nav = u.cash + v.reduce((a, [, x]) => a + x, 0);
    await rebalancePaper(u.followingId, Object.fromEntries(v.map(([s, x]) => [s, x / nav])), 0);
  }
  if (u.profile) await setSetting("profile", u.profile);
  if (u.added?.length) await endRules(u.added);
  if (u.ended?.length) await reviveRules(u.ended);
  const now = await followed();
  await q(`UPDATE portfolio_targets SET archived_at = NULL, archive_reason = NULL WHERE id = ANY($1)`, [[u.followingId, ...u.archived]]);
  if (now && now.id !== u.followingId && isSystem(now.origin) && !now.pinned) await setArchived(now.id, true, "You undid this change");
  await follow(u.followingId, u.since);
  if (u.newKey) await decline(u.newKey);
  await setSetting("autopilot_undo", null); await clearPending(); await log(`Undid: ${u.what}`, u.followingId);
  return { id: u.followingId, free };
}

const log = (what: string, targetId: number) => q(`INSERT INTO learning_log (kind, detail) VALUES ('autopilot', $1)`, [JSON.stringify({ what, targetId })]);
const isSystem = (origin: string) => ["daily", "reviewed", "override", "candidate"].includes(origin);

// ---------- one way to change it ----------
export interface ChangeInput { plan?: any; rule?: any; endRule?: number; targetId?: number }
interface Work { parent: any; weights: Record<string, number>; profile: Profile; rules: Rule[]; what: string; changes: { label: string; from: string; to: string }[]; own: boolean; rule?: RuleInput; endRule?: Rule; switching: boolean; notes: string[] }

const pct = (x: number) => `${Math.round(x * 100)}%`;
export function planChanges(a: Profile, b: Profile): { label: string; from: string; to: string }[] {
  const time = (d: number) => (d < 60 ? `${Math.round(d / 7)} weeks` : d < 700 ? `${Math.round(d / 30.4)} months` : `${Math.round(d / 365)} years`), split = (m: Profile["mix"]) => (m ? REGIONS.map((r) => pct(m[r])).join(" / ") : "Automatic");
  const cash = (c: Profile["capital"]) => `$${Math.round(c.usd).toLocaleString("en-US")} + ₪${Math.round(c.ils).toLocaleString("en-US")}`;
  return ([["Money", cash(a.capital), cash(b.capital)], ["Risk", `${a.riskLevel} of 10`, `${b.riskLevel} of 10`], ["Time", time(a.horizonDays), time(b.horizonDays)], ["US / Israel / world", split(a.mix), split(b.mix)],
    ["Most in one stock", pct(a.maxStock), pct(b.maxStock)], ["Learn until", String(a.learnUntilYear ?? "Automatic"), String(b.learnUntilYear ?? "Automatic")]] as const).filter(([, x, y]) => x !== y).map(([label, from, to]) => ({ label, from, to }));
}

async function work(b: ChangeInput, cleanPlan: (raw: any, cur: Profile) => Profile): Promise<Work> {
  const [f, profile, rules, pool, wealth] = [await followed(), await getProfile(), await activeRules(), await loadPool(), await wealthRule().catch(() => null)];
  const m = await loadMatrix(), current = f && !f.dropped ? await portfolioRow(f.id) : null, notes: string[] = [];
  const strategyWeights = async (p: Profile, list: Rule[], key: string) => { const spec = pool.find((s) => s.key === key); return spec ? tidy(applyOwner(currentWeights(m, spec, pool, p.riskLevel, p.mix, p.maxStock), m, wealth, await ownerWith(list)).weights) : null; };
  if (b.targetId) {
    const row = await portfolioRow(b.targetId); if (!row) throw new Error("That portfolio was removed.");
    if (f?.id === row.id && !f?.dropped) throw new Error("Autopilot already holds this portfolio.");
    const own = row.strategy_key === "custom" || !pool.some((s) => s.key === row.strategy_key), s = row.explain?.selection, next: Profile = own ? profile : { ...profile, riskLevel: row.risk_level, horizonDays: row.horizon_days, ...(s ? { learnUntilYear: s.learnUntil ? Number(String(s.learnUntil).slice(0, 4)) : null, mix: s.mix ?? null, maxStock: s.maxStock ?? profile.maxStock } : {}) };
    if (own) notes.push("This is your own mix, so Autopilot keeps it as it is. It still shows you every night's best strategy.");
    const r = applyOwner(row.weights, m, wealth, await ownerWith(rules)); if (r.rules.length) notes.push(`Your rules change ${r.rules.map((x) => x.symbol).join(", ")}.`);
    return { parent: row, weights: tidy(r.weights), profile: next, rules, what: `Switched to ${row.name ?? defaultName(row)}`, changes: planChanges(profile, next), own, switching: true, notes };
  }
  if (!current || !f) throw new Error("Autopilot has no portfolio yet. The first one arrives after the next nightly run.");
  // after a switch the paper money moves only once the news review is in; until then the new portfolio is what a change builds on
  const behind = await q1(`SELECT 1 FROM review_packets WHERE target_id = $1 AND status = 'waiting' AND NOT kept`, [current.id]), held = behind ? current.weights as Record<string, number> : await heldWeights(current.weights);
  if (b.plan) {
    const next = cleanPlan(b.plan, profile), weights = f.own ? held : (await strategyWeights(next, rules, f.strategyKey)) ?? held, changes = planChanges(profile, next);
    if (f.own) notes.push("Autopilot holds your own mix, so the plan changes nothing in it.");
    const weightless = changes.every((c) => c.label === "Money"); if (weightless && changes.length) notes.push("The amount is used for new portfolios and for What to buy. The running paper account keeps its own money.");
    return { parent: current, weights: weightless ? held : weights, profile: next, rules, what: "Changed your plan", changes, own: f.own, switching: false, notes };
  }
  if (b.endRule) {
    const gone = rules.find((r) => r.id === Number(b.endRule)); if (!gone) throw new Error("That rule has already ended.");
    const left = rules.filter((r) => r !== gone), base = f.own ? tidy(applyOwner(await originalWeights(current), m, wealth, await ownerWith(left)).weights) : (await strategyWeights(profile, left, f.strategyKey)) ?? held;
    return { parent: current, weights: base, profile, rules: left, what: `Ended the rule: ${ruleText(gone)}`, changes: [], own: f.own, endRule: gone, switching: false, notes };
  }
  const rule = await cleanRule(b.rule, rules), next = [...rules.filter((r) => r.subject !== rule.subject), { id: 0, createdAt: "", ...rule }], o = await ownerWith(next);
  if (rule.kind === "least" && !o!.priced(rule.subject)) throw new Error(`There is no current price for ${rule.subject}, so it cannot be bought.`);
  if (rule.kind === "least" && wealth?.avoid.includes(rule.subject)) notes.push(`You already own a lot of ${rule.subject} outside this portfolio. This rule adds to it.`);
  return { parent: current, weights: tidy(applyOwner(held, m, wealth, o).weights), profile, rules: next, what: ruleText(rule), changes: [], own: f.own, rule, switching: false, notes };
}
/** Weights as they stand today, after prices moved them. */
async function heldWeights(fallback: Record<string, number>) {
  const p = await paperState(), w = Object.fromEntries((p?.positions ?? []).filter((x) => (x.weight ?? 0) > 0).map((x) => [x.symbol, x.weight!])), total = Object.values(w).reduce((a, b) => a + b, 0);
  return total > 0.5 ? Object.fromEntries(Object.entries(w).map(([s, x]) => [s, x / total])) : fallback;
}
async function originalWeights(row: any): Promise<Record<string, number>> {
  let r = row; for (let i = 0; i < 20 && r.origin === "override" && r.parent_id; i++) r = (await q1<any>(`SELECT * FROM portfolio_targets WHERE id = $1`, [r.parent_id])) ?? { origin: "" , weights: r.weights };
  return r.weights;
}
const tidy = (w: Record<string, number>, min = 0.005) => { const total = Object.values(w).reduce((a, b) => a + b, 0), keep = Object.entries(w).filter(([, x]) => x >= min), kept = keep.reduce((a, [, x]) => a + x, 0); return kept > 0 ? Object.fromEntries(keep.map(([s, x]) => [s, (x * total) / kept])) : w; };

const moving = async (w: Work) => { const p = await paperState(), prof = w.profile; return p ? switchCost(p.positions, p.cash, w.weights, prof.taxRate) : { nav: 0, turnover: 0, costUsd: 0, taxUsd: 0 }; };
/** What a change would do, before anything happens. */
export async function preview(b: ChangeInput, cleanPlan: (raw: any, cur: Profile) => Profile) {
  const w = await work(b, cleanPlan), { nav: _n, ...cost } = await moving(w), now = await heldWeights({}), all = [...new Set([...Object.keys(now), ...Object.keys(w.weights)])];
  const moves = all.map((symbol) => ({ symbol, from: now[symbol] ?? 0, to: w.weights[symbol] ?? 0 })).filter((x) => Math.abs(x.to - x.from) >= 0.002).sort((a, b) => Math.abs(b.to - b.from) - Math.abs(a.to - a.from));
  return { what: w.what, ...cost, moves: moves.slice(0, 12), more: Math.max(0, moves.length - 12), changes: w.changes, notes: w.notes, own: w.own };
}

/** Make the change. The paper account trades at the latest closes, and the way back is kept. */
export async function apply(b: ChangeInput, cleanPlan: (raw: any, cur: Profile) => Profile): Promise<{ id: number; what: string }> {
  const w = await work(b, cleanPlan), before = await followed(), wealth = await wealthRule().catch(() => null), money = await moving(w);
  await remember(w.what, { ...(w.changes.length ? { profile: await getProfile() } : {}) });
  if (w.changes.length) await setSetting("profile", w.profile);
  if (w.rule) { const r = await saveRule(w.rule); await amendUndo({ added: [r.id], ended: r.replaced }); }
  if (w.endRule) { await endRules([w.endRule.id]); await amendUndo({ ended: [w.endRule.id] }); }
  // a new version keeps the settings it was made with, so tonight's run finds nothing to correct
  const p = w.profile, sel = { learnUntil: p.learnUntilYear ? `${p.learnUntilYear}-12-31` : null, mix: p.mix, maxStock: p.maxStock, ...(wealth?.avoid.length ? { avoid: wealth.avoid } : {}), rules: rulesKey(await activeRules()) };
  const row = await q1<{ id: number }>(
    `INSERT INTO portfolio_targets (risk_level, horizon_days, capital_usd, strategy_key, weights, base_weights, metrics, forecast, explain, run_id, origin, name, parent_id)
     SELECT $2, $3, CASE WHEN $4::float8 > 0 THEN $4::float8 ELSE capital_usd END, strategy_key, $5::jsonb, weights, metrics, forecast, (explain - 'analyst') || jsonb_build_object('selection', coalesce(explain->'selection', '{}'::jsonb) || $6::jsonb, 'override', $7::jsonb), run_id, 'override', coalesce(name, $8), id FROM portfolio_targets WHERE id = $1 RETURNING id`,
    [w.parent.id, p.riskLevel, p.horizonDays, money.nav, JSON.stringify(w.weights), JSON.stringify(sel), JSON.stringify({ what: w.what, own: w.own, at: new Date().toISOString(), costUsd: money.costUsd, taxUsd: money.taxUsd, turnover: money.turnover }), defaultName(w.parent)]);
  const id = row!.id;
  await rebalancePaper(id, w.weights, Number(w.parent.capital_usd));
  if (before && before.id !== id) { const gone = await retire(before, "Autopilot moved on"); await amendUndo({ archived: gone }); }
  await follow(id, w.switching ? new Date().toISOString() : before?.since ?? null); await clearPending(); await log(w.what, id);
  return { id, what: w.what };
}

/** Portfolios made by the system leave the list when Autopilot no longer holds them. What the owner added stays. */
export async function retire(f: Pick<Followed, "id" | "rootId">, reason: string): Promise<number[]> {
  const ids = (await q<{ id: number }>(`SELECT id FROM portfolio_targets WHERE id = ANY($1) AND origin IN ('daily', 'reviewed', 'override', 'candidate') AND NOT pinned AND status <> 'active' AND archived_at IS NULL AND deleted_at IS NULL`, [[f.id, f.rootId]])).map((r) => r.id);
  for (const id of ids) await setArchived(id, true, reason);
  return ids;
}
/** The list holds Autopilot and what the owner watches. Anything else the system made belongs in the archive. */
export async function tidyBook(): Promise<number[]> {
  const f = await followed(); if (!f) return [];
  const ids = (await q<{ id: number }>(`SELECT id FROM portfolio_targets WHERE origin IN ('daily', 'reviewed', 'override', 'candidate') AND NOT pinned AND status <> 'active' AND archived_at IS NULL AND deleted_at IS NULL AND id <> $1`, [f.dropped ? 0 : f.id])).map((r) => r.id);
  for (const id of ids) await setArchived(id, true, "An earlier version of Autopilot");
  return ids;
}

/** The owner's answer to a change that was waiting. */
export async function answer(accept: boolean): Promise<{ id: number | null } | null> {
  const p = await pending(); if (!p) return null;
  if (!accept) { await decline(p.kind === "switch" || p.kind === "start" ? p.key : p.kind); await clearPending(); await log(`You said no: ${p.name}`, p.targetId); return { id: null }; }
  const before = await followed(), row = await q1<any>(`SELECT * FROM portfolio_targets WHERE id = $1`, [p.targetId]);
  await remember(p.kind === "switch" ? `Switched to ${p.name}` : p.reason, { newKey: p.kind === "switch" ? p.key : null });
  await q(`UPDATE portfolio_targets SET draft = FALSE, deleted_at = NULL, archived_at = NULL, archive_reason = NULL, created_at = now(), origin = CASE WHEN origin = 'candidate' THEN 'daily' ELSE origin END WHERE id = $1`, [p.targetId]);
  await rebalancePaper(p.targetId, row.weights, Number(row.capital_usd));
  if (before) await amendUndo({ archived: await retire(before, "Autopilot moved on") });
  await follow(p.targetId, p.kind === "review" ? before?.since ?? null : new Date().toISOString()); await clearPending(); await log(`You said yes: ${p.name}`, p.targetId);
  return { id: p.targetId };
}
export const pendingFrom = (d: Decision, targetId: number, key: string): Pending => ({ targetId, kind: d.action as Pending["kind"], key, name: plainName(d.strategy), reason: d.reason, at: new Date().toISOString(), turnover: d.turnover, costUsd: d.costUsd, taxUsd: d.taxUsd });
