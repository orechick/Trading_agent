import { describe, expect, it } from "vitest";
import { certainty, CORE, CORE_KEY, coreSpec, coreWeights, extraShare, isCore, sameRisk, shareForRisk, sliceStats, trial, type Line } from "../src/engine/core.js";
import { buildSchedule, scheduleWeights, simulate } from "../src/engine/backtest.js";
import { fixedCurve } from "../src/engine/portfolios.js";
import { seededRandom } from "../src/engine/optimizers.js";
import { buildDefaultPool, riskyCap } from "../src/engine/strategies.js";
import { addDays, type PriceMatrix } from "../src/data/prices.js";

const N = 1500, SYMS = ["SPY", "QQQ", "BND", "EIS", "EFA", "EEM", "GLD", "TLT", "AAA", "BBB"];
function world(seed = 3): PriceMatrix {
  const r = seededRandom(seed), z = () => (r() + r() + r() + r() - 2) * 1.7, dates: string[] = []; for (let d = "2012-01-02"; dates.length < N; d = addDays(d, 1)) if (![0, 6].includes(new Date(d).getUTCDay())) dates.push(d);
  const px: Record<string, number[]> = Object.fromEntries(SYMS.map((s) => [s, [100]]));
  for (let t = 1; t < N; t++) { const mk = z() * 0.01; for (const s of SYMS) { const move = s === "BND" || s === "TLT" ? 0.0001 + z() * 0.0025 : 0.0004 + mk * (s === "QQQ" ? 1.3 : 1) + z() * (s === "SPY" ? 0.001 : 0.005); px[s].push(px[s][t - 1] * (1 + move)); } }
  const prices: Record<string, (number | null)[]> = px; for (let t = 0; t < 400; t++) prices.EIS[t] = null;
  const asset = (symbol: string) => ({ symbol, name: symbol, market: "US", asset_class: ["BND", "TLT"].includes(symbol) ? "bond" : "equity", kind: symbol.length === 3 && symbol[0] === symbol[1] ? "stock" : "etf", currency: "USD", region: symbol === "EIS" ? "il" : "us", active: true });
  return { dates, prices, assets: Object.fromEntries(SYMS.map((s) => [s, asset(s)])) } as unknown as PriceMatrix;
}
const sum = (w: Record<string, number>) => Object.values(w).reduce((a, b) => a + b, 0);

describe("index core", () => {
  const mix = { us: 0.65, il: 0.2, world: 0.15 };
  it("holds index funds in the chosen split, and bonds for the rest", () => {
    const w = coreWeights(riskyCap(5), mix, 0.25, () => true);
    expect(sum(w)).toBeCloseTo(1); expect(w.BND).toBeCloseTo(1 - riskyCap(5)); expect(w.EIS).toBeCloseTo(riskyCap(5) * 0.2); expect(w.QQQ / (w.SPY + w.QQQ)).toBeCloseTo(0.25);
    expect(coreWeights(1, null, 0.25, () => true)).toEqual({ SPY: 0.75, QQQ: 0.25 });
  });
  it("gives the share of a fund that did not exist yet to the other regions", () => {
    const w = coreWeights(0.6, mix, 0.25, (s) => s !== "EIS"); expect(w.EIS).toBeUndefined(); expect(sum(w)).toBeCloseTo(1); expect(w.SPY + w.QQQ).toBeCloseTo(0.6 * (0.65 / 0.8));
  });
  it("adds the extra part at exactly its share, from the day the strategy has enough history", () => {
    const m = world(), pool = buildDefaultPool(), extra = pool.find((s) => s.family === "momentum")!, spec = coreSpec(extra, 0.3), sched = buildSchedule(m, spec, 300, [...pool, spec], "monthly", null), own = buildSchedule(m, extra, 300, pool, "monthly", null), last = sched.rebalances[sched.rebalances.length - 1];
    const both = scheduleWeights(sched, last, 5), part = scheduleWeights(own, own.rebalances[own.rebalances.length - 1], 5), base = coreWeights(riskyCap(5), null, 0.25, () => true);
    for (const s of new Set([...Object.keys(both), ...Object.keys(part), ...Object.keys(base)])) expect(both[s] ?? 0).toBeCloseTo(0.7 * (base[s] ?? 0) + 0.3 * (part[s] ?? 0), 6);
    const plain = buildSchedule(m, coreSpec(), 300, pool, "monthly", null); expect(simulate(m, plain, 5, 10)).toBeTruthy(); expect(isCore(spec.key) && isCore(CORE_KEY) && !isCore(extra.key)).toBe(true);
  });
  it("never uses a later price", () => {
    const m = world(), cut = 900, twisted = { ...m, prices: Object.fromEntries(Object.entries(m.prices).map(([s, p]) => [s, p.map((x, t) => (t > cut && x != null ? x * (1 + (t % 7)) : x))])) } as PriceMatrix, pool = buildDefaultPool(), spec = coreSpec(pool.find((s) => s.family === "momentum")!, 0.3);
    const at = (x: PriceMatrix) => { const s = buildSchedule(x, spec, 300, [...pool, spec], "monthly", null); return s.rebalances.filter((r) => r.index <= cut).map((r) => scheduleWeights(s, r, 5)); };
    expect(at(twisted)).toEqual(at(m));
  });
});

describe("the same risk", () => {
  it("finds the mix that swings as much, and stops at all shares", () => {
    const m = world(), x = (w: Record<string, number>) => fixedCurve(m, w, 0)!, rets = (l: Line) => l.equity.slice(1).map((v, i) => v / l.equity[i] - 1), spy = rets(x({ SPY: 1 })), bnd = rets(x({ BND: 1 }));
    for (const s of [0.3, 0.6, 0.9]) expect(shareForRisk(spy.map((v, i) => s * v + (1 - s) * bnd[i]), spy, bnd)).toBeCloseTo(s, 4);
    expect(shareForRisk(spy.map((v) => 2 * v), spy, bnd)).toBe(1);
    const mine = x({ QQQ: 0.5, BND: 0.5 }), same = sameRisk(m, mine, mine.dates[0], mine.dates[N - 1])!; expect(sliceStats(same.line, mine.dates[0], mine.dates[N - 1])!.vol).toBeCloseTo(sliceStats(mine, mine.dates[0], mine.dates[N - 1])!.vol, 2);
  });
});

describe("does a strategy earn its place", () => {
  const m = world(5), spy = fixedCurve(m, { SPY: 1 }, 0)!, bnd = fixedCurve(m, { BND: 1 }, 0)!, cut: [string, string, string] = [m.dates[0], m.dates[900], m.dates[N - 1]];
  const plus = (edge: (t: number) => number, seed: number, noise = 0.004): Line => { const r = seededRandom(seed), e = [1]; for (let t = 1; t < N; t++) e.push(e[t - 1] * (1 + (0.6 * (spy.equity[t] / spy.equity[t - 1] - 1) + 0.4 * (bnd.equity[t] / bnd.equity[t - 1] - 1)) + edge(t) + (r() - 0.5) * noise)); return { dates: m.dates, equity: e }; };
  const noise = Array.from({ length: 40 }, (_, i) => trial(plus(() => 0, 100 + i), spy, bnd, cut)!), share = (l: Line) => { const t = trial(l, spy, bnd, cut)!; return extraShare(t, certainty(t.excess, noise.map((x) => x.excess))); };
  it("a real, steady lead gets the full 30%", () => expect(share(plus(() => 0.0006, 1))).toBe(CORE.most));
  it("a lead in one half only gets nothing", () => expect(share(plus((t) => (t > 900 ? 0.0012 : -0.0002), 2))).toBe(0));
  it("the luckiest of many without a lead never gets the full part", () => { const best = [...noise].sort((a, b) => b.lead - a.lead)[0]; expect(certainty(best.excess, noise.map((x) => x.excess)).amongAll).toBeLessThan(CORE.sure); });
  it("uses the learning years only", () => {
    const l = plus(() => 0.0003, 7), short: [string, string, string] = [m.dates[0], m.dates[500], m.dates[800]], later = { ...l, equity: l.equity.map((v, t) => (t > 800 ? v * 3 : v)) };
    expect(trial(later, spy, bnd, short)).toEqual(trial(l, spy, bnd, short));
  });
});
