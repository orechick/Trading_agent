import { describe, expect, it } from "vitest";
import { computeMetrics, horizonDistribution, fitness } from "../src/engine/metrics.js";
import { buildDefaultPool, capAndNormalize, projectCapped, riskyCap, sanitizeSpec, type StrategySpec } from "../src/engine/strategies.js";
import { buildSchedule, simulate, sliceMetrics, splitSegments, targetWeights, rebalanceIndices } from "../src/engine/backtest.js";
import { runScenarios, runSingleBacktest, selectionScore, type PoolEntry } from "../src/engine/scenarios.js";
import { syntheticMatrix } from "./fixtures.js";

const m = syntheticMatrix();
const pool: PoolEntry[] = buildDefaultPool().map((s) => ({ ...s, status: "active", meta_weight: 1 }));
const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);

describe("metrics", () => {
  it("computes CAGR, drawdown and Sharpe on a known series", () => {
    const dates: string[] = [], eq: number[] = [];
    const d = new Date(Date.UTC(2020, 0, 1));
    for (let i = 0; i <= 730; i++) { dates.push(d.toISOString().slice(0, 10)); eq.push(Math.pow(1.1, i / 365)); d.setUTCDate(d.getUTCDate() + 1); }
    const x = computeMetrics(dates, eq);
    expect(x.cagr).toBeCloseTo(0.1, 2);
    expect(x.maxDrawdown).toBeCloseTo(0, 6);
    expect(x.vol).toBeLessThan(0.001);
    const dd = computeMetrics(["2020-01-01", "2020-06-01", "2020-12-31"], [1, 0.5, 1]);
    expect(dd.maxDrawdown).toBeCloseTo(-0.5, 6);
  });
  it("horizon distribution is ordered and counts losses", () => {
    const c = simulate(m, buildSchedule(m, pool[0], 300, pool), 5)!;
    const h = horizonDistribution(c.dates, c.equity, 365)!;
    expect(h.p10).toBeLessThanOrEqual(h.p50);
    expect(h.p50).toBeLessThanOrEqual(h.p90);
    expect(h.probLoss).toBeGreaterThanOrEqual(0);
    expect(h.probLoss).toBeLessThanOrEqual(1);
  });
  it("fitness punishes drawdown beyond the risk budget", () => {
    const base = computeMetrics(["2020-01-01", "2021-01-01"], [1, 1.1]);
    expect(fitness({ ...base, maxDrawdown: -0.1 }, 3)).toBeGreaterThan(fitness({ ...base, maxDrawdown: -0.5 }, 3));
  });
});

describe("weight maths", () => {
  it("projects onto the capped simplex", () => {
    const w = projectCapped([0.9, 0.5, 0.1, -0.2], [0.4, 0.4, 0.4, 0.4]);
    expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
    expect(Math.max(...w)).toBeLessThanOrEqual(0.4 + 1e-9);
    expect(Math.min(...w)).toBeGreaterThanOrEqual(0);
  });
  it("caps and renormalises", () => {
    const w = capAndNormalize([10, 1, 1, 1], [0.35, 0.35, 0.35, 0.35]);
    expect(w[0]).toBeCloseTo(0.35, 6);
    expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
  });
});

describe("strategies and backtest", () => {
  it("every strategy yields valid long-only weights at every risk level", () => {
    for (const spec of pool) {
      const sched = buildSchedule(m, spec, 300, pool);
      expect(sched.rebalances.length, spec.key).toBeGreaterThan(50);
      for (const level of [1, 5, 10]) {
        for (const r of [sched.rebalances[0], sched.rebalances[sched.rebalances.length - 1]]) {
          const w = targetWeights(r, level, sched.tactical);
          expect(sum(w), `${spec.key} L${level}`).toBeLessThanOrEqual(1 + 1e-6);
          expect(sum(w), `${spec.key} L${level}`).toBeGreaterThan(0.99);
          expect(Math.min(...Object.values(w))).toBeGreaterThanOrEqual(0);
          const risky = Object.entries(w).filter(([s]) => m.assets[s].asset_class !== "bond").reduce((a, [, x]) => a + x, 0);
          expect(risky, `${spec.key} L${level}`).toBeLessThanOrEqual(riskyCap(level) + 1e-6);
          for (const [s, x] of Object.entries(w)) if (m.assets[s].kind === "stock") expect(x, `${spec.key} ${s}`).toBeLessThanOrEqual(0.08 + 1e-6);
        }
      }
    }
  });

  it("has no lookahead: changing the future does not change past decisions", () => {
    const cut = 1200;
    const altered = { ...m, prices: Object.fromEntries(Object.entries(m.prices).map(([s, col]) => [s, col.map((p, i) => (i > cut ? (p as number) * (1 + ((i * 7 + s.length) % 13) / 10) : p))])) };
    for (const spec of [pool.find((s) => s.family === "momentum")!, pool.find((s) => s.family === "max_utility")!, pool.find((s) => s.family === "trend")!]) {
      const a = buildSchedule(m, spec, 300, pool).rebalances.filter((r) => r.index <= cut);
      const b = buildSchedule(altered, spec, 300, pool).rebalances.filter((r) => r.index <= cut);
      expect(a.length).toBeGreaterThan(10);
      expect(b.map((r) => r.base)).toEqual(a.map((r) => r.base));
    }
  });

  it("rebalances on the first session of each month", () => {
    const idx = rebalanceIndices(m.dates, 300);
    expect(idx[0]).toBe(300);
    for (const i of idx.slice(1)) expect(m.dates[i].slice(0, 7)).not.toBe(m.dates[i - 1].slice(0, 7));
  });

  it("higher risk level means more volatility for a fixed strategy", () => {
    const sched = buildSchedule(m, pool.find((s) => s.family === "equal_weight")!, 300, pool);
    const vol = [1, 5, 10].map((l) => { const c = simulate(m, sched, l)!; return sliceMetrics(c, c.dates[0], c.dates[c.dates.length - 1])!.vol; });
    expect(vol[0]).toBeLessThan(vol[1]);
    expect(vol[1]).toBeLessThan(vol[2]);
  });

  it("transaction costs reduce returns", () => {
    const sched = buildSchedule(m, pool.find((s) => s.family === "momentum")!, 300, pool);
    const free = simulate(m, sched, 7, 0)!, costly = simulate(m, sched, 7, 50)!;
    expect(costly.equity[costly.equity.length - 1]).toBeLessThan(free.equity[free.equity.length - 1]);
  });

  it("is deterministic", () => {
    const spec = pool.find((s) => s.family === "risk_parity")!;
    const a = simulate(m, buildSchedule(m, spec, 300, pool), 6)!, b = simulate(m, buildSchedule(m, spec, 300, pool), 6)!;
    expect(a.equity).toEqual(b.equity);
  });

  it("splits past / present / future without overlap", () => {
    const [tr, va, te] = splitSegments(m.dates);
    expect(tr.end < va.start).toBe(true);
    expect(va.end < te.start).toBe(true);
  });
});

describe("scenario sweep", () => {
  it("covers the pool across risk levels and picks by train+validation only", async () => {
    const r = await runScenarios({ matrix: m, pool, persist: false, riskLevels: [2, 5, 9], horizonDays: 180 });
    expect(r.strategiesTested).toBe(pool.length);
    expect(r.combinationsTested).toBe(pool.length * 3);
    expect(r.levels.map((l) => l.riskLevel)).toEqual([2, 5, 9]);
    for (const l of r.levels) {
      expect(l.best.score).toBeCloseTo(selectionScore(l.best.fitness.train, l.best.fitness.validation, 1), 9);
      for (const u of l.runnersUp) expect(u.score).toBeLessThanOrEqual(l.best.score);
      expect(sum(l.weights)).toBeGreaterThan(0.99);
      expect(l.forecast?.horizonDays).toBe(180);
      expect(l.best.metrics.test).not.toBeNull();
    }
    expect(r.levels[0].best.metrics.full.vol).toBeLessThan(r.levels[2].best.metrics.full.vol);
  });

  it("respects the selected period", async () => {
    const key = pool.find((s) => s.family === "fixed_mix")!.key;
    const a = await runSingleBacktest({ matrix: m, pool, strategyKey: key, riskLevel: 5, start: "2017-01-01" });
    const b = await runSingleBacktest({ matrix: m, pool, strategyKey: key, riskLevel: 5, start: "2020-01-01" });
    expect(a.period.start >= "2017-01-01").toBe(true);
    expect(b.period.start >= "2020-01-01").toBe(true);
    expect(a.metrics!.years).toBeGreaterThan(b.metrics!.years + 2);
    expect(a.metrics!.cagr).not.toBe(b.metrics!.cagr);
  });

  it("rejects a period that is too short", async () => {
    await expect(runScenarios({ matrix: m, pool, persist: false, start: "2023-06-01" })).rejects.toThrow(/Not enough history/);
  });
});

describe("LLM strategy proposals", () => {
  it("accepts in-range specs and clamps out-of-range parameters", () => {
    const s = sanitizeSpec({ family: "momentum", name: "Fast mom", params: { lookback: 9999, topK: 1, scope: "all" } }) as StrategySpec;
    expect(s.params.lookback).toBe(378);
    expect(s.params.topK).toBe(2);
    expect(s.origin).toBe("llm");
  });
  it("rejects unknown families and code", () => {
    expect(sanitizeSpec({ family: "eval", params: { code: "process.exit()" } })).toBeNull();
    expect(sanitizeSpec({ family: "blend", params: { components: [{ key: "nope", weight: 1 }] } })).toBeNull();
  });
});
