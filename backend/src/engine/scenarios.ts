/**
 * Scenario sweep: every strategy in the pool × every risk level, backtested over the chosen
 * period, split chronologically into past (train) / present (validation) / future (test).
 * Selection only ever sees train + validation; the test segment is the honest estimate.
 */
import { q, q1 } from "../db.js";
import { loadMatrix, type PriceMatrix } from "../data/prices.js";
import { DEFAULT_FITNESS, fitness, horizonDistribution, type FitnessWeights, type HorizonStats, type Metrics } from "./metrics.js";
import { buildDefaultPool, type StrategySpec } from "./strategies.js";
import {
  buildSchedule, downsample, historyNeeded, indexOnOrAfter, simulate, sliceMetrics, splitSegments, targetWeights,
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
export interface RiskLevelResult {
  riskLevel: number;
  best: Candidate;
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
  fitnessWeights?: FitnessWeights; persist?: boolean; trigger?: string;
  matrix?: PriceMatrix; pool?: PoolEntry[];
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

export async function runScenarios(opts: ScenarioOptions = {}): Promise<ScenarioResult> {
  const horizonDays = opts.horizonDays ?? 365;
  const costBps = opts.costBps ?? 10;
  const riskLevels = opts.riskLevels ?? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const fw = opts.fitnessWeights ?? DEFAULT_FITNESS;
  const m = opts.matrix ?? (await loadMatrix({ end: opts.end }));
  const pool = opts.pool ?? (await loadPool());
  const warnings: string[] = [];
  if (m.missing.length) warnings.push(`No price history for: ${m.missing.join(", ")}`);
  if (!m.dates.length) throw new Error("No price data in the database yet. Run a price refresh first.");

  const byKey = new Map(pool.map((s) => [s.key, s as StrategySpec]));
  const maxLookback = Math.max(...pool.map((s) => historyNeeded(s, byKey)));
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
  for (const spec of pool) {
    const sched = buildSchedule(m, spec, evalStart, pool);
    for (const level of riskLevels) {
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

  const levels: RiskLevelResult[] = [];
  for (const level of riskLevels) {
    const list = perLevel.get(level)!.sort((a, b) => b.cand.score - a.cand.score);
    if (!list.length) continue;
    const top = list[0];
    levels.push({
      riskLevel: level,
      best: top.cand,
      forecast: horizonDistribution(top.curve.dates, top.curve.equity, horizonDays),
      weights: currentWeights(m, byKey.get(top.cand.key)!, pool, level),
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
    strategiesTested: pool.length, combinationsTested: combos,
    universe: { symbols: Object.keys(m.prices).length, missing: m.missing },
    levels,
    benchmark: bench ? { symbol: "SPY", metrics: sliceMetrics(bench, full.start, full.end), equity: downsample(bench.dates, bench.equity) } : null,
    warnings,
  };

  if (run) {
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
export async function runSingleBacktest(opts: { strategyKey: string; riskLevel: number; start?: string; end?: string; horizonDays?: number; costBps?: number; matrix?: PriceMatrix; pool?: PoolEntry[] }) {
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
    forecast: horizonDistribution(curve.dates, curve.equity, opts.horizonDays ?? 365),
    equity: downsample(curve.dates, curve.equity),
    benchmark: bench ? { symbol: "SPY", metrics: sliceMetrics(bench, bench.dates[0], bench.dates[bench.dates.length - 1]), equity: downsample(bench.dates, bench.equity) } : null,
    currentWeights: currentWeights(m, spec, pool, opts.riskLevel),
    rebalances: sched.rebalances.length,
  };
}
