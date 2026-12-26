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
    expect(r.combinationsTested).toBe(pool.length * 3 + 3);   // plus one top-three blend per risk level
    expect(r.levels.map((l) => l.riskLevel)).toEqual([2, 5, 9]);
    for (const l of r.levels) {
      expect(l.best.score).toBeCloseTo(selectionScore(l.best.fitness.train, l.best.fitness.validation, 1), 9);
      // one order for everything: by score, which is the sum of the parts shown
      for (const u of l.runnersUp) expect(u.score).toBeLessThanOrEqual(l.best.score);
      expect(l.ranking![0]).toMatchObject({ place: 1, key: l.best.key }); expect(l.ranking!.slice(1, 6).map((x) => x.key)).toEqual(l.runnersUp.map((x) => x.key).slice(0, l.ranking!.length - 1));
      l.ranking!.forEach((x, i, all) => { expect(x.place).toBe(i + 1); if (i) expect(x.score).toBeLessThanOrEqual(all[i - 1].score); expect(x.parts.early + x.parts.late + x.parts.uneven + x.parts.trust).toBeCloseTo(x.score, 9); });
      if (l.method === "single") expect(l.best.origin).not.toBe("ensemble");
      else { expect(l.best.family).toBe("blend"); expect(l.best.origin).toBe("ensemble"); }
      expect(l.robustness).not.toBeNull();
      expect(l.robustness!.deflatedSharpe).toBeGreaterThanOrEqual(0); expect(l.robustness!.deflatedSharpe).toBeLessThanOrEqual(1);
      expect(l.robustness!.pbo).toBeGreaterThanOrEqual(0); expect(l.robustness!.pbo).toBeLessThanOrEqual(1);
      expect(l.investor!.afterTaxCagr!).toBeLessThanOrEqual(l.best.metrics.full.cagr + 1e-9);
      expect(l.investor!.taxDrag!).toBeGreaterThanOrEqual(-1e-9);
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

import { assessRobustness, normCdf, normInv } from "../src/engine/robustness.js";
import { ML_FEATURES, requiredHistory, ridgeModel } from "../src/engine/strategies.js";
import { investorView } from "../src/engine/scenarios.js";
import { rateLimit, requireApiToken } from "../src/auth.js";

function lcg(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
const gaussOf = (r: () => number) => () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());

describe("overfitting checks", () => {
  it("normal CDF and its inverse agree", () => {
    for (const p of [0.001, 0.05, 0.5, 0.9, 0.999]) expect(normCdf(normInv(p))).toBeCloseTo(p, 4);
    expect(normInv(0.975)).toBeCloseTo(1.96, 2);
  });
  it("calls the best of many noise strategies luck", () => {
    const g = gaussOf(lcg(11));
    const noise = Array.from({ length: 40 }, () => Array.from({ length: 1500 }, () => 0.00016 + 0.01 * g()));
    const sr = noise.map((r) => r.reduce((a, b) => a + b, 0));
    const best = sr.indexOf(Math.max(...sr));
    const rob = assessRobustness([noise[best], ...noise.filter((_, i) => i !== best)], 0, 0.1)!;
    expect(rob.deflatedSharpe).toBeLessThan(0.8);
    expect(rob.pbo!).toBeGreaterThan(0.25);
    expect(rob.verdict).not.toBe("robust");
    expect(rob.adjustedCagr!).toBeLessThan(0.1);
  });
  it("recognises a strategy with a real, persistent edge", () => {
    const g = gaussOf(lcg(5));
    const noise = Array.from({ length: 40 }, () => Array.from({ length: 1500 }, () => 0.00016 + 0.01 * g()));
    const skilled = Array.from({ length: 1500 }, () => 0.0016 + 0.01 * g());
    const rob = assessRobustness([skilled, ...noise], 0, 0.45)!;
    expect(rob.deflatedSharpe).toBeGreaterThan(0.95);
    expect(rob.pbo!).toBeLessThan(0.1);
    expect(rob.verdict).toBe("robust");
  });
});

describe("tax and currency view", () => {
  const spec = pool.find((s) => s.family === "momentum")!;
  const sched = buildSchedule(m, spec, 300, pool);
  it("tax only ever lowers the result, and a zero rate changes nothing", () => {
    const pre = simulate(m, sched, 6)!, zero = simulate(m, sched, 6, 10, { taxRate: 0 })!, taxed = simulate(m, sched, 6, 10, { taxRate: 0.25 })!;
    expect(zero.equity).toEqual(pre.equity);
    expect(taxed.taxPaid!).toBeGreaterThan(0);
    expect(taxed.equity[taxed.equity.length - 1]).toBeLessThan(pre.equity[pre.equity.length - 1]);
    const higher = simulate(m, sched, 6, 10, { taxRate: 0.5 })!;
    expect(higher.equity[higher.equity.length - 1]).toBeLessThan(taxed.equity[taxed.equity.length - 1]);
  });
  it("tax paid never exceeds the rate times the pre-tax gain", () => {
    const pre = simulate(m, sched, 6)!, taxed = simulate(m, sched, 6, 10, { taxRate: 0.25 })!;
    expect(taxed.taxPaid! + taxed.deferredTax!).toBeLessThanOrEqual(0.25 * (pre.equity[pre.equity.length - 1] - 1) + 1e-6);
  });
  it("restates the curve in shekels with the stored exchange rate", () => {
    const curve = simulate(m, sched, 6)!;
    const fx = m.dates.map((_, i) => 3.5 * (1 + i / m.dates.length));      // shekel weakens steadily: more shekels per dollar
    const v = investorView({ ...m, fx }, sched, 6, 10, curve, 0.25);
    const usd = computeMetrics(curve.dates, curve.equity).cagr;
    expect(v.ils!.cagr).toBeGreaterThan(usd);
    expect(v.ils!.fxChange).toBeGreaterThan(0);
    expect(investorView(m, sched, 6, 10, curve, 0.25).ils).toBeNull();
  });
});

describe("machine-learned strategy", () => {
  const spec = pool.find((s) => s.family === "ml_ridge" && s.params.scope === "all")!;
  it("is in the pool and fits finite coefficients from past data", () => {
    expect(pool.filter((s) => s.family === "ml_ridge").length).toBeGreaterThanOrEqual(3);
    const need = requiredHistory(spec), T = 1500;
    const symbols = Object.keys(m.prices).filter((s) => m.assets[s].asset_class !== "bond");
    const prices: number[][] = [];
    for (let i = T - need; i <= T; i++) prices.push(symbols.map((s) => m.prices[s][i] as number));
    const model = ridgeModel({ symbols, assets: symbols.map((s) => m.assets[s]), prices }, symbols.map((_, i) => i), spec.params);
    expect(model.beta.length).toBe(ML_FEATURES.length);
    expect(model.beta.every(Number.isFinite)).toBe(true);
    expect(model.samples).toBeGreaterThan(1000);
    expect(model.scores.length).toBe(symbols.length);
  });
  it("learns a planted relationship: assets that rose last month keep rising", () => {
    const g = gaussOf(lcg(3)), n = 24, T = 700;
    const symbols = Array.from({ length: n }, (_, i) => `A${i}`);
    const p = symbols.map(() => 100), hist: number[][] = [], past: number[][] = symbols.map(() => []);
    for (let t = 0; t <= T; t++) {
      hist.push([...p]);
      for (let i = 0; i < n; i++) {
        const mom = past[i].slice(-21).reduce((a, b) => a + b, 0);
        const r = (0.1 * mom) / 21 + 0.004 * g();
        past[i].push(r); p[i] *= 1 + r;
      }
    }
    const assets = symbols.map((s) => ({ symbol: s, name: s, kind: "etf", asset_class: "equity", market: "US", currency: "USD", active: true })) as any;
    const model = ridgeModel({ symbols, assets, prices: hist }, symbols.map((_, i) => i), { horizon: 21, alpha: 1 });
    expect(model.beta[0]).toBeGreaterThan(0);      // 1-month return predicts the next month
  });
  it("produces a valid backtest", () => {
    const sched = buildSchedule(m, spec, requiredHistory(spec), pool);
    const curve = simulate(m, sched, 7)!;
    expect(curve.equity.every((x) => Number.isFinite(x) && x > 0)).toBe(true);
    for (const r of sched.rebalances) expect(sum(targetWeights(r, 7, false))).toBeLessThanOrEqual(1 + 1e-9);
  });
});

describe("api protection", () => {
  const call = (mw: any, req: any) => { const res: any = { code: 200, headers: {}, status(c: number) { this.code = c; return this; }, json() { return this; }, setHeader(k: string, v: string) { this.headers[k] = v; } }; let passed = false; mw(req, res, () => { passed = true; }); return { passed, code: res.code }; };
  const req = (path: string, headers: Record<string, string> = {}, method = "GET") => ({ path, method, ip: "1.2.3.4", get: (h: string) => headers[h.toLowerCase()] });
  it("is open when no token is configured and closed when one is", () => {
    delete process.env.API_TOKEN;
    expect(call(requireApiToken, req("/api/target/latest")).passed).toBe(true);
    process.env.API_TOKEN = "s3cret-token";
    expect(call(requireApiToken, req("/api/target/latest")).code).toBe(401);
    expect(call(requireApiToken, req("/api/target/latest", { "x-api-key": "wrong" })).code).toBe(401);
    expect(call(requireApiToken, req("/api/target/latest", { "x-api-key": "s3cret-token" })).passed).toBe(true);
    expect(call(requireApiToken, req("/api/sql", { authorization: "Bearer s3cret-token" }, "POST")).passed).toBe(true);
    expect(call(requireApiToken, req("/api/health")).passed).toBe(true);
    delete process.env.API_TOKEN;
  });
  it("limits bursts of expensive calls per client", () => {
    process.env.RATE_LIMIT_HEAVY_PER_MIN = "3";
    const r = () => call(rateLimit, { ...req("/api/optimize", {}, "POST"), ip: "9.9.9.9" });
    expect([r(), r(), r()].every((x) => x.passed)).toBe(true);
    expect(r().code).toBe(429);
    expect(call(rateLimit, { ...req("/api/optimize", {}, "POST"), ip: "8.8.8.8" }).passed).toBe(true);
    delete process.env.RATE_LIMIT_HEAVY_PER_MIN;
  });
});
