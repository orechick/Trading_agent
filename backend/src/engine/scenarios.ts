/**
 * Scenario sweep: every strategy in the pool × every risk level, backtested over the chosen
 * period, split chronologically into past (train) / present (validation) / future (test).
 * Selection only ever sees train + validation; the test segment is the honest estimate.
 */
import { q, q1 } from "../db.js";
import { loadMatrix, type PriceMatrix } from "../data/prices.js";
import { computeMetrics, DEFAULT_FITNESS, fitness, horizonDistribution, type FitnessWeights, type HorizonStats, type Metrics } from "./metrics.js";
import { buildDefaultPool, specKey, type StrategySpec } from "./strategies.js";
import { assessRobustness, returnsBetween, type Robustness } from "./robustness.js";
import {
  buildSchedule, buildScheduleAsync, downsample, historyNeeded, indexOnOrAfter, simulate, sliceMetrics, splitSegments, targetWeights,
  type Curve, type Schedule, type Segment,
} from "./backtest.js";

export interface PoolEntry extends StrategySpec { status: string; meta_weight: number }

/** Make sure the systematic pool exists in the DB, then return everything that is not retired. */
export async function loadPool(): Promise<PoolEntry[]> {
  const defaults = buildDefaultPool();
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
export interface RiskLevelResult {
  riskLevel: number;
  best: Candidate;
  /** How the pick was made: the single top-scoring strategy, or an equal blend of the top three. */
  method: "single" | "ensemble";
  robustness: Robustness | null;
  investor: InvestorView | null;
  forecast: HorizonStats | null;
  weights: Record<string, number>;
  runnersUp: Candidate[];
  equity: { date: string; value: number }[];
}
export interface ScenarioResult {
  runId: number | null;
  period: { requestedStart: string; start: string; end: string; sessions: number };
  segments: Segment[];
  horizonDays: number;
  costBps: number;
  strategiesTested: number;
  combinationsTested: number;
  universe: { symbols: number; missing: string[] };
  levels: RiskLevelResult[];
  benchmark: { symbol: string; metrics: Metrics | null; equity: { date: string; value: number }[] } | null;
  warnings: string[];
}

export interface ScenarioOptions {
  start?: string; end?: string; horizonDays?: number; riskLevels?: number[]; costBps?: number;
  fitnessWeights?: FitnessWeights; persist?: boolean; trigger?: string; taxRate?: number;
  matrix?: PriceMatrix; pool?: PoolEntry[];
  /** Test only these strategies (the investor picked a method); the rest of the pool stays available to blends. */
  only?: (s: PoolEntry) => boolean;
  onProgress?: (done: number, total: number, name: string) => void;
}

/** Selection score: reward validation more than train, punish instability between them, nudge by learned trust. */
export function selectionScore(fTrain: number, fVal: number, metaWeight: number): number {
  return 0.4 * fTrain + 0.6 * fVal - 0.25 * Math.abs(fTrain - fVal) + 0.15 * Math.log(Math.max(metaWeight, 0.05));
}

const tick = () => new Promise<void>((r) => setImmediate(r));
const MIN_SESSIONS = 500;

/** Weights the strategy would hold if rebalanced on the latest available session. */
export function currentWeights(m: PriceMatrix, spec: StrategySpec, pool: StrategySpec[], riskLevel: number): Record<string, number> {
  const sched = buildSchedule(m, spec, m.dates.length - 1, pool);
  const last = sched.rebalances[sched.rebalances.length - 1];
  return last ? targetWeights(last, riskLevel, sched.tactical) : {};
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
  const taxRate = opts.taxRate ?? 0.25;
  const allPool = opts.pool ?? (await loadPool());
  const pool = allPool.filter((s) => s.origin !== "ensemble");   // ensembles are rebuilt from each run's ranking
  const warnings: string[] = [];
  if (m.missing.length) warnings.push(`No price history for: ${m.missing.join(", ")}`);
  if (!m.dates.length) throw new Error("No price data in the database yet. Run a price refresh first.");

  const byKey = new Map(pool.map((s) => [s.key, s as StrategySpec]));
  const tested = opts.only ? allPool.filter(opts.only) : pool;
  if (!tested.length) throw new Error("No strategy in the pool matches this choice.");
  for (const s of tested) byKey.set(s.key, s);
  const maxLookback = Math.max(...tested.map((s) => historyNeeded(s, byKey)));
  const requestedStart = opts.start ?? m.dates[0];
  const evalStart = Math.max(indexOnOrAfter(m.dates, requestedStart), maxLookback);
  const sessions = m.dates.length - evalStart;
  if (sessions < MIN_SESSIONS)
    throw new Error(`Not enough history for this period: ${Math.max(sessions, 0)} trading days after the ${maxLookback}-day warm-up, need at least ${MIN_SESSIONS}. Choose an earlier start date.`);
  if (m.dates[evalStart] > requestedStart && opts.start)
    warnings.push(`Evaluation starts ${m.dates[evalStart]} (strategies need ${maxLookback} sessions of history before the first decision).`);

  const evalDates = m.dates.slice(evalStart);
  const segments = splitSegments(evalDates);
  const [train, validation, test] = segments;
  const full: Segment = { name: "full", start: evalDates[0], end: evalDates[evalDates.length - 1] };

  const run = opts.persist === false ? null : await q1<{ id: number }>(
    `INSERT INTO runs (kind, params) VALUES ('scenarios', $1) RETURNING id`,
    [JSON.stringify({ start: full.start, end: full.end, horizonDays, costBps, riskLevels, trigger: opts.trigger ?? "manual" })],
  );

  const perLevel = new Map<number, { cand: Candidate; curve: Curve; sched: Schedule }[]>(riskLevels.map((l) => [l, []]));
  const rows: any[] = [];
  let combos = 0;
  for (const [i, spec] of tested.entries()) {
    opts.onProgress?.(i, tested.length, spec.name);
    const sched = await buildScheduleAsync(m, spec, evalStart, allPool);
    for (const level of riskLevels) {
      await tick();
      const curve = simulate(m, sched, level, costBps);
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
      perLevel.get(level)!.push({ cand, curve, sched });
      for (const [seg, met, fit] of [["train", mt, ft], ["validation", mv, fv], ["test", mtest, cand.fitness.test], ["full", mf, fitness(mf, level, fw)]] as const)
        if (met) rows.push({ strategy_key: spec.key, risk_level: level, period_start: met.start, period_end: met.end, segment: seg, metrics: met, fitness: fit });
    }
    await tick();
  }

  const selStart = train.start, selEnd = validation.end;
  const ensembles: StrategySpec[] = [];
  const levels: RiskLevelResult[] = [];
  for (const level of riskLevels) {
    const list = perLevel.get(level)!.sort((a, b) => b.cand.score - a.cand.score);
    if (!list.length) continue;
    let top = list[0];
    let method: RiskLevelResult["method"] = "single";

    // how much of the winner is luck (selection window only)
    const rets = list.map((x) => returnsBetween(x.curve.dates, x.curve.equity, selStart, selEnd));
    const len = rets[0].length;
    const usable = rets.map((r, i) => (r.length === len ? i : -1)).filter((i) => i >= 0);
    const selCagr = (c: Curve) => sliceMetrics(c, selStart, selEnd)?.cagr ?? 0;
    await tick();
    let robustness = assessRobustness(usable.map((i) => rets[i]), 0, selCagr(top.curve));

    // model averaging: an equal blend of the three best single strategies is less exposed to picking a lucky winner
    const parts = list.filter((x) => x.cand.family !== "blend").slice(0, 3);
    if (parts.length === 3 && !opts.only) {
      const params = { components: parts.map((x) => ({ key: x.cand.key, weight: 0.333 })) };
      const spec: StrategySpec = { key: specKey("blend", params), name: `Ensemble: ${parts.map((x) => x.cand.name.split(" · ")[0]).join(" + ")}`, family: "blend", params, origin: "ensemble",
        rationale: `Equal blend of the three best-scoring strategies at risk level ${level}, used when a single winner looks over-fitted.` };
      const sched = await buildScheduleAsync(m, spec, evalStart, pool);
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
        const fragile = robustness != null && (robustness.verdict === "fragile" || (robustness.pbo ?? 0) > 0.4);
        if (fragile || cand.score >= top.cand.score) {
          const er = returnsBetween(curve.dates, curve.equity, selStart, selEnd);
          await tick();
          if (er.length === len) robustness = assessRobustness([er, ...usable.map((i) => rets[i])], 0, selCagr(curve)) ?? robustness;
          list.unshift({ cand, curve, sched });
          top = list[0]; method = "ensemble";
        }
      }
    }
    const fullPool: StrategySpec[] = [...allPool, ...ensembles];
    await tick();
    levels.push({
      riskLevel: level,
      best: top.cand,
      method, robustness,
      investor: investorView(m, top.sched, level, costBps, top.curve, taxRate),
      forecast: horizonDistribution(top.curve.dates, top.curve.equity, horizonDays),
      weights: currentWeights(m, byKey.get(top.cand.key)!, fullPool, level),
      runnersUp: list.slice(1, 6).map((x) => x.cand),
      equity: downsample(top.curve.dates, top.curve.equity),
    });
  }
  if (!levels.length) throw new Error("No strategy produced a valid backtest for this period.");

  const bench = benchmarkCurve(m, "SPY", evalStart);
  const result: ScenarioResult = {
    runId: run?.id ?? null,
    period: { requestedStart, start: full.start, end: full.end, sessions },
    segments, horizonDays, costBps,
    strategiesTested: tested.length, combinationsTested: combos,
    universe: { symbols: Object.keys(m.prices).length, missing: m.missing },
    levels,
    benchmark: bench ? { symbol: "SPY", metrics: sliceMetrics(bench, full.start, full.end), equity: downsample(bench.dates, bench.equity) } : null,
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

/** One strategy, one risk level, one period — the ad-hoc sandbox behind the Strategy Lab. */
export async function runSingleBacktest(opts: { strategyKey: string; riskLevel: number; start?: string; end?: string; horizonDays?: number; costBps?: number; taxRate?: number; matrix?: PriceMatrix; pool?: PoolEntry[] }) {
  const m = opts.matrix ?? (await loadMatrix({ end: opts.end }));
  const pool = opts.pool ?? (await loadPool());
  const spec = pool.find((s) => s.key === opts.strategyKey);
  if (!spec) throw new Error(`Unknown strategy: ${opts.strategyKey}`);
  if (!m.dates.length) throw new Error("No price data in the database yet. Run a price refresh first.");
  const byKey = new Map(pool.map((s) => [s.key, s as StrategySpec]));
  const from = Math.max(indexOnOrAfter(m.dates, opts.start ?? m.dates[0]), historyNeeded(spec, byKey));
  if (m.dates.length - from < 60) throw new Error("Not enough history for this period. Choose an earlier start date or a later end date.");
  const sched = buildSchedule(m, spec, from, pool);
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
    currentWeights: currentWeights(m, spec, pool, opts.riskLevel),
    rebalances: sched.rebalances.length,
  };
}
