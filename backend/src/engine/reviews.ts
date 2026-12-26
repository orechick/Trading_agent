/**
 * Who reviews the daily portfolio, and when.
 *
 * The nightly run saves the strategy portfolio and opens a review packet: the facts, the prompt and the
 * starting weights. A Claude session (running on the owner's Claude subscription, not on an API key) fetches
 * the packet over the bridge and delivers its review. If nothing arrived by the deadline, Gemini reviews
 * instead. A Claude review that arrives after that still counts and replaces Gemini's, until the next daily
 * portfolio exists. Whatever is delivered passes the same checks and limits as any other review.
 */
import { q, q1 } from "../db.js";
import { addDays, loadMatrix, today } from "../data/prices.js";
import { buildReviewPrompt, dailyReview, finishReview, gatherEvidence, KEPT_LIMITS, REVIEW_LIMITS, REVIEW_SYSTEM, type AnalystView, type Evidence, type ReviewInput } from "./analyst.js";
import { getProfile, markPaper, paperState, rebalancePaper } from "./learning.js";
import { follow, followed, switchCost } from "./switching.js";
import { applyRules, owner } from "./rules.js";
import { askOwner, declined, getControls, remember, tidyBook } from "./autopilot.js";
import { hideDraft, setArchived } from "./portfolios.js";
import { currentViews } from "./signals.js";
import { valuePortfolios } from "./valuation.js";
import { wealthRule } from "../wealth/view.js";

/** How long a new daily portfolio waits for Claude before Gemini steps in. */
export const CLAUDE_WAIT_MIN = 90;
export const reviewerName = (p?: string) => (p === "claude" ? "Claude" : p === "gemini" ? "Gemini" : "AI");
export class BridgeError extends Error { constructor(public status: number, message: string) { super(message); } }

interface Packet { target_id: number; weights: Record<string, number>; candidates: string[]; evidence: Evidence[]; status: "waiting" | "done" | "expired"; provider: string | null; reviewed_id: number | null; fallback_at: string; created_at: string; kept: boolean; settled_at: string | null }

/** Store the reviewed version beside the portfolio it started from, dated like that portfolio. */
export async function saveReviewed(parentId: number, weights: Record<string, number>, view: AnalystView, capital: number | null = null): Promise<number> {
  const row = await q1<{ id: number }>(
    `INSERT INTO portfolio_targets (risk_level, horizon_days, capital_usd, strategy_key, weights, base_weights, metrics, forecast, explain, run_id, origin, name, parent_id)
     SELECT risk_level, horizon_days, coalesce($6::numeric, capital_usd), strategy_key, $2::jsonb, weights, metrics, forecast, explain || $3::jsonb, run_id, 'reviewed',
            $4 || ' ' || CASE WHEN origin = 'daily' AND $6::numeric IS NULL THEN to_char(created_at, 'YYYY-MM-DD') ELSE $5 END, id FROM portfolio_targets WHERE id = $1 AND deleted_at IS NULL RETURNING id`,
    [parentId, JSON.stringify(weights), JSON.stringify({ analyst: view }), reviewerName(view.provider), today(), capital]);
  if (!row) throw new BridgeError(410, "That portfolio was deleted.");
  return row.id;
}

async function inputFor(id: number, weights?: Record<string, number>, candidates?: string[], kept = false): Promise<ReviewInput | null> {
  const row = await q1<any>(`SELECT * FROM portfolio_targets WHERE id = $1 AND deleted_at IS NULL`, [id]);
  if (!row) return null;
  const m = await loadMatrix({ start: addDays(today(), -500), includeInactive: true }), T = m.dates.length - 1, sel = row.explain?.selection ?? {}, w = weights ?? row.weights;
  const rule = await wealthRule().catch(() => null), avoid = new Set(rule?.avoid), mine = await owner(), barred = (s: string) => avoid.has(s) || !((applyRules({ [s]: 1 }, mine).weights[s] ?? 0) > 0);
  // securities with the best news that the portfolio does not hold may be added
  const extra = candidates ?? (await currentViews()).filter((v) => v.view > 0.15 && !(v.symbol in w) && !barred(v.symbol) && m.assets[v.symbol]?.active && m.prices[v.symbol]?.[T] != null).sort((a, b) => b.view - a.view).slice(0, 10).map((v) => v.symbol);
  return { weights: w, m, riskLevel: row.risk_level, horizonDays: row.horizon_days, strategyName: row.explain?.strategy?.name ?? "own mix", mix: sel.mix ?? null, maxStock: sel.maxStock ?? undefined, candidates: extra, own: rule, limits: kept ? KEPT_LIMITS : REVIEW_LIMITS };
}

/** Ask for a review of any saved portfolio now, instead of waiting for the nightly one. */
export async function reviewPortfolio(id: number) {
  const b = await inputFor(id);
  if (!b) return null;
  const r = await dailyReview(b);
  if (r.view.status === "unavailable") throw new Error(`The review could not run: ${r.view.error}`);
  const made = r.view.status === "changed" ? await saveReviewed(id, r.weights, r.view) : null;
  if (made) await q(`UPDATE portfolio_targets SET pinned = TRUE WHERE id = $1`, [made]);   // the owner asked for it, so it stays in Watching
  return { targetId: made, view: r.view };
}

/**
 * Prepare tonight's review. `weights` is the portfolio the reviewer starts from. When the followed portfolio is kept,
 * the same portfolio gets a new packet every night, unless it was reviewed within the last half day.
 */
export async function openReview(targetId: number, weights: Record<string, number>, waitMin = CLAUDE_WAIT_MIN, kept = false) {
  const before = kept ? await q1<Packet>(`SELECT * FROM review_packets WHERE $1 IN (target_id, reviewed_id) AND settled_at > now() - interval '12 hours' ORDER BY created_at DESC LIMIT 1`, [targetId]) : null;
  if (before) return { status: "done", by: before.provider, facts: 0 };
  const b = await inputFor(targetId, weights, undefined, kept);
  if (!b) throw new Error(`portfolio ${targetId} not found`);
  const evidence = await gatherEvidence([...new Set([...Object.keys(b.weights), ...(b.candidates ?? [])])], b.m);
  await q(`UPDATE review_packets SET status = 'expired' WHERE status = 'waiting' AND target_id <> $1`, [targetId]);
  const row = await q1<{ fallback_at: string }>(
    `INSERT INTO review_packets AS p (target_id, weights, candidates, evidence, fallback_at, kept) VALUES ($1, $2, $3, $4, now() + ($5 || ' minutes')::interval, $6)
     ON CONFLICT (target_id) DO UPDATE SET (weights, candidates, evidence, fallback_at, kept, status, provider, reviewed_id, settled_at, created_at)
       = (EXCLUDED.weights, EXCLUDED.candidates, EXCLUDED.evidence, EXCLUDED.fallback_at, TRUE, 'waiting', NULL, NULL, NULL, now()) WHERE EXCLUDED.kept
     RETURNING fallback_at`,
    [targetId, JSON.stringify(weights), JSON.stringify(b.candidates), JSON.stringify(evidence), String(waitMin), kept])
    ?? await q1<{ fallback_at: string }>(`SELECT fallback_at FROM review_packets WHERE target_id = $1`, [targetId]);
  await noteInFeed(targetId, { status: "waiting", until: row!.fallback_at });
  return { status: "waiting", until: row!.fallback_at, facts: evidence.length };
}

const noteInFeed = (targetId: number, review: object) =>
  q(`UPDATE learning_log SET detail = detail || jsonb_build_object('review', $2::jsonb) WHERE id = (SELECT max(id) FROM learning_log WHERE kind = 'daily_portfolio' AND (detail->>'targetId')::int = $1)`, [targetId, JSON.stringify(review)]);
const latestPacket = () => q1<Packet>(`SELECT * FROM review_packets p WHERE NOT EXISTS (SELECT 1 FROM portfolio_targets t WHERE t.origin = 'daily' AND t.id > p.target_id AND t.created_at > p.created_at) ORDER BY created_at DESC, target_id DESC LIMIT 1`);

/** What a Claude session needs to write the review. */
export async function reviewPacket() {
  let p = await latestPacket();
  if (!p) {   // a recent daily portfolio whose packet could not be prepared at night
    const d = await q1<any>(`SELECT id, weights FROM portfolio_targets WHERE origin = 'daily' AND deleted_at IS NULL AND created_at > now() - interval '36 hours' AND id = (SELECT max(id) FROM portfolio_targets WHERE origin = 'daily') AND NOT EXISTS (SELECT 1 FROM runs WHERE kind = 'cycle' AND status = 'running')`);
    if (d) { await openReview(d.id, d.weights); p = await latestPacket(); }
  }
  if (!p) return { needed: false, status: "none" };
  const head = { targetId: p.target_id, preparedAt: p.created_at, fallbackAt: p.fallback_at, reviewedBy: p.provider, reviewedId: p.reviewed_id };
  if (p.provider === "claude") return { needed: false, status: "delivered", ...head };
  const b = await inputFor(p.target_id, p.weights, p.candidates, p.kept);
  if (!b) return { needed: false, status: "deleted", ...head };
  return { needed: true, status: p.status, ...head, limits: b.limits, system: REVIEW_SYSTEM, prompt: buildReviewPrompt(b, p.evidence) };
}

// One result is written at a time, so a delivery and the fallback cannot both win.
let queue: Promise<unknown> = Promise.resolve();
function settle(targetId: number, weights: Record<string, number>, view: AnalystView) {
  const job = queue.then(async () => {
    const p = await q1<Packet>(`SELECT * FROM review_packets WHERE target_id = $1`, [targetId]);
    if (!p) throw new BridgeError(404, "No review was asked for that portfolio.");
    if (p.provider === "claude" || (p.status === "done" && view.provider !== "claude")) return { status: "exists" as const, reviewedId: p.reviewed_id };
    if (view.status === "changed") weights = applyRules(weights, await owner()).weights;   // a review cannot break the owner's rules
    // the owner may have moved Autopilot since the packet was made; then the review is only kept to read
    const cur = await followed(), held = !!cur && !cur.dropped && [targetId, p.reviewed_id].includes(cur.id);
    if (p.kept) return settleKept(p, weights, view, held);
    const id = view.status === "unavailable" ? null : await saveReviewed(targetId, weights, view);
    // the version a review replaces leaves the list, the strategy's own weights stay one click away as its parent
    if (id) for (const x of [p.reviewed_id, held ? targetId : null]) if (x && (await q1(`SELECT 1 FROM portfolio_targets WHERE id = $1 AND NOT pinned AND status <> 'active' AND archived_at IS NULL AND deleted_at IS NULL`, [x]))) await setArchived(x, true, `Replaced by ${reviewerName(view.provider)}'s review`);
    await q(`UPDATE review_packets SET status = 'done', provider = $2, reviewed_id = $3, settled_at = now() WHERE target_id = $1`, [targetId, id ? view.provider : null, id]);
    await noteInFeed(targetId, { targetId: id, by: reviewerName(view.provider), status: view.status, summary: view.summary ?? view.error ?? null, changes: view.changes.map((c) => ({ symbol: c.symbol, from: c.from, to: c.to })) });
    const cap = await q1<{ capital_usd: string }>(`SELECT capital_usd FROM portfolio_targets WHERE id = $1`, [targetId]);
    if (held) { await rebalancePaper(id ?? targetId, weights, Number(cap!.capital_usd)); await follow(id ?? targetId, cur!.since); }
    await tidyBook();
    return { status: "saved" as const, reviewedId: id };
  });
  queue = job.catch(() => {});
  return job;
}

/** The followed portfolio was kept. Only a review that changes something makes a new version; otherwise nothing is traded. */
async function settleKept(p: Packet, weights: Record<string, number>, view: AnalystView, held: boolean) {
  const by = reviewerName(view.provider), old = p.reviewed_id, controls = await getControls(), cur = await followed();
  // paused, the owner's own mix, or a recent no: the review is noted and nothing moves
  const still = !held || controls.pausedUntil != null || !!cur?.own || (await declined()) === "review", ask = !still && controls.mode === "ask" && view.status === "changed";
  let id: number | null = null;
  if (view.status === "changed" && !still) {
    const row = await q1<any>(`SELECT * FROM portfolio_targets WHERE id = $1`, [p.target_id]), now = (await valuePortfolios([row])).get(p.target_id)!;
    id = await saveReviewed(p.target_id, weights, view, now.value);
  }
  if (id && ask) {
    const paper = await paperState(), cost = switchCost(paper?.positions ?? [], paper?.cash ?? 0, weights, (await getProfile()).taxRate);
    await hideDraft(id); await askOwner({ targetId: id, kind: "review", key: "review", name: `${by}'s review`, reason: view.summary ?? "The news review suggests a change", at: new Date().toISOString(), turnover: cost.turnover, costUsd: cost.costUsd, taxUsd: cost.taxUsd });
    await q(`UPDATE review_packets SET status = 'done', provider = $2, settled_at = now() WHERE target_id = $1`, [p.target_id, view.provider]);
    await noteInFeed(p.target_id, { targetId: null, by, status: "asked", summary: view.summary ?? null, changes: view.changes.map((c) => ({ symbol: c.symbol, from: c.from, to: c.to })) }); await markPaper();
    return { status: "saved" as const, reviewedId: null };
  }
  const free = async (x: number) => !!(await q1(`SELECT 1 FROM portfolio_targets WHERE id = $1 AND NOT pinned AND status <> 'active' AND archived_at IS NULL AND deleted_at IS NULL`, [x]));
  for (const x of [old, id ? p.target_id : null]) if (x && (await free(x))) await setArchived(x, true, `Replaced by ${by}'s review`);
  if (old && !id && view.status !== "unavailable") await q(`UPDATE portfolio_targets SET archived_at = NULL, archive_reason = NULL WHERE id = $1`, [p.target_id]);   // a later review took the change back
  await q(`UPDATE review_packets SET status = 'done', provider = $2, reviewed_id = $3, settled_at = now() WHERE target_id = $1`, [p.target_id, view.status === "unavailable" ? null : view.provider, id]);
  await noteInFeed(p.target_id, { targetId: id, by, status: view.status === "changed" && still ? "noted" : view.status, summary: view.summary ?? view.error ?? null, changes: view.changes.map((c) => ({ symbol: c.symbol, from: c.from, to: c.to })) });
  if (held && !still && (id || old)) { await remember(id ? `${by}'s news review` : `${by} took a change back`); await rebalancePaper(id ?? p.target_id, id ? weights : p.weights, 0); await follow(id ?? p.target_id, cur!.since); } else await markPaper();
  return { status: "saved" as const, reviewedId: id };
}

/** A review delivered by a Claude session. The text is outside input: only checked changes inside the limits are used. */
export async function deliverReview(body: any) {
  const review = body?.review, targetId = Number(body?.targetId);
  if (!Number.isInteger(targetId)) throw new BridgeError(400, "targetId is missing.");
  if (!review || typeof review.summary !== "string" || !review.summary.trim() || !Array.isArray(review.changes)) throw new BridgeError(400, "review needs a summary and a list of changes (which may be empty).");
  const p = await q1<Packet>(`SELECT * FROM review_packets WHERE target_id = $1`, [targetId]);
  if (!p) throw new BridgeError(404, "No review was asked for that portfolio.");
  if (p.provider === "claude") return { status: "exists", reviewedId: p.reviewed_id };
  if ((await latestPacket())?.target_id !== targetId) throw new BridgeError(409, "A newer daily portfolio exists. Fetch the packet again.");
  const b = await inputFor(targetId, p.weights, p.candidates, p.kept);
  if (!b) throw new BridgeError(410, "That portfolio was deleted.");
  const r = finishReview(review, b, p.evidence, { provider: "claude", model: "Claude session" });
  const kept = new Set(r.view.changes.map((c) => c.symbol)), asked = review.changes.map((c: any) => String(c?.symbol)).slice(0, 30);
  return { ...(await settle(targetId, r.weights, r.view)), view: r.view.status, changes: r.view.changes.map((c) => ({ symbol: c.symbol, from: c.from, to: c.to })), notUsed: asked.filter((s: string) => !kept.has(s)) };
}

let falling = false;
/** Gemini reviews a daily portfolio that Claude has not reviewed in time. */
export async function runFallback() {
  if (falling) return null;
  falling = true;
  try {
    const p = await latestPacket();
    if (!p || p.status !== "waiting" || new Date(p.fallback_at).getTime() > Date.now()) return null;
    const b = await inputFor(p.target_id, p.weights, p.candidates, p.kept);
    if (!b) { await q(`UPDATE review_packets SET status = 'expired' WHERE target_id = $1`, [p.target_id]); return null; }
    const r = await dailyReview(b, p.evidence);
    return { targetId: p.target_id, view: r.view.status, error: r.view.error, ...(await settle(p.target_id, r.weights, r.view)) };
  } finally { falling = false; }
}

export async function reviewSource() {
  const p = await latestPacket();
  return { bridge: !!process.env.BRIDGE_TOKEN, primary: "claude-session", fallback: "gemini", waitMinutes: CLAUDE_WAIT_MIN, latest: p ? { targetId: p.target_id, status: p.status, by: p.provider, fallbackAt: p.fallback_at } : null };
}
