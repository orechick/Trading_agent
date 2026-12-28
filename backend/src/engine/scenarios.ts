/**
 * Scenario sweep: every strategy in the pool × every risk level, backtested over the chosen
 * period, split chronologically into past (train) / present (validation) / future (test).
 * Selection only ever sees train + validation; the test segment is the honest estimate.
 */
import { breathe } from "./courtesy.js";
import { q, q1 } from "../db.js";
import { loadMatrix, type PriceMatrix } from "../data/prices.js";
import { computeMetrics, DEFAULT_FITNESS, fitness, horizonDistribution, type FitnessWeights, type HorizonStats, type Metrics } from "./metrics.js";
import { buildDefaultPool, MAX_STOCK, specKey, type StrategySpec } from "./strategies.js";
import { assessRobustness, returnsBetween, type Robustness } from "./robustness.js";
import {
  buildSchedule, buildScheduleAsync, downsample, historyNeeded, indexOnOrAfter, scheduleWeights, simulate, sliceMetrics, splitAt, splitSegments,
  type Curve, type Schedule, type Segment,
} from "./backtest.js";

import { forwardWindows, type ForwardRow } from "./forward.js";
import { fixedCurve } from "./portfolios.js";
import { mixKey, type RegionMix } from "./regions.js";
import { chanceBetter } from "./switching.js";
import { certainty, CORE_KEY, coreSpec, extraShare, sameRisk, sliceStats, trial, type FairRow, type Trial } from "./core.js";

export interface PoolEntry extends StrategySpec { status: string; meta_weight: number }

/** Make sure the systematic pool exists in the DB, then return everything that is not retired. */
export async function loadPool(): Promise<PoolEntry[]> {
  const defaults = [...buildDefaultPool(), coreSpec()];
  await q(
    `INSERT INTO strategies (key, name, family, params, origin, status)
     SELECT key, name, family, params, origin, 'active' FROM jsonb_to_recordset($1::jsonb)
       AS t(key text, name text, family text, params jsonb, origin text)
     ON CONFLICT (key) DO NOTHING`,
    [JSON.stringify(defaults)],
  );
  return q<PoolEntry>(`SELECT key, name, family, params, origin, status, meta_weight, rationale FROM strategies WHERE status <> 'retired' ORDER BY id`);
}

export interface Candidate {
  key: string; name: string; family: string; origin: string; status: string; metaWeight: number;
  riskLevel: number; score: number;
  fitness: { train: number; validation: number; test: number | null };
  metrics: { train: Metrics; validation: Metrics; test: Metrics | null; full: Metrics };
}
/** The same backtest as the investor would experience it: after capital-gains tax, and in shekels. */
export interface InvestorView {
  taxRate: number;
  afterTaxCagr: number | null;
  /** Annual return lost to tax on realised gains. */
  taxDrag: number | null;
  /** Tax still owed on gains not yet realised at the end, as a share of the final value. */
  deferredTax: number | null;
  ils: { cagr: number; vol: number; maxDrawdown: number; fxChange: number } | null;
}
/** One line of the ranking. `parts` add up to `score`; `learn` is the period the score is made from, `after` played no part. */
export interface RankRow {
  place: number; key: string; name: string; family: string; score: number;
  parts: { early: number; late: number; uneven: number; trust: number };
  marks: { early: number; late: number };
  learn: { cagr: number; maxDrawdown: number }; after: { cagr: number; sharpe: number; maxDrawdown: number } | null;
}
export interface RiskLevelResult {
  riskLevel: number;
  best: Candidate;
  /** How the pick was made: the single top-scoring strategy, or an equal blend of the top three. */
  method: "single" | "ensemble" | "core";
  /** The extra part on top of the index core: which strategy, how much, and how sure its lead over the same risk is. */
  core?: { share: number; extra: { key: string; name: string } | null; early: number | null; late: number | null; alone: number | null; amongAll: number | null; tried: number; passed: number } | null;
  /** The pick, its parts and the plain alternatives side by side, on the learning years and on the years after. */
  fair?: FairRow[];
  robustness: Robustness | null;
  investor: InvestorView | null;
  forecast: HorizonStats | null;
  weights: Record<string, number>;
  runnersUp: Candidate[];
  equity: { date: string; value: number }[];
  /** Average results from every start day after the learning cut-off, against SPY/BND with the same share of stocks. */
  forward?: ForwardRow[];
  unseen?: { start: string; end: string; equity: { date: string; value: number }[] };
  matched?: { metrics: Metrics | null; equity: { date: string; value: number }[] } | null;
  /** The best strategies in score order, with what the score is made of and, for information only, how each did afterwards. */
  ranking?: RankRow[];
  /** Where the pick landed among all strategies on the unseen days, by Sharpe ratio: 1 is best. */
  unseenRank?: { rank: number; of: number } | null;
  /** The strategy followed until now, measured the same way, and the chance that the new pick beats it. */
  incumbent?: { level: RiskLevelResult; sure: number } | null;
}
export interface ScenarioResult {
  runId: number | null;
  period: { requestedStart: string; start: string; end: string; sessions: number };
  segments: Segment[];
  horizonDays: number;
  learnUntil?: string | null;
  mix?: RegionMix | null;
  maxStock?: number;
  costBps: number;
  strategiesTested: number;
  combinationsTested: number;
  universe: { symbols: number; missing: string[] };
  levels: RiskLevelResult[];
  benchmark: { symbol: string; metrics: Metrics | null; equity: { date: string; value: number }[]; unseen?: Metrics | null } | null;
  warnings: string[];
}

export interface ScenarioOptions {
  start?: string; end?: string; horizonDays?: number; riskLevels?: number[]; costBps?: number;
  fitnessWeights?: FitnessWeights; persist?: boolean; trigger?: string; taxRate?: number;
  matrix?: PriceMatrix; pool?: PoolEntry[];
  /** Test only these strategies (the investor picked a method); the rest of the pool stays available to blends. */
  only?: (s: PoolEntry) => boolean;
  /** Last day the choice may learn from; the rest of the history is only used to check it. */
  learnUntil?: string | null;
  mix?: RegionMix | null;
  maxStock?: number;
  /** Key of the strategy followed until now, to compare the new pick with. */
  incumbent?: string | null;
  onProgress?: (done: number, total: number, name: string) => void;
}

export const SCORE = { early: 0.4, late: 0.6, uneven: 0.25, trust: 0.15 };
/** Return a year over the years the choice may learn from. Decisions use this one, never the return of the whole period. */
export function learnedCagr(m: { train?: Metrics | null; validation?: Metrics | null; full?: Metrics | null }): number {
  const { train: t, validation: v } = m;
  return t && v ? Math.pow((1 + t.totalReturn) * (1 + v.totalReturn), 1 / Math.max(t.years + v.years, 1e-9)) - 1 : t?.cagr ?? v?.cagr ?? 0;
}

/** What the selection score is made of: the later years count more than the early ones, a gap between them costs, learned trust nudges. */
export function scoreParts(fTrain: number, fVal: number, metaWeight: number): RankRow["parts"] {
  return { early: SCORE.early * fTrain, late: SCORE.late * fVal, uneven: -SCORE.uneven * Math.abs(fTrain - fVal), trust: SCORE.trust * Math.log(Math.max(metaWeight, 0.05)) };
}
export function selectionScore(fTrain: number, fVal: number, metaWeight: number): number {
  const p = scoreParts(fTrain, fVal, metaWeight);
  return p.early + p.late + p.uneven + p.trust;
}
/** The ranking as shown: in score order and nothing else. */
export function rankRows(list: Candidate[], n = 10): RankRow[] {
  return [...list].sort((a, b) => b.score - a.score).slice(0, n).map((c, i) => {
    const { train: t, validation: v, test } = c.metrics;
    return { place: i + 1, key: c.key, name: c.name, family: c.family, score: c.score, parts: scoreParts(c.fitness.train, c.fitness.validation, c.metaWeight), marks: { early: c.fitness.train, late: c.fitness.validation },
      learn: { cagr: learnedCagr({ train: t, validation: v }), maxDrawdown: Math.min(t.maxDrawdown, v.maxDrawdown) },
      after: test ? { cagr: test.cagr, sharpe: test.sharpe, maxDrawdown: test.maxDrawdown } : null };
  });
}

const tick = breathe;
const MIN_SESSIONS = 500;

/** Daily curves of finished backtests. Moving the cut-off only re-reads them, so it does not need a new sweep. */
let curveCache: { id: string; curves: Map<string, (Curve | null)[]> } | null = null;
const ALL_LEVELS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

/** SPY and BND in the proportions of the strategy's own average share of stocks, for when there are too few days to measure risk. */
function matchedCurve(m: PriceMatrix, curve: Curve) {
  const from = m.dates.indexOf(curve.dates[0]);
  return from >= 0 && m.prices.SPY && m.prices.BND ? fixedCurve(m, { SPY: curve.avgRisky, BND: 1 - curve.avgRisky }, from) : null;
}
function matchedView(m: PriceMatrix, curve: Curve, start: string, end: string) {
  const near = sameRisk(m, curve, start, end), c = near?.line ?? matchedCurve(m, curve);
  if (!c) return { line: null, view: null };
  const i = c.dates.findIndex((d) => d >= start), e = c.equity.slice(i).map((x) => x / c.equity[i]);
  return { line: c, view: { metrics: sliceMetrics({ ...curve, dates: c.dates, equity: c.equity }, start, end), equity: downsample(c.dates.slice(i), e) } };
}

/** Weights the strategy would hold if rebalanced on the latest available session. */
export function currentWeights(m: PriceMatrix, spec: StrategySpec, pool: StrategySpec[], riskLevel: number, mix: RegionMix | null = null, maxStock = MAX_STOCK): Record<string, number> {
  const sched = { ...buildSchedule(m, spec, m.dates.length - 1, pool, "monthly", mix), maxStock };
  const last = sched.rebalances[sched.rebalances.length - 1];
  return last ? scheduleWeights(sched, last, riskLevel) : {};
}

function benchmarkCurve(m: PriceMatrix, symbol: string, from: number): Curve | null {
  const col = m.prices[symbol];
  if (!col || col[from] == null) return null;
  const dates: string[] = [], equity: number[] = [];
  for (let i = from; i < m.dates.length; i++) if (col[i] != null) { dates.push(m.dates[i]); equity.push((col[i] as number) / (col[from] as number)); }
  return { dates, equity, turnover: 0, avgStock: 0, avgRisky: 1, lastWeights: { [symbol]: 1 } };
}

/** Re-run one schedule with tax, and restate the pre-tax curve in shekels. */
export function investorView(m: PriceMatrix, sched: Schedule, riskLevel: number, costBps: number, curve: Curve, taxRate: number): InvestorView {
  const pre = computeMetrics(curve.dates, curve.equity);
  const taxed = taxRate > 0 ? simulate(m, sched, riskLevel, costBps, { taxRate }) : null;
  const at = taxed ? computeMetrics(taxed.dates, taxed.equity) : null;
  let ils: InvestorView["ils"] = null;
  const off = m.dates.indexOf(curve.dates[0]);
  if (m.fx && off >= 0 && m.fx[off] != null && m.fx[off + curve.dates.length - 1] != null) {
    const f0 = m.fx[off] as number;
    const e = curve.equity.map((v, i) => (v * ((m.fx![off + i] ?? f0) as number)) / f0);
    const mm = computeMetrics(curve.dates, e);
    ils = { cagr: mm.cagr, vol: mm.vol, maxDrawdown: mm.maxDrawdown, fxChange: (m.fx[off + curve.dates.length - 1] as number) / f0 - 1 };
  }
  return {
    taxRate, afterTaxCagr: at?.cagr ?? null, taxDrag: at ? pre.cagr - at.cagr : null,
    deferredTax: taxed ? (taxed.deferredTax ?? 0) / taxed.equity[taxed.equity.length - 1] : null, ils,
  };
}

export async function runScenarios(opts: ScenarioOptions = {}): Promise<ScenarioResult> {
  const horizonDays = opts.horizonDays ?? 365;
  const costBps = opts.costBps ?? 10;
  const riskLevels = opts.riskLevels ?? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const fw = opts.fitnessWeights ?? DEFAULT_FITNESS;
  const m = opts.matrix ?? (await loadMatrix({ end: opts.end }));
  const taxRate = opts.taxRate ?? 0.25, mix = opts.mix ?? null, maxStock = opts.maxStock ?? MAX_STOCK, learnUntil = opts.learnUntil ?? null;
  // with a cut-off in the past, nothing learned later may take part: no trust earned since, no rules a model proposed knowing the outcome
  const stored = opts.pool ?? (await loadPool()), allPool = learnUntil ? stored.filter((s) => s.origin !== "llm" || opts.only?.(s)).map((s) => ({ ...s, meta_weight: 1 })) : stored;
  const pool = allPool.filter((s) => s.origin !== "ensemble");   // ensembles are rebuilt from each run's ranking
  const warnings: string[] = [];
  if (m.missing.length) warnings.push(`No price history for: ${m.missing.join(", ")}`);
  if (!m.dates.length) throw new Error("No price data in the database yet. Run a price refresh first.");

  const byKey = new Map(pool.map((s) => [s.key, s as StrategySpec]));
  const tested = opts.only ? allPool.filter(opts.only) : pool;
  if (!tested.length) throw new Error("No strategy in the pool matches this choice.");
  for (const s of tested) byKey.set(s.key, s);
  const maxLookback = Math.max(...[...pool, ...tested].map((s) => historyNeeded(s, byKey)));
  const requestedStart = opts.start ?? m.dates[0];
  const evalStart = Math.max(indexOnOrAfter(m.dates, requestedStart), maxLookback);
  const sessions = m.dates.length - evalStart;
  if (sessions < MIN_SESSIONS)
    throw new Error(`Not enough history for this period: ${Math.max(sessions, 0)} trading days after the ${maxLookback}-day warm-up, need at least ${MIN_SESSIONS}. Choose an earlier start date.`);
  if (m.dates[evalStart] > requestedStart && opts.start)
    warnings.push(`Evaluation starts ${m.dates[evalStart]} (strategies need ${maxLookback} sessions of history before the first decision).`);

  const evalDates = m.dates.slice(evalStart);
  const segments = learnUntil ? splitAt(evalDates, learnUntil) : splitSegments(evalDates);
  if (learnUntil) {
    const seen = evalDates.filter((d) => d <= learnUntil).length;
    if (seen < 400) throw new Error(`Only ${seen} trading days to learn from before ${learnUntil}. Choose a later year.`);
    if (evalDates.length - seen < 40) throw new Error(`Too little time after ${learnUntil} to check the choice. Choose an earlier year.`);
  }
  const [train, validation, test] = segments;
  const full: Segment = { name: "full", start: evalDates[0], end: evalDates[evalDates.length - 1] };

  const run = opts.persist === false ? null : await q1<{ id: number }>(
    `INSERT INTO runs (kind, params) VALUES ('scenarios', $1) RETURNING id`,
    [JSON.stringify({ start: full.start, end: full.end, horizonDays, costBps, riskLevels, learnUntil, mix, maxStock, members: !!m.members, method: 2, trigger: opts.trigger ?? "manual" })],
  );

  const perLevel = new Map<number, { cand: Candidate; curve: Curve }[]>(riskLevels.map((l) => [l, []]));
  const rows: any[] = [];
  let combos = 0;
  const cacheId = opts.matrix || opts.pool ? null : [m.dates[m.dates.length - 1], m.dates.length, Object.keys(m.prices).length, Object.values(m.members ?? {}).flat().length, evalDates[0], costBps, mixKey(mix), maxStock].join("|");
  if (cacheId && curveCache?.id !== cacheId) curveCache = { id: cacheId, curves: new Map() };
  const cache = cacheId ? curveCache!.curves : null;
  const candidate = (spec: StrategySpec, level: number, curve: Curve): Candidate | null => {
    const mt = sliceMetrics(curve, train.start, train.end), mv = sliceMetrics(curve, validation.start, validation.end), mtest = sliceMetrics(curve, test.start, test.end), mf = sliceMetrics(curve, full.start, full.end);
    if (!mt || !mv || !mf) return null;
    const ft = fitness(mt, level, fw), fv = fitness(mv, level, fw);
    return { key: spec.key, name: spec.name, family: spec.family, origin: spec.origin, status: "active", metaWeight: 1, riskLevel: level, score: selectionScore(ft, fv, 1), fitness: { train: ft, validation: fv, test: mtest ? fitness(mtest, level, fw) : null }, metrics: { train: mt, validation: mv, test: mtest, full: mf } };
  };
  for (const [i, spec] of tested.entries()) {
    opts.onProgress?.(i, tested.length, spec.name);
    let curves = cache?.get(spec.key);
    if (!curves) {
      const sched = { ...(await buildScheduleAsync(m, spec, evalStart, allPool, "monthly", mix)), maxStock };
      curves = [];
      for (const l of cache ? ALL_LEVELS : riskLevels) { await tick(); curves[l] = simulate(m, sched, l, costBps); }
      cache?.set(spec.key, curves);
    }
    for (const level of riskLevels) {
      const curve = curves[level];
      if (!curve) continue;
      const mt = sliceMetrics(curve, train.start, train.end), mv = sliceMetrics(curve, validation.start, validation.end);
      const mtest = sliceMetrics(curve, test.start, test.end), mf = sliceMetrics(curve, full.start, full.end);
      if (!mt || !mv || !mf) continue;
      combos++;
      const ft = fitness(mt, level, fw), fv = fitness(mv, level, fw);
      const cand: Candidate = {
        key: spec.key, name: spec.name, family: spec.family, origin: spec.origin, status: spec.status, metaWeight: spec.meta_weight,
        riskLevel: level, score: selectionScore(ft, fv, spec.meta_weight),
        fitness: { train: ft, validation: fv, test: mtest ? fitness(mtest, level, fw) : null },
        metrics: { train: mt, validation: mv, test: mtest, full: mf },
      };
      perLevel.get(level)!.push({ cand, curve });
      for (const [seg, met, fit] of [["train", mt, ft], ["validation", mv, fv], ["test", mtest, cand.fitness.test], ["full", mf, fitness(mf, level, fw)]] as const)
        if (met) rows.push({ strategy_key: spec.key, risk_level: level, period_start: met.start, period_end: met.end, segment: seg, metrics: met, fitness: fit });
    }
    await tick();
  }

  opts.onProgress?.(tested.length, tested.length, "the best ones together");
  const selStart = train.start, selEnd = validation.end;
  // what every strategy has to beat: the core funds at its own risk
  const coreSched = opts.only || !byKey.has(CORE_KEY) ? null : { ...(await buildScheduleAsync(m, byKey.get(CORE_KEY)!, evalStart, allPool, "monthly", mix)), maxStock };
  const coreShares = coreSched && simulate(m, coreSched, 10, costBps), coreBonds = coreSched && m.prices.BND?.[evalStart] != null ? fixedCurve(m, { BND: 1 }, evalStart) : null;
  const ensembles: StrategySpec[] = [];
  const levels: RiskLevelResult[] = [];
  for (const level of riskLevels) {
    const list = perLevel.get(level)!.sort((a, b) => b.cand.score - a.cand.score);
    if (!list.length) continue;
    const base = coreShares && coreBonds ? list.find((x) => x.cand.key === CORE_KEY) : undefined, trials = new Map<string, Trial>();
    const tryOut = (x: { cand: Candidate; curve: Curve }) => { const t = trial(x.curve, coreShares!, coreBonds!, [train.start, train.end, validation.end]); if (t) trials.set(x.cand.key, t); return !!t && t.early > 0 && t.late > 0; };
    const field = base ? list.filter((x) => x !== base && tryOut(x)) : list, passed = field.length;
    let top = field[0] ?? base!;
    let method: RiskLevelResult["method"] = "single";

    // how much of the winner is luck (selection window only)
    const rets = list.map((x) => returnsBetween(x.curve.dates, x.curve.equity, selStart, selEnd));
    const len = rets[0].length;
    const usable = rets.map((r, i) => (r.length === len ? i : -1)).filter((i) => i >= 0);
    const selCagr = (c: Curve) => sliceMetrics(c, selStart, selEnd)?.cagr ?? 0;
    await tick();
    let robustness = assessRobustness(usable.map((i) => rets[i]), 0, selCagr(top.curve));

    // model averaging: an equal blend of the three best single strategies is less exposed to picking a lucky winner
    const parts = field.filter((x) => x.cand.family !== "blend" && x.cand.family !== "core").slice(0, 3);
    if (parts.length === 3 && !opts.only) {
      const params = { components: parts.map((x) => ({ key: x.cand.key, weight: 0.333 })) };
      const spec: StrategySpec = { key: specKey("blend", params), name: `Ensemble: ${parts.map((x) => x.cand.name.split(" · ")[0]).join(" + ")}`, family: "blend", params, origin: "ensemble",
        rationale: `Equal blend of the three best-scoring strategies at risk level ${level}, used when it scores higher than any single one.` };
      const sched = { ...(await buildScheduleAsync(m, spec, evalStart, pool, "monthly", mix)), maxStock };
      const curve = simulate(m, sched, level, costBps);
      const mt = curve && sliceMetrics(curve, train.start, train.end), mv = curve && sliceMetrics(curve, validation.start, validation.end);
      const mf = curve && sliceMetrics(curve, full.start, full.end);
      if (curve && mt && mv && mf) {
        const mtest = sliceMetrics(curve, test.start, test.end);
        const ft = fitness(mt, level, fw), fv = fitness(mv, level, fw);
        const cand: Candidate = { key: spec.key, name: spec.name, family: "blend", origin: "ensemble", status: "active", metaWeight: 1, riskLevel: level,
          score: selectionScore(ft, fv, 1), fitness: { train: ft, validation: fv, test: mtest ? fitness(mtest, level, fw) : null }, metrics: { train: mt, validation: mv, test: mtest, full: mf } };
        combos++;
        byKey.set(spec.key, spec);
        ensembles.push(spec);
        for (const [seg, met, fit] of [["train", mt, ft], ["validation", mv, fv], ["test", mtest, cand.fitness.test], ["full", mf, fitness(mf, level, fw)]] as const)
          if (met) rows.push({ strategy_key: spec.key, risk_level: level, period_start: met.start, period_end: met.end, segment: seg, metrics: met, fitness: fit });
        // the blend is ranked like any other strategy: it wins only with the higher score
        if (cand.score >= top.cand.score && (!base || tryOut({ cand, curve }))) {
          const er = returnsBetween(curve.dates, curve.equity, selStart, selEnd);
          await tick();
          if (er.length === len) robustness = assessRobustness([er, ...usable.map((i) => rets[i])], 0, selCagr(curve)) ?? robustness;
          top = { cand, curve }; method = "ensemble"; list.push(top);
        } else list.push({ cand, curve });
        list.sort((a, b) => b.cand.score - a.cand.score);
      }
    }
    // the index core comes first; the best strategy that beat it at the same risk may add to it
    let core: RiskLevelResult["core"] = null, extra: typeof top | null = null;
    if (base) {
      const t = trials.get(top.cand.key), sure = t && top !== base ? certainty(t.excess, [...trials.values()].map((x) => x.excess)) : null, share = t && sure ? extraShare(t, sure) : 0;
      core = { share, extra: share ? { key: top.cand.key, name: top.cand.name } : null, early: sure ? t!.early : null, late: sure ? t!.late : null, alone: sure?.alone ?? null, amongAll: sure?.amongAll ?? null, tried: trials.size, passed };
      const spec = share ? coreSpec(byKey.get(top.cand.key)!, share) : null, curve = spec && simulate(m, { ...(await buildScheduleAsync(m, spec, evalStart, [...allPool, ...ensembles], "monthly", mix)), maxStock }, level, costBps), cand = spec && curve && candidate(spec, level, curve);
      if (spec && curve && cand) {
        combos++; byKey.set(spec.key, spec); ensembles.push(spec); extra = top; top = { cand: { ...cand, origin: "ensemble" }, curve };
        for (const [seg, met, fit] of [["train", cand.metrics.train, cand.fitness.train], ["validation", cand.metrics.validation, cand.fitness.validation], ["test", cand.metrics.test, cand.fitness.test], ["full", cand.metrics.full, fitness(cand.metrics.full, level, fw)]] as const) if (met) rows.push({ strategy_key: spec.key, risk_level: level, period_start: met.start, period_end: met.end, segment: seg, metrics: met, fitness: fit });
      } else { top = base; core = { ...core, share: 0, extra: null }; }
      method = "core"; robustness = null; await tick();
    }
    const fullPool: StrategySpec[] = [...allPool, ...ensembles];
    await tick();
    const unseen = list.map((x) => ({ key: x.cand.key, s: x.cand.metrics.test?.sharpe })).filter((x): x is { key: string; s: number } => x.s != null).sort((a, b) => b.s - a.s);
    const describe = async (top: { cand: Candidate; curve: Curve }, method: RiskLevelResult["method"], robustness: Robustness | null): Promise<RiskLevelResult> => {
    const topSpec = byKey.get(top.cand.key)!, topSched = { ...(await buildScheduleAsync(m, topSpec, evalStart, fullPool, "monthly", mix)), maxStock };
    const matched = matchedView(m, top.curve, test.start, test.end), place = unseen.findIndex((x) => x.key === top.cand.key);
    return {
      riskLevel: level,
      best: top.cand,
      method, robustness,
      investor: investorView(m, topSched, level, costBps, top.curve, taxRate),
      forecast: horizonDistribution(top.curve.dates, top.curve.equity, horizonDays),
      weights: currentWeights(m, topSpec, fullPool, level, mix, maxStock),
      runnersUp: list.filter((x) => x.cand.key !== top.cand.key).slice(0, 5).map((x) => x.cand),
      ranking: rankRows(list.map((x) => x.cand)),
      equity: downsample(top.curve.dates, top.curve.equity),
      unseen: { start: test.start, end: test.end, equity: ((i) => downsample(top.curve.dates.slice(i), top.curve.equity.slice(i)))(top.curve.dates.indexOf(test.start)) },
      forward: forwardWindows(top.curve, matched.line, validation.end), matched: matched.view,
      unseenRank: unseen.length > 2 && place >= 0 ? { rank: place + 1, of: unseen.length } : null,
    }; };
    const picked = await describe(top, method, robustness);
    if (base) {
      const spy = benchmarkCurve(m, "SPY", evalStart), row = (name: string, what: FairRow["what"], l: { dates: string[]; equity: number[] } | null | undefined): FairRow => ({ name, what, learn: l ? sliceStats(l, train.start, validation.end) : null, test: l ? sliceStats(l, test.start, test.end) : null });
      picked.core = core;
      picked.fair = [row(top.cand.name, "pick", top.curve), ...(extra ? [row("Index core", "core", base.curve), row(extra.cand.name, "extra", extra.curve)] : []), row("SPY", "spy", spy),
        { name: "SPY and bonds, same risk", what: "same", learn: ((l) => (l ? sliceStats(l.line, train.start, validation.end) : null))(sameRisk(m, top.curve, train.start, validation.end)), test: ((l) => (l ? sliceStats(l.line, test.start, test.end) : null))(sameRisk(m, top.curve, test.start, test.end)) }];
    }
    if (opts.incumbent) {
      let old = list.find((x) => x.cand.key === opts.incumbent) ?? null;
      const spec = old ? null : allPool.find((s) => s.key === opts.incumbent);
      if (spec) {   // a blend from an earlier night
        byKey.set(spec.key, spec);
        const curve = simulate(m, { ...(await buildScheduleAsync(m, spec, evalStart, fullPool, "monthly", mix)), maxStock }, level, costBps), cand = curve && candidate(spec, level, curve);
        if (curve && cand) old = { cand, curve };
      }
      const daily = (c: Curve) => returnsBetween(c.dates, c.equity, selStart, selEnd);
      picked.incumbent = !old ? null : old.cand.key === top.cand.key ? { level: { ...picked }, sure: 0.5 } : { level: await describe(old, old.cand.family === "blend" ? "ensemble" : "single", null), sure: chanceBetter(daily(top.curve), daily(old.curve)) };
    }
    levels.push(picked);
  }
  if (!levels.length) throw new Error("No strategy produced a valid backtest for this period.");

  const bench = benchmarkCurve(m, "SPY", evalStart);
  const result: ScenarioResult = {
    runId: run?.id ?? null,
    period: { requestedStart, start: full.start, end: full.end, sessions },
    segments, horizonDays, learnUntil, mix, maxStock, costBps,
    strategiesTested: tested.length, combinationsTested: combos,
    universe: { symbols: Object.keys(m.prices).length, missing: m.missing },
    levels,
    benchmark: bench ? { symbol: "SPY", metrics: sliceMetrics(bench, full.start, full.end), equity: downsample(bench.dates, bench.equity), unseen: sliceMetrics(bench, test.start, test.end) } : null,
    warnings,
  };

  if (run) {
    if (ensembles.length)
      await q(
        `INSERT INTO strategies (key, name, family, params, origin, status, rationale)
         SELECT key, name, family, params, 'ensemble', 'active', rationale FROM jsonb_to_recordset($1::jsonb)
           AS t(key text, name text, family text, params jsonb, rationale text)
         ON CONFLICT (key) DO NOTHING`,
        [JSON.stringify(ensembles)]);
    for (let i = 0; i < rows.length; i += 500)
      await q(
        `INSERT INTO backtests (run_id, strategy_key, risk_level, period_start, period_end, segment, metrics, fitness)
         SELECT $1, strategy_key, risk_level, period_start, period_end, segment, metrics, fitness
         FROM jsonb_to_recordset($2::jsonb) AS t(strategy_key text, risk_level int, period_start date, period_end date, segment text, metrics jsonb, fitness numeric)`,
        [run.id, JSON.stringify(rows.slice(i, i + 500))],
      );
    await q(`UPDATE runs SET status = 'done', summary = $2, finished_at = now() WHERE id = $1`, [run.id, JSON.stringify(result)]);
  }
  return result;
}

export async function latestScenarios(): Promise<(ScenarioResult & { finishedAt: string }) | null> {
  const r = await q1<{ summary: ScenarioResult; finished_at: string }>(
    `SELECT summary, finished_at FROM runs WHERE kind = 'scenarios' AND status = 'done' ORDER BY id DESC LIMIT 1`);
  return r ? { ...r.summary, finishedAt: r.finished_at } : null;
}

/** A finished search under the same limits from the last 20 hours, so going back to earlier settings takes seconds and not minutes. */
export async function sameScenarios(x: { horizonDays: number; learnUntil?: string | null; mix?: RegionMix | null; maxStock?: number | null }): Promise<ScenarioResult | null> {
  const rows = await q<{ id: number; params: any }>(`SELECT id, params FROM runs WHERE kind = 'scenarios' AND status = 'done' AND finished_at > now() - interval '20 hours' ORDER BY id DESC`);
  const members = !!(await q1(`SELECT 1 FROM index_members LIMIT 1`));
  const hit = rows.find(({ params: p }) => p.method === 2 && !!p.members === members && p.horizonDays === x.horizonDays && (p.learnUntil ?? null) === (x.learnUntil ?? null) && mixKey(p.mix ?? null) === mixKey(x.mix ?? null) && p.maxStock === x.maxStock);
  const s = hit && (await q1<{ summary: ScenarioResult }>(`SELECT summary FROM runs WHERE id = $1`, [hit.id]))?.summary;
  return s?.levels[0]?.ranking ? s : null;   // searches from before scores were kept are run again
}

/** What happened after a cut-off date: results per holding period, the test metrics and the plain alternative. */
function unseenView(m: PriceMatrix, curve: Curve, learnUntil: string) {
  const end = curve.dates[curve.dates.length - 1], start = curve.dates.find((d) => d > learnUntil);
  if (!start) throw new Error(`There are no prices after ${learnUntil}. Choose an earlier year.`);
  const matched = matchedView(m, curve, start, end), i = curve.dates.indexOf(start);
  return { learnUntil, forward: forwardWindows(curve, matched.line, learnUntil), matched: matched.view, unseen: { start, end, metrics: sliceMetrics(curve, start, end), equity: downsample(curve.dates.slice(i), curve.equity.slice(i)) } };
}

/** One strategy, one risk level, one period — the ad-hoc sandbox behind the Strategy Lab. */
export async function runSingleBacktest(opts: { strategyKey: string; riskLevel: number; start?: string; end?: string; horizonDays?: number; costBps?: number; taxRate?: number; matrix?: PriceMatrix; pool?: PoolEntry[]; mix?: RegionMix | null; maxStock?: number; learnUntil?: string | null }) {
  const m = opts.matrix ?? (await loadMatrix({ end: opts.end }));
  const pool = opts.pool ?? (await loadPool());
  const spec = pool.find((s) => s.key === opts.strategyKey);
  if (!spec) throw new Error(`Unknown strategy: ${opts.strategyKey}`);
  if (!m.dates.length) throw new Error("No price data in the database yet. Run a price refresh first.");
  const byKey = new Map(pool.map((s) => [s.key, s as StrategySpec]));
  const from = Math.max(indexOnOrAfter(m.dates, opts.start ?? m.dates[0]), historyNeeded(spec, byKey));
  if (m.dates.length - from < 60) throw new Error("Not enough history for this period. Choose an earlier start date or a later end date.");
  const mix = opts.mix ?? null, maxStock = opts.maxStock ?? MAX_STOCK, sched = { ...(await buildScheduleAsync(m, spec, from, pool, "monthly", mix)), maxStock };
  const curve = simulate(m, sched, opts.riskLevel, opts.costBps ?? 10);
  if (!curve) throw new Error("The strategy could not be simulated on this period.");
  const metrics = sliceMetrics(curve, curve.dates[0], curve.dates[curve.dates.length - 1]);
  const bench = benchmarkCurve(m, "SPY", from);
  return {
    strategy: { key: spec.key, name: spec.name, family: spec.family, params: spec.params, origin: spec.origin },
    riskLevel: opts.riskLevel,
    period: { start: curve.dates[0], end: curve.dates[curve.dates.length - 1], sessions: curve.dates.length },
    metrics,
    investor: investorView(m, sched, opts.riskLevel, opts.costBps ?? 10, curve, opts.taxRate ?? 0.25),
    forecast: horizonDistribution(curve.dates, curve.equity, opts.horizonDays ?? 365),
    equity: downsample(curve.dates, curve.equity),
    benchmark: bench ? { symbol: "SPY", metrics: sliceMetrics(bench, bench.dates[0], bench.dates[bench.dates.length - 1]), equity: downsample(bench.dates, bench.equity) } : null,
    currentWeights: currentWeights(m, spec, pool, opts.riskLevel, mix, maxStock),
    ...(opts.learnUntil ? unseenView(m, curve, opts.learnUntil) : {}),
    rebalances: sched.rebalances.length,
  };
}
