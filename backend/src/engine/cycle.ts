/**
 * The autonomous daily cycle:
 *   prices → signals → learn from due forecasts → (weekly) new candidate strategies
 *   → scenario sweep → proposal for the investor's profile → sentiment tilt → committee
 *   → review packet for a Claude session, Gemini when none arrives → paper portfolio follows the review → forecasts recorded for the next evaluation.
 * Nothing here places a real order; approving a proposal only marks it as the active target.
 */
import { inBackground } from "./courtesy.js";
import { q, q1, getSetting, setSetting, prune } from "../db.js";
import { addDays, fillGaps, lastExpectedSession, latestUsdPrices, loadMatrix, refreshPrices, refreshQueue, today } from "../data/prices.js";
import { sectorOf } from "../data/universe.js";
import { capStocks, enforceMix } from "./regions.js";
import { applyTilt, collectSignals, currentViews } from "./signals.js";
import { reviewProposal } from "./committee.js";
import { generateReport } from "./report.js";
import { capitalUsd, evalDays, paperState, evaluateDueForecasts, getProfile, markPaper, proposeStrategies, rebalancePaper, recordForecasts, reviewCandidates, sweepOptions, TILT_KEY, type ForecastInput, type Profile } from "./learning.js";
import { defaultName, hideDraft, recordDaily, setArchived } from "./portfolios.js";
import { openReview } from "./reviews.js";
import { decideSwitch, follow, followed, profileKey, switchCost } from "./switching.js";
import { watchHoldings } from "./watch.js";
import { tidyMembers } from "../data/members.js";
import { refreshQuotes } from "../data/quotes.js";
import { updateMembers } from "./upkeep.js";
import { pricesUpdatedAt, trackedSymbols, valuePortfolios } from "./valuation.js";
import { applyOwner, applyRules, owner, rulesKey } from "./rules.js";
import { amendUndo, askOwner, clearPending, declined, getControls, pendingFrom, remember, tidyBook } from "./autopilot.js";
import { plainName } from "./strategies.js";
import { wealthRule } from "../wealth/view.js";
import { currentWeights, learnedCagr, loadPool, runScenarios, type RiskLevelResult, type ScenarioResult } from "./scenarios.js";

/** The nightly run waits this long for prices and then works with what it has; the rest arrives through the day. */
const PRICE_BUDGET_MS = 25 * 60_000;

let running: Promise<any> | null = null;
/** The nightly run may be working on another machine, so the database is asked too. */
export const cycleRunning = async () => running != null || !!(await q1(`SELECT 1 FROM runs WHERE kind = 'cycle' AND status = 'running' AND started_at > now() - interval '3 hours' LIMIT 1`));

/** Positions too small to be worth an order (under 0.5%) go to the rest, pro rata. */
export function dropDust(w: Record<string, number>, min = 0.005): Record<string, number> {
  const total = Object.values(w).reduce((a, b) => a + b, 0), keep = Object.entries(w).filter(([, x]) => x >= min), kept = keep.reduce((a, [, x]) => a + x, 0);
  return kept > 0 ? Object.fromEntries(keep.map(([s, x]) => [s, (x * total) / kept])) : w;
}

export async function buildProposal(result: ScenarioResult, profile: Profile, opts: { committee?: boolean; origin?: "daily" | "optimizer" | "candidate"; name?: string; level?: RiskLevelResult } = {}) {
  const level = opts.level ?? result.levels.find((l) => l.riskLevel === profile.riskLevel) ?? result.levels[Math.min(result.levels.length - 1, Math.max(0, profile.riskLevel - 1))];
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
  // what the investor already owns through work or elsewhere is not bought a second time
  const rule = await wealthRule().catch((e) => { console.warn("[wealth] rule skipped:", e instanceof Error ? e.message : e); return null; });
  const mine = await owner(), settled = (w: Record<string, number>) => applyOwner(capStocks(enforceMix(dropDust(w), m.assets, mix, priced, maxStock), m.assets, priced, maxStock), m, rule, mine), settle = (w: Record<string, number>) => settled(w).weights;
  committee.weights = settle(committee.weights);
  // the daily pair: the strategy exactly as tested, and the same portfolio after the news review
  const daily = (opts.origin ?? "daily") !== "optimizer", own = settled(daily ? base : tilt.weights), saved = daily ? own.weights : committee.weights;
  const cap = await capitalUsd(profile);
  const explain = {
    strategy: { key: level.best.key, name: level.best.name, family: level.best.family, origin: level.best.origin, rationale: spec?.rationale ?? null, score: level.best.score, fitness: level.best.fitness, trust: level.best.metaWeight },
    runnersUp: level.runnersUp.map((r) => ({ key: r.key, name: r.name, score: r.score, testCagr: r.metrics.test?.cagr ?? null })),
    robustness: level.robustness, investor: level.investor,
    selection: { method: level.method, combinationsTested: result.combinationsTested, strategiesTested: result.strategiesTested, period: result.period, segments: result.segments, costBps: result.costBps, learnUntil: result.learnUntil ?? null, mix, maxStock: maxStock ?? null, ...(rule?.avoid.length ? { avoid: rule.avoid } : {}), ...(mine ? { rules: rulesKey(mine.rules) } : {}) },
    ...(own.moved.length ? { wealth: own.moved } : {}), ...(own.rules.length ? { rules: own.rules } : {}),
    forward: level.forward ?? null, matched: level.matched?.metrics ?? null, spy: result.benchmark?.unseen ?? null, unseenRank: level.unseenRank ?? null,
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

  // the review of a daily portfolio starts from these weights and happens later (reviews.ts)
  return { targetId, level, weights: committee.weights, committee, capitalUsd: cap.usd };
}

export interface CycleOptions { trigger?: string; refresh?: boolean; signals?: boolean; propose?: boolean | "auto"; committee?: boolean }

async function cycle(opts: CycleOptions) {
  const steps: Record<string, any> = {};
  const profile = await getProfile();
  const run = await q1<{ id: number }>(`INSERT INTO runs (kind, params) VALUES ('cycle', $1) RETURNING id`, [JSON.stringify({ trigger: opts.trigger ?? "manual", profile })]);
  try {
    if (opts.refresh !== false) { try { steps.members = await updateMembers(false, false); } catch (e) { steps.members = { error: String(e) }; } }
    if (opts.refresh !== false) {
      const queue = await refreshQueue(), res = await refreshPrices(queue, { budgetMs: PRICE_BUDGET_MS });
      const failed = res.filter((r) => !r.ok);
      steps.prices = { waiting: queue.length - res.length, firstError: failed[0]?.error?.slice(0, 200), symbols: res.length, updated: res.filter((r) => r.ok && !r.skipped).length, upToDate: res.filter((r) => r.skipped).length, failed: failed.slice(0, 60).map((f) => ({ symbol: f.symbol, error: f.error?.slice(0, 160) })), failedCount: failed.length };
    }
    if (opts.refresh !== false) { try { steps.tidy = await tidyMembers(); await setSetting("members_loading", false); steps.quotes = await refreshQuotes(); } catch (e) { steps.tidy = { error: String(e) }; } }
    if (opts.refresh !== false) { try { steps.gaps = await fillGaps(["SPY", "BND", ...(await trackedSymbols())]); } catch (e) { steps.gaps = { error: String(e) }; } }
    if (opts.signals !== false) { try { steps.signals = await collectSignals(); } catch (e) { steps.signals = { error: String(e) }; } }
    steps.learning = await evaluateDueForecasts();

    const lastProposed = await getSetting("last_strategy_proposal", "1970-01-01");
    if (opts.propose === true || (opts.propose !== false && addDays(lastProposed, 7) <= today())) {
      steps.newStrategies = await proposeStrategies();
      if (!steps.newStrategies.skipped) await setSetting("last_strategy_proposal", today());
    }

    const current = await followed();
    const result = await runScenarios({ ...sweepOptions(profile), incumbent: current?.strategyKey, trigger: opts.trigger ?? "cycle" });
    steps.scenarios = { runId: result.runId, combinations: result.combinationsTested, strategies: result.strategiesTested, period: result.period };
    if (result.runId) steps.pool = await reviewCandidates(result.runId);

    // keep what is followed, or move to the new pick
    const pick = result.levels.find((l) => l.riskLevel === profile.riskLevel) ?? result.levels[0], old = pick.incumbent ?? null, paper = await paperState(), px = current ? await latestUsdPrices(Object.keys(current.weights)) : {};
    const stopped = current ? Object.keys(current.weights).filter((s) => !px[s] || px[s].date < addDays(lastExpectedSession(), -14)) : [];
    const [mine, controls, no] = [await owner(), await getControls(), await declined()], cost = (w: Record<string, number>) => switchCost(paper?.positions ?? [], paper?.cash ?? 0, applyRules(dropDust(w), mine).weights, profile.taxRate);
    const rule = await wealthRule().catch(() => null), decision = decideSwitch({ current, paused: controls.pausedUntil, declined: no, settings: profileKey(profile, rule?.avoid, mine && rulesKey(mine.rules)), candidate: { key: pick.best.key, name: pick.best.name, cagr: learnedCagr(pick.best.metrics) },
      incumbent: old && { cagr: learnedCagr(old.level.best.metrics), sure: old.sure }, move: cost(pick.weights), refresh: old ? cost(old.level.weights) : undefined, horizonDays: profile.horizonDays, unpriced: stopped });
    // with Ask me first, a change waits for the owner and everything stays as it is until then
    const ask = controls.mode === "ask" && decision.action !== "keep" && !!current && !current.dropped, keep = decision.action === "keep" || ask;

    const proposal = await buildProposal(result, profile, { committee: keep && !ask ? false : opts.committee, origin: keep ? "candidate" : "daily", level: decision.action === "update" ? old!.level : undefined });
    steps.proposal = { targetId: proposal.targetId, riskLevel: proposal.level.riskLevel, strategy: proposal.level.best.name, committee: proposal.committee.status, consensusScore: proposal.committee.consensusScore };
    steps.decision = decision;
    if (keep) await hideDraft(proposal.targetId);
    if (ask) await askOwner(pendingFrom(decision, proposal.targetId, pick.best.key)); else await clearPending();
    if (!keep && current) await remember(decision.action === "switch" ? `Switched to ${plainName(decision.strategy)}` : decision.reason, { newKey: decision.action === "switch" ? pick.best.key : null });

    // one daily portfolio per day: an earlier run of the same day gives way, with its review, unless it was pinned or chosen.
    // A review can be written after midnight, so it goes by the day of its portfolio, not its own
    if (!keep) for (const d of await q<{ id: number }>(`SELECT id FROM portfolio_targets WHERE id <> $1 AND parent_id IS DISTINCT FROM $1 AND ((origin = 'daily' AND created_at::date = current_date) OR (origin = 'reviewed' AND parent_id IN (SELECT id FROM portfolio_targets WHERE origin = 'daily' AND created_at::date = current_date))) AND NOT pinned AND status <> 'active' AND archived_at IS NULL AND deleted_at IS NULL`, [proposal.targetId]))
      await setArchived(d.id, true, "Replaced by a later run on the same day");
    const now = keep ? current!.id : proposal.targetId;
    const archived: { id: number; name: string; reason: string }[] = [];
    await recordDaily(now, archived, null, { decision, previousId: current?.id ?? null, candidateId: keep && decision.candidate ? proposal.targetId : null });
    // a kept portfolio is reviewed as it stands today, after prices moved its weights
    const held = keep ? (await valuePortfolios([await q1<any>(`SELECT * FROM portfolio_targets WHERE id = $1`, [now])])).get(now)! : null;
    const start = held ? Object.fromEntries(held.holdings.filter((h) => h.value > 0).map((h) => [h.symbol, h.value / held.value])) : proposal.weights;
    if (!keep) { await follow(proposal.targetId); const gone = await tidyBook(); await amendUndo({ archived: gone }); }
    try {
      if (opts.committee === false) throw new Error("skipped");
      steps.review = await openReview(now, start, undefined, keep);   // the paper portfolio follows once the review is in
    } catch (e) {
      steps.review = { status: "unavailable", error: e instanceof Error ? e.message : String(e) };
      steps.paper = keep ? { nav: await markPaper() } : await rebalancePaper(proposal.targetId, proposal.weights, proposal.capitalUsd);
    }
    steps.book = { saved: keep ? null : proposal.targetId, archived };
    try { steps.alerts = await watchHoldings({ decision, waiting: ask, name: held ? current!.name : null, targetId: now }); } catch (e) { steps.alerts = { error: String(e) }; }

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
  running = inBackground(() => cycle(opts)).finally(() => { running = null; });
  return running;
}

/** Light intraday job: pull the latest closes and mark the paper portfolio. */
export async function intradayRefresh(budgetMs = 90 * 60_000) {
  if (await cycleRunning()) return { skipped: "cycle running" };
  const queue = await refreshQueue(), res = await refreshPrices(queue, { budgetMs });
  const bad = res.filter((r) => !r.ok);
  await fillGaps(["SPY", "BND", ...(await trackedSymbols())]).catch((e) => console.warn("[prices] gap filling failed:", e));
  await watchHoldings().catch((e) => console.warn("[alerts] failed:", e));
  return { queued: queue.length, updated: res.filter((r) => r.ok && !r.skipped).length, failed: bad.length, firstError: bad[0]?.error?.slice(0, 240), paperNav: await markPaper() };
}

/** A stored target, enriched with names and a concrete share list at the latest prices. */
export async function describeTarget(where = `ORDER BY id DESC LIMIT 1`, params: unknown[] = []) {
  const t = await q1<any>(`SELECT * FROM (SELECT * FROM portfolio_targets WHERE deleted_at IS NULL) t ${where}`, params);
  if (!t) return null;
  const symbols = Object.keys(t.weights), money = (await valuePortfolios([t])).get(t.id)!;
  const assets = Object.fromEntries((await q<any>(`SELECT symbol, name, market, kind, asset_class, currency FROM assets WHERE symbol = ANY($1)`, [symbols])).map((a) => [a.symbol, a]));
  const px = await latestUsdPrices(symbols), part = new Map(money.holdings.map((h) => [h.symbol, h]));
  const holdings = symbols.map((s) => {
    const w = t.weights[s], h = part.get(s)!;
    return { symbol: s, name: assets[s]?.name ?? s, market: assets[s]?.market, kind: assets[s]?.kind, assetClass: assets[s]?.asset_class, sector: assets[s] ? sectorOf(assets[s]) : "Unknown",
      weight: w, baseWeight: t.base_weights[s] ?? 0, usd: h.value, ret: h.ret, gain: h.gain, contribution: h.contribution, priceUsd: px[s]?.price ?? null, priceDate: px[s]?.date ?? null, shares: px[s] ? h.value / px[s].price : null };
  }).sort((a, b) => b.weight - a.weight);
  const reviews = await q(`SELECT provider, model, score, verdict, concerns, adjustments, reasoning, created_at FROM llm_reviews WHERE target_id = $1 ORDER BY id`, [t.id]);
  return { id: t.id, status: t.status, riskLevel: t.risk_level, horizonDays: t.horizon_days, capitalUsd: t.capital_usd, money: { ...money, updatedAt: await pricesUpdatedAt() }, strategyKey: t.strategy_key,
    createdAt: t.created_at, activatedAt: t.activated_at, runId: t.run_id, metrics: t.metrics, forecast: t.forecast, explain: t.explain, holdings, reviews,
    weights: t.weights as Record<string, number>, name: (t.name ?? defaultName(t)) as string, origin: t.origin as string, pinned: t.pinned as boolean, note: t.note as string | null, parentId: t.parent_id as number | null,
    archivedAt: t.archived_at as string | null, archiveReason: t.archive_reason as string | null, overview: t.overview };
}
