/**
 * The autonomous daily cycle:
 *   prices → signals → learn from due forecasts → (weekly) new candidate strategies
 *   → scenario sweep → proposal for the investor's profile → sentiment tilt → committee
 *   → paper portfolio follows the proposal → forecasts recorded for the next evaluation.
 * Nothing here places a real order; approving a proposal only marks it as the active target.
 */
import { q, q1, getSetting, setSetting, prune } from "../db.js";
import { addDays, lastExpectedSession, latestUsdPrices, loadMatrix, refreshPrices, refreshQueue, today } from "../data/prices.js";
import { sectorOf } from "../data/universe.js";
import { dailyReview, type AnalystView } from "./analyst.js";
import { capStocks, enforceMix } from "./regions.js";
import { applyTilt, collectSignals, currentViews } from "./signals.js";
import { reviewProposal } from "./committee.js";
import { generateReport } from "./report.js";
import { capitalUsd, evalDays, evaluateDueForecasts, getProfile, markPaper, proposeStrategies, rebalancePaper, recordForecasts, reviewCandidates, sweepOptions, TILT_KEY, type ForecastInput, type Profile } from "./learning.js";
import { archiveWeak, defaultName, recordDaily, setArchived } from "./portfolios.js";
import { currentWeights, loadPool, runScenarios, type ScenarioResult } from "./scenarios.js";

/** The nightly run waits this long for prices and then works with what it has; the rest arrives through the day. */
const PRICE_BUDGET_MS = 25 * 60_000;

let running: Promise<any> | null = null;
export const cycleRunning = () => running != null;

/** Positions too small to be worth an order (under 0.5%) go to the rest, pro rata. */
export function dropDust(w: Record<string, number>, min = 0.005): Record<string, number> {
  const total = Object.values(w).reduce((a, b) => a + b, 0), keep = Object.entries(w).filter(([, x]) => x >= min), kept = keep.reduce((a, [, x]) => a + x, 0);
  return kept > 0 ? Object.fromEntries(keep.map(([s, x]) => [s, (x * total) / kept])) : w;
}

export async function buildProposal(result: ScenarioResult, profile: Profile, opts: { committee?: boolean; origin?: "daily" | "optimizer"; name?: string } = {}) {
  const level = result.levels.find((l) => l.riskLevel === profile.riskLevel) ?? result.levels[Math.min(result.levels.length - 1, Math.max(0, profile.riskLevel - 1))];
  const m = await loadMatrix({ start: addDays(today(), -900) });
  const pool = await loadPool();
  const spec = pool.find((s) => s.key === level.best.key);
  const base = level.weights;

  const views = await currentViews();
  const viewMap = Object.fromEntries(views.map((v) => [v.symbol, v.view]));
  const strength = await getSetting("tilt_strength", 0.5);
  const tilt = applyTilt(base, viewMap, m.assets, strength);

  const held = views.filter((v) => v.symbol in base);
  const committee = opts.committee === false
    ? { reviews: [], weights: tilt.weights, applied: {}, consensusScore: null, status: "skipped" as const }
    : await reviewProposal({
        riskLevel: level.riskLevel, horizonDays: profile.horizonDays, strategyName: level.best.name, strategyFamily: level.best.family, rationale: spec?.rationale,
        weights: tilt.weights, assets: m.assets,
        metrics: { train: level.best.metrics.train, validation: level.best.metrics.validation, test: level.best.metrics.test },
        forecast: level.forecast, runnersUp: level.runnersUp.map((r) => ({ name: r.name, score: r.score })),
        views: held.slice(0, 15).map((v) => ({ symbol: v.symbol, view: v.view, items: v.items, headline: v.top[0]?.title })),
        combinationsTested: result.combinationsTested, robustness: level.robustness,
      });

  const T = m.dates.length - 1, priced = (s: string) => m.prices[s]?.[T] != null, mix = result.mix ?? null, maxStock = result.maxStock;
  const settle = (w: Record<string, number>) => capStocks(enforceMix(dropDust(w), m.assets, mix, priced, maxStock), m.assets, priced, maxStock);
  committee.weights = settle(committee.weights);
  // the daily pair: the strategy exactly as tested, and the same portfolio after the news review
  const daily = (opts.origin ?? "daily") === "daily", saved = daily ? settle(base) : committee.weights;
  const cap = await capitalUsd(profile);
  const explain = {
    strategy: { key: level.best.key, name: level.best.name, family: level.best.family, origin: level.best.origin, rationale: spec?.rationale ?? null, score: level.best.score, fitness: level.best.fitness, trust: level.best.metaWeight },
    runnersUp: level.runnersUp.map((r) => ({ key: r.key, name: r.name, score: r.score, testCagr: r.metrics.test?.cagr ?? null })),
    robustness: level.robustness, investor: level.investor,
    selection: { method: level.method, combinationsTested: result.combinationsTested, strategiesTested: result.strategiesTested, period: result.period, segments: result.segments, costBps: result.costBps, learnUntil: result.learnUntil ?? null, mix, maxStock: maxStock ?? null },
    forward: level.forward ?? null, matched: level.matched?.metrics ?? null, unseenRank: level.unseenRank ?? null,
    tilt: { strength, shifts: tilt.shifts, views: held.slice(0, 12).map((v) => ({ symbol: v.symbol, view: v.view, items: v.items, bySource: v.bySource, headline: v.top[0]?.title ?? null, url: v.top[0]?.url ?? null })) },
    committee: { status: committee.status, consensusScore: committee.consensusScore, applied: committee.applied, members: committee.reviews.map((r) => ({ provider: r.provider, model: r.model, verdict: r.verdict, score: r.score, error: r.error ?? null })) },
    capital: cap, warnings: [...(m.dates.length && m.dates[m.dates.length - 1] < addDays(lastExpectedSession(), -5) ? [`Prices end on ${m.dates[m.dates.length - 1]}: no provider has delivered newer ones.`] : []), ...result.warnings],
  };
  const row = await q1<{ id: number }>(
    `INSERT INTO portfolio_targets (risk_level, horizon_days, capital_usd, strategy_key, weights, base_weights, metrics, forecast, explain, run_id, origin, name)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
    [level.riskLevel, profile.horizonDays, cap.usd, level.best.key, JSON.stringify(saved), JSON.stringify(base),
     JSON.stringify(level.best.metrics), JSON.stringify(level.forecast ?? {}), JSON.stringify(explain), result.runId, opts.origin ?? "daily", opts.name ?? null]);
  const targetId = row!.id;
  for (const r of committee.reviews)
    await q(`INSERT INTO llm_reviews (target_id, model, provider, score, verdict, concerns, adjustments, reasoning) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [targetId, r.model || "n/a", r.provider, r.score, r.error ? `error: ${r.error}` : r.verdict, JSON.stringify(r.concerns), JSON.stringify(r.adjustments), r.reasoning]);

  // forecasts the learning loop will grade later: the pick, its runners-up, and the pick after tilt + committee
  const h = evalDays(profile.horizonDays);
  const scale = (cagr: number) => Math.pow(1 + cagr, h / 365) - 1;
  const full = await loadMatrix();
  const forecasts: ForecastInput[] = [{ strategyKey: level.best.key, weights: base, predicted: scale(level.best.metrics.full.cagr) }];
  for (const r of level.runnersUp) {
    const s = pool.find((p) => p.key === r.key);
    if (s) forecasts.push({ strategyKey: r.key, weights: currentWeights(full, s, pool, level.riskLevel, mix, maxStock), predicted: scale(r.metrics.full.cagr) });
  }
  forecasts.push({ strategyKey: level.best.key + TILT_KEY, weights: committee.weights, predicted: scale(level.best.metrics.full.cagr) });
  const madeOn = full.dates[full.dates.length - 1] ?? today();
  await recordForecasts(targetId, profile.horizonDays, forecasts, madeOn);

  let reviewed: { targetId: number | null; weights: Record<string, number>; view: AnalystView } | null = null;
  if (daily && opts.committee !== false) {
    // securities with the best news that the strategy does not hold may be added
    const candidates = views.filter((v) => v.view > 0.15 && !(v.symbol in committee.weights) && m.assets[v.symbol]?.active && priced(v.symbol)).sort((a, b) => b.view - a.view).slice(0, 10).map((v) => v.symbol);
    const r = await dailyReview({ weights: committee.weights, m, riskLevel: level.riskLevel, horizonDays: profile.horizonDays, strategyName: level.best.name, mix, maxStock, candidates });
    reviewed = { targetId: r.view.status === "unavailable" ? null : await saveReviewed(targetId, r.weights, r.view), weights: r.weights, view: r.view };
  }
  return { targetId, level, weights: reviewed?.weights ?? committee.weights, committee, capitalUsd: cap.usd, reviewed };
}

export const reviewerName = (p?: string) => (p === "claude" ? "Claude" : p === "gemini" ? "Gemini" : "AI");

/** Store the reviewed version beside the portfolio it started from. */
async function saveReviewed(parentId: number, weights: Record<string, number>, view: AnalystView): Promise<number> {
  const row = await q1<{ id: number }>(
    `INSERT INTO portfolio_targets (risk_level, horizon_days, capital_usd, strategy_key, weights, base_weights, metrics, forecast, explain, run_id, origin, name, parent_id)
     SELECT risk_level, horizon_days, capital_usd, strategy_key, $2::jsonb, weights, metrics, forecast, explain || $3::jsonb, run_id, 'reviewed', $4, id FROM portfolio_targets WHERE id = $1 RETURNING id`,
    [parentId, JSON.stringify(weights), JSON.stringify({ analyst: view }), `${reviewerName(view.provider)} ${today()}`]);
  return row!.id;
}

/** Ask for a review of any saved portfolio now, instead of waiting for the nightly run. */
export async function reviewPortfolio(id: number) {
  const row = await q1<any>(`SELECT * FROM portfolio_targets WHERE id = $1 AND deleted_at IS NULL`, [id]);
  if (!row) return null;
  const m = await loadMatrix({ start: addDays(today(), -500), includeInactive: true }), T = m.dates.length - 1, sel = row.explain?.selection ?? {};
  const views = await currentViews();
  const candidates = views.filter((v) => v.view > 0.15 && !(v.symbol in row.weights) && m.assets[v.symbol]?.active && m.prices[v.symbol]?.[T] != null).sort((a, b) => b.view - a.view).slice(0, 10).map((v) => v.symbol);
  const r = await dailyReview({ weights: row.weights, m, riskLevel: row.risk_level, horizonDays: row.horizon_days, strategyName: row.explain?.strategy?.name ?? "own mix", mix: sel.mix ?? null, maxStock: sel.maxStock ?? undefined, candidates });
  if (r.view.status === "unavailable") throw new Error(`The review could not run: ${r.view.error}`);
  return { targetId: r.view.status === "changed" ? await saveReviewed(id, r.weights, r.view) : null, view: r.view };
}

export interface CycleOptions { trigger?: string; refresh?: boolean; signals?: boolean; propose?: boolean | "auto"; committee?: boolean }

async function cycle(opts: CycleOptions) {
  const steps: Record<string, any> = {};
  const profile = await getProfile();
  const run = await q1<{ id: number }>(`INSERT INTO runs (kind, params) VALUES ('cycle', $1) RETURNING id`, [JSON.stringify({ trigger: opts.trigger ?? "manual", profile })]);
  try {
    if (opts.refresh !== false) {
      const queue = await refreshQueue(), res = await refreshPrices(queue, { budgetMs: PRICE_BUDGET_MS });
      const failed = res.filter((r) => !r.ok);
      steps.prices = { waiting: queue.length - res.length, firstError: failed[0]?.error?.slice(0, 200), symbols: res.length, updated: res.filter((r) => r.ok && !r.skipped).length, upToDate: res.filter((r) => r.skipped).length, failed: failed.slice(0, 60).map((f) => ({ symbol: f.symbol, error: f.error?.slice(0, 160) })), failedCount: failed.length };
    }
    if (opts.signals !== false) { try { steps.signals = await collectSignals(); } catch (e) { steps.signals = { error: String(e) }; } }
    steps.learning = await evaluateDueForecasts();

    const lastProposed = await getSetting("last_strategy_proposal", "1970-01-01");
    if (opts.propose === true || (opts.propose !== false && addDays(lastProposed, 7) <= today())) {
      steps.newStrategies = await proposeStrategies();
      if (!steps.newStrategies.skipped) await setSetting("last_strategy_proposal", today());
    }

    const result = await runScenarios({ ...sweepOptions(profile), trigger: opts.trigger ?? "cycle" });
    steps.scenarios = { runId: result.runId, combinations: result.combinationsTested, strategies: result.strategiesTested, period: result.period };
    if (result.runId) steps.pool = await reviewCandidates(result.runId);

    const proposal = await buildProposal(result, profile, { committee: opts.committee, origin: "daily" });
    steps.proposal = { targetId: proposal.targetId, riskLevel: proposal.level.riskLevel, strategy: proposal.level.best.name, committee: proposal.committee.status, consensusScore: proposal.committee.consensusScore };
    if (proposal.reviewed) steps.review = { targetId: proposal.reviewed.targetId, ...proposal.reviewed.view, changes: proposal.reviewed.view.changes.map((c) => ({ symbol: c.symbol, from: c.from, to: c.to, reason: c.reason })) };
    steps.paper = await rebalancePaper(proposal.targetId, proposal.weights, proposal.capitalUsd);

    // one daily portfolio per day: an earlier run of the same day gives way unless it was pinned or chosen
    for (const d of await q<{ id: number }>(`SELECT id FROM portfolio_targets WHERE origin IN ('daily', 'reviewed') AND id <> $1 AND parent_id IS DISTINCT FROM $1 AND created_at::date = current_date AND NOT pinned AND status <> 'active' AND archived_at IS NULL AND deleted_at IS NULL`, [proposal.targetId]))
      await setArchived(d.id, true, "Replaced by a later run on the same day");
    const archived = await archiveWeak([proposal.targetId, proposal.reviewed?.targetId ?? 0]);
    await recordDaily(proposal.targetId, archived, proposal.reviewed ? { targetId: proposal.reviewed.targetId, by: reviewerName(proposal.reviewed.view.provider), status: proposal.reviewed.view.status, summary: proposal.reviewed.view.summary ?? null, changes: proposal.reviewed.view.changes.map((c) => ({ symbol: c.symbol, from: c.from, to: c.to })) } : null);
    steps.book = { saved: proposal.targetId, archived };

    try { const rep = await generateReport("daily"); steps.report = { id: rep.id }; } catch (e) { steps.report = { error: String(e) }; }
    await prune().catch((e) => console.warn("[db] prune failed:", e));
    await q(`UPDATE runs SET status = 'done', summary = $2, finished_at = now() WHERE id = $1`, [run!.id, JSON.stringify(steps)]);
    return { ok: true, runId: run!.id, steps };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    await q(`UPDATE runs SET status = 'failed', summary = $2, finished_at = now() WHERE id = $1`, [run!.id, JSON.stringify({ ...steps, error })]);
    return { ok: false, runId: run!.id, steps, error };
  }
}

export function runCycle(opts: CycleOptions = {}) {
  if (running) return running;
  running = cycle(opts).finally(() => { running = null; });
  return running;
}

/** Light intraday job: pull the latest closes and mark the paper portfolio. */
export async function intradayRefresh() {
  if (running) return { skipped: "cycle running" };
  const queue = await refreshQueue(), res = await refreshPrices(queue, { budgetMs: 90 * 60_000 });
  const bad = res.filter((r) => !r.ok);
  return { queued: queue.length, updated: res.filter((r) => r.ok && !r.skipped).length, failed: bad.length, firstError: bad[0]?.error?.slice(0, 240), paperNav: await markPaper() };
}

/** A stored target, enriched with names and a concrete share list at the latest prices. */
export async function describeTarget(where = `ORDER BY id DESC LIMIT 1`, params: unknown[] = []) {
  const t = await q1<any>(`SELECT * FROM (SELECT * FROM portfolio_targets WHERE deleted_at IS NULL) t ${where}`, params);
  if (!t) return null;
  const symbols = Object.keys(t.weights);
  const assets = Object.fromEntries((await q<any>(`SELECT symbol, name, market, kind, asset_class, currency FROM assets WHERE symbol = ANY($1)`, [symbols])).map((a) => [a.symbol, a]));
  const px = await latestUsdPrices(symbols);
  const holdings = symbols.map((s) => {
    const w = t.weights[s], usd = w * t.capital_usd;
    return { symbol: s, name: assets[s]?.name ?? s, market: assets[s]?.market, kind: assets[s]?.kind, assetClass: assets[s]?.asset_class, sector: assets[s] ? sectorOf(assets[s]) : "Unknown",
      weight: w, baseWeight: t.base_weights[s] ?? 0, usd, priceUsd: px[s]?.price ?? null, priceDate: px[s]?.date ?? null, shares: px[s] ? usd / px[s].price : null };
  }).sort((a, b) => b.weight - a.weight);
  const reviews = await q(`SELECT provider, model, score, verdict, concerns, adjustments, reasoning, created_at FROM llm_reviews WHERE target_id = $1 ORDER BY id`, [t.id]);
  return { id: t.id, status: t.status, riskLevel: t.risk_level, horizonDays: t.horizon_days, capitalUsd: t.capital_usd, strategyKey: t.strategy_key,
    createdAt: t.created_at, activatedAt: t.activated_at, runId: t.run_id, metrics: t.metrics, forecast: t.forecast, explain: t.explain, holdings, reviews,
    weights: t.weights as Record<string, number>, name: (t.name ?? defaultName(t)) as string, origin: t.origin as string, pinned: t.pinned as boolean, note: t.note as string | null, parentId: t.parent_id as number | null,
    archivedAt: t.archived_at as string | null, archiveReason: t.archive_reason as string | null, overview: t.overview };
}
