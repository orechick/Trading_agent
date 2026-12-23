import { describe, expect, it } from "vitest";
import { buildSchedule, simulate, splitAt, scheduleWeights } from "../src/engine/backtest.js";
import { applyReview, parseReview, type Evidence } from "../src/engine/analyst.js";
import { forwardWindows } from "../src/engine/forward.js";
import { capStocks, cleanMaxStock, cleanMix, enforceMix, regionShares } from "../src/engine/regions.js";
import { addMonths, analystScores, checkpoints } from "../src/engine/ideas.js";
import { runScenarios } from "../src/engine/scenarios.js";
import { buildDefaultPool, riskyCap } from "../src/engine/strategies.js";
import { plainText } from "../src/services/fundamentals.js";
import { syntheticMatrix } from "./fixtures.js";

const m = syntheticMatrix(9), sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
const pool = buildDefaultPool(), pick = (f: string) => pool.find((s) => s.family === f)!;

describe("country split", () => {
  it("reads percentages or fractions and treats nothing as automatic", () => {
    expect(cleanMix({ us: 60, il: 30, world: 10 })).toEqual({ us: 0.6, il: 0.3, world: 0.1 });
    expect(cleanMix({ us: 0, il: 0, world: 0 })).toBeNull(); expect(cleanMix(null)).toBeNull();
    expect(cleanMaxStock(4)).toBe(0.04); expect(cleanMaxStock(50)).toBe(0.08); expect(cleanMaxStock("x")).toBe(0.08);
  });
  it("is met at every rebalance, with the share of bonds unchanged", () => {
    const mix = { us: 0.5, il: 0.3, world: 0.2 };
    for (const f of ["momentum", "equal_weight", "min_variance"]) {
      const spec = pool.find((s) => s.family === f); if (!spec) continue;
      const a = buildSchedule(m, spec, 600, pool), b = { ...buildSchedule(m, spec, 600, pool, "monthly", mix), maxStock: 0.05 };
      b.rebalances.slice(0, 12).forEach((r, i) => {
        const w = scheduleWeights(b, r, 6), plain = scheduleWeights(a, a.rebalances[i], 6), g = regionShares(w, m.assets), bonds = (x: Record<string, number>) => Object.entries(x).filter(([s]) => m.assets[s].asset_class === "bond").reduce((t, [, v]) => t + v, 0);
        expect(sum(w)).toBeCloseTo(sum(plain), 6); expect(bonds(w)).toBeCloseTo(bonds(plain), 6);
        if (g.total > 0) { expect(g.us).toBeCloseTo(0.5, 4); expect(g.il).toBeCloseTo(0.3, 4); expect(g.world).toBeCloseTo(0.2, 4); }
        for (const [s, x] of Object.entries(w)) if (m.assets[s].kind === "stock") expect(x).toBeLessThanOrEqual(0.05 + 1e-9);
      });
      expect(simulate(m, b, 6)).not.toBeNull();
    }
  });
  it("trims stocks into the fund of the same region", () => {
    const w = capStocks({ NVDA: 0.08, BND: 0.92 }, m.assets, undefined, 0.03);
    expect(w.NVDA).toBe(0.03); expect(w.SPY).toBeCloseTo(0.05); expect(enforceMix({ BND: 1 }, m.assets, { us: 1, il: 0, world: 0 })).toEqual({ BND: 1 });
  });
});

describe("learning cut-off", () => {
  it("splits at the date and nothing after it changes the choice", async () => {
    const cut = m.dates[1500], seg = splitAt(m.dates, cut);
    expect(seg[1].end).toBe(cut); expect(seg[2].start).toBe(m.dates[1501]);
    const twisted = { ...m, prices: Object.fromEntries(Object.entries(m.prices).map(([s, p], k) => [s, p.map((x, i) => (x != null && i > 1500 ? x * (1 + (((i * (k + 3)) % 11) - 5) / 40) : x))])) };
    const small = pool.filter((s) => ["momentum", "equal_weight", "inverse_vol", "static_mix"].includes(s.family)).slice(0, 8);
    const o = { pool: small as any, persist: false, riskLevels: [5], learnUntil: cut };
    const [a, b] = [await runScenarios({ ...o, matrix: m }), await runScenarios({ ...o, matrix: twisted })];
    expect(b.levels[0].best.key).toBe(a.levels[0].best.key);
    expect(b.levels[0].best.metrics.test!.cagr).not.toBeCloseTo(a.levels[0].best.metrics.test!.cagr, 4);
    expect(a.levels[0].forward!.find((r) => r.days === 30)!.starts).toBeGreaterThan(100);
    await expect(runScenarios({ ...o, matrix: m, learnUntil: m.dates[600] })).rejects.toThrow(/Choose a later year/);
  });
  it("averages every start day after the cut-off and says when a period does not fit", () => {
    const dates = Array.from({ length: 400 }, (_, i) => new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10)), eq = dates.map((_, i) => (i <= 100 ? 1 : 1.001 ** (i - 100)));
    const r = forwardWindows({ dates, equity: eq }, null, dates[100]), week = r[0];
    expect(week.avg).toBeCloseTo(1.001 ** 7 - 1, 8); expect(week.starts).toBe(293); expect(week.positive).toBe(1);
    expect(r.find((x) => x.days === 1826)).toMatchObject({ starts: 0, avg: null, independent: 0 });
  });
});

describe("daily review", () => {
  const b = { weights: { SPY: 0.3, NVDA: 0.08, AAPL: 0.08, BND: 0.54 }, m, riskLevel: 5, horizonDays: 365, strategyName: "x", candidates: ["MSFT"] };
  const ev: Evidence[] = [{ id: "E1", symbol: "NVDA", kind: "filing", text: "t" }, { id: "E2", symbol: "MSFT", kind: "news", text: "t" }, { id: "E3", symbol: "AAPL", kind: "price", text: "t" }];
  it("drops changes without a real fact about that security", () => {
    const { changes } = parseReview({ summary: "s", changes: [{ symbol: "NVDA", delta: -0.08, reason: "r", evidence: ["E1"] }, { symbol: "MSFT", delta: 0.04, reason: "r", evidence: ["E2"] }, { symbol: "AAPL", delta: -0.02, reason: "r", evidence: ["E3"] }, { symbol: "SPY", delta: 0.05, reason: "r", evidence: ["E1"] }, { symbol: "ZZZ", delta: 0.05, reason: "r", evidence: ["E1"] }] }, b, ev);
    expect(changes.map((c) => c.symbol)).toEqual(["NVDA", "MSFT"]);
    expect(() => parseReview(null, b, ev)).toThrow();
  });
  it("can sell and add, but keeps the total, the risk limit and the split", () => {
    const w = applyReview(b, [{ symbol: "NVDA", delta: -1 }, { symbol: "MSFT", delta: 0.5 }]);
    expect(w.NVDA ?? 0).toBeLessThan(0.005); expect(w.MSFT).toBeGreaterThan(0.04); expect(w.MSFT).toBeLessThan(0.06); expect(sum(w)).toBeCloseTo(1, 9);
    const risky = Object.entries(w).filter(([s]) => m.assets[s].asset_class !== "bond").reduce((t, [, x]) => t + x, 0); expect(risky).toBeLessThanOrEqual(riskyCap(5) + 1e-9);
    const g = regionShares(applyReview({ ...b, mix: { us: 0.6, il: 0.3, world: 0.1 } }, [{ symbol: "NVDA", delta: -0.05 }]), m.assets); expect(g.il).toBeCloseTo(0.3, 6);
  });
  it("reads text out of a filing page", () => expect(plainText("<style>x{}</style><p>Revenue&nbsp;up &amp; <b>strong</b></p>")).toBe("Revenue up & strong"));
});

describe("ideas maths", () => {
  it("keeps month ends and reads each checkpoint at the last close before it", () => {
    expect(addMonths("2024-11-30", 3)).toBe("2025-02-28"); expect(addMonths("2024-01-01", 36)).toBe("2027-01-01");
    const dates = ["2024-01-01", "2024-03-28", "2024-04-02"], c = checkpoints(dates, "2024-01-01", [3, 6], (i) => i, () => 0);
    expect(c).toEqual([{ months: 3, due: "2024-04-01", reached: true, ret: 1, spy: 0 }, { months: 6, due: "2024-07-01", reached: false, ret: null, spy: null }]);
  });
  it("counts a hit only when the pick beat SPY, and skips what is not due", () => {
    const at = (ret: number | null, spy: number, reached = true) => ({ months: 3, due: "", reached, ret, spy }), p = (analyst: string, c: any) => ({ analyst, firm: null, now: null, checkpoints: [c] });
    const [a] = analystScores([p("X", at(0.1, 0.05)), p("x", at(0.02, 0.05)), p("X", at(null, 0.05)), p("X", at(null, 0, false))]);
    expect(a.picks).toBe(4); expect(a.at[0]).toMatchObject({ of: 2, hits: 1 }); expect(a.at[0].excess).toBeCloseTo(0.01);
  });
});
