import { describe, expect, it } from "vitest";
import { buildDefaultPool, computeWeights, requiredHistory, sanitizeSpec, type Window } from "../src/engine/strategies.js";
import { adaptiveGap, anchorRow, bullMarket, fitNet, fitRanker, initNet, jumpPath, lambdas, rankCorr, rankFeatures, RANK_FEATURES, regimeStates, sharpeLoss, tournament, type NetBatch } from "../src/engine/learners.js";
import { seededRandom } from "../src/engine/optimizers.js";
import { buildSchedule } from "../src/engine/backtest.js";
import { syntheticMatrix } from "./fixtures.js";

const m = syntheticMatrix(5), sum = (a: ArrayLike<number>) => Array.from(a).reduce((x, y) => x + y, 0), F = RANK_FEATURES.length;
const NEW = buildDefaultPool().filter((s) => ["jump_regime", "rank_boost", "sharpe_net", "ml_adaptive"].includes(s.family));
const win = (len: number): Window => { const symbols = Object.keys(m.prices), T = m.dates.length; return { symbols, assets: symbols.map((s) => m.assets[s]), dates: m.dates.slice(T - len), prices: Array.from({ length: len }, (_, i) => symbols.map((s) => m.prices[s][T - len + i] as number)) }; };
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());

describe("learned strategies", () => {
  it("give valid, repeatable, long-only weights within caps", () => {
    expect(new Set(NEW.map((s) => s.family)).size).toBe(4);
    for (const s of NEW) {
      const w = win(requiredHistory(s) + 1), a = computeWeights(s, w);
      expect(computeWeights(s, w)).toEqual(a);
      expect(a.every((x) => Number.isFinite(x) && x >= 0)).toBe(true);
      expect(sum(a)).toBeGreaterThan(0.5); expect(sum(a)).toBeLessThanOrEqual(1 + 1e-6);
      a.forEach((x, i) => expect(x).toBeLessThanOrEqual((w.assets[i].kind === "stock" ? 0.08 : 0.35) + 1e-9));
      if (s.params.topK) expect(a.filter((x) => x > 1e-9).length).toBeLessThanOrEqual(s.params.topK);
    }
  });
  it("never look ahead", () => {
    const cut = m.dates.length - 60, twisted = { ...m, prices: Object.fromEntries(Object.entries(m.prices).map(([s, c], k) => [s, c.map((p, i) => (i > cut && p ? p * (1.4 + (k % 5) * 0.2) * (i % 2 ? 0.8 : 1) : p))])) };
    for (const s of NEW) {
      const a = buildSchedule(m, s, m.dates.length - 190, []), b = buildSchedule(twisted, s, m.dates.length - 190, []);
      const pick = (x: typeof a) => x.rebalances.filter((r) => r.index <= cut).map((r) => [r.index, r.base]);
      expect(pick(a).length).toBeGreaterThan(3); expect(pick(b)).toEqual(pick(a));
    }
  });
  it("give the same picks wherever the backtest starts, in every country", () => {
    const stocks = Object.keys(m.prices).filter((s) => m.assets[s].kind === "stock"), here = { ...m, assets: { ...m.assets } }, mix = { us: 0.3, il: 0.45, world: 0.25 };
    stocks.forEach((s, i) => { if (i % 3 === 0) here.assets[s] = { ...m.assets[s], market: "IL" }; });
    const later = { ...here, dates: m.dates.slice(5), prices: Object.fromEntries(Object.entries(m.prices).map(([s, c]) => [s, c.slice(5)])) };   // other row numbers, so nothing is simply remembered
    for (const s of NEW.filter((x) => x.params.scope === "all")) {
      const a = buildSchedule(here, s, here.dates.length - 190, [], "monthly", mix).rebalances.at(-1)!, b = buildSchedule(later, s, later.dates.length - 25, [], "monthly", mix).rebalances;
      expect(b.length).toBeLessThan(3); expect(b.at(-1)!.date).toBe(a.date); if (s.family !== "jump_regime") expect(Object.keys(a.regional!.il!).length, s.family).toBeGreaterThan(1);
      expect(b.at(-1)!.base).toEqual(a.base); expect(b.at(-1)!.regional).toEqual(a.regional);
    }
  });
  it("models from outside are clamped to the allowed ranges", () => {
    expect(sanitizeSpec({ family: "rank_boost", params: { topK: 900, scope: "all" } })!.params).toEqual({ scope: "all", topK: 20 });
    expect(sanitizeSpec({ family: "jump_regime", params: { penalty: 1 } })!.params.penalty).toBe(5);
  });
  it("a refitted model starts from the first session of its period", () => {
    const d = ["2025-12-30", "2026-01-02", "2026-03-31", "2026-04-01", "2026-06-30"];
    expect(anchorRow(d, 4, 6)).toBe(1); expect(anchorRow(d, 4, 3)).toBe(3); expect(anchorRow(undefined, 4, 6)).toBe(4);
  });
});

describe("features", () => {
  it("are ranks from -1 to 1 and use nothing after their row", () => {
    const w = win(300), idx = w.symbols.map((_, i) => i).slice(0, 12), a = rankFeatures(w.prices, [200], idx).get(200)!, b = rankFeatures(w.prices.map((r, t) => (t > 200 ? r.map((p) => p * 3) : r)), [200], idx).get(200)!;
    expect(b).toEqual(a);
    for (let f = 0; f < F; f++) { const c = a.map((x) => x[f]).sort((x, y) => x - y); expect(c[0]).toBe(-1); expect(c[11]).toBe(1); expect(sum(c)).toBeCloseTo(0, 9); }
  });
});

describe("learning to rank", () => {
  it("pushes the better item up, by equal and opposite amounts", () => {
    const { g, h } = lambdas(Float64Array.from([0.5, 0, 0.1]), Int8Array.from([0, 4, 2]));
    expect(g[1]).toBeGreaterThan(0); expect(g[0]).toBeLessThan(0); expect(sum(g)).toBeCloseTo(0, 12); expect(Math.min(...h)).toBeGreaterThan(0);
  });
  it("learns a planted, non-linear relationship", () => {
    const r = seededRandom(3), make = (n: number) => Array.from({ length: n }, () => { const X = Array.from({ length: 60 }, () => Float64Array.from({ length: F }, () => r() * 2 - 1)); return { X, y: X.map((x) => (x[2] > 0 ? x[5] : -x[5]) + 0.5 * gauss(r)) }; });
    const f = fitRanker(make(30), { depth: 3 }, 1), test = make(10);
    expect(sum(test.map((d) => rankCorr(d.X.map(f), d.y))) / 10).toBeGreaterThan(0.4);
  });
});

describe("Sharpe network", () => {
  const r = seededRandom(11), day = (): NetBatch => { const seq = Array.from({ length: 5 }, () => Array.from({ length: 8 }, () => Float64Array.from({ length: F }, () => r() * 2 - 1))); return { seq, ret: seq.map((s) => 0.03 * s[7][1] + 0.01 * gauss(r)) }; };
  it("has the exact gradient of the Sharpe ratio after costs", () => {
    const days = [day(), day(), day(), day()], th = initNet(5), g = new Float64Array(th.length); sharpeLoss(th, days, 0.002, g);
    for (const i of [0, 3, 11, 12, 40, 150, 260, 333, 400, th.length - 6, th.length - 1]) {
      const e = 1e-5, up = Float64Array.from(th), dn = Float64Array.from(th); up[i] += e; dn[i] -= e;
      expect(g[i]).toBeCloseTo((sharpeLoss(up, days, 0.002) - sharpeLoss(dn, days, 0.002)) / (2 * e), 6);
    }
  });
  it("finds a planted signal and holds it on days it never saw", () => {
    const train = Array.from({ length: 40 }, day), val = Array.from({ length: 12 }, day), test = Array.from({ length: 40 }, day), th = fitNet(train, val, 2, 40);
    expect(-sharpeLoss(th, test, 0)).toBeGreaterThan(-sharpeLoss(initNet(2), test, 0) + 0.5);
  });
});

describe("adaptive choice", () => {
  it("looks further back when nothing changed, and only at recent days after a break", () => {
    const r = seededRandom(4), noise = () => 0.02 * gauss(r);
    expect(adaptiveGap(Array.from({ length: 40 }, () => 0.01 + noise())).window).toBeGreaterThan(20);
    const broken = adaptiveGap(Array.from({ length: 40 }, (_, i) => (i < 30 ? 0.3 : -0.3) + noise()));
    expect(broken.window).toBeLessThanOrEqual(11); expect(broken.gap).toBeLessThan(0);
  });
  it("the tournament ends with the best model whatever the draw", () => {
    const r = seededRandom(8), loss = [0.3, 0.1, 0.5, 0.2, 0.6].map((l) => Array.from({ length: 10 }, () => l + 0.01 * gauss(r)));
    for (let s = 1; s < 12; s++) expect(tournament(loss, seededRandom(s))).toBe(1);
  });
});

describe("market regimes", () => {
  const r = seededRandom(21), dates: string[] = [], prices: number[] = [], bad: boolean[] = []; let p = 100;
  for (let t = 0, d = Date.UTC(2008, 0, 1); t < 3200; d += 86400000) { const w = new Date(d).getUTCDay(); if (w === 0 || w === 6) continue; const b = t % 800 > 620; p *= 1 + (b ? -0.002 + 0.02 * gauss(r) : 0.0008 + 0.007 * gauss(r)); dates.push(new Date(d).toISOString().slice(0, 10)); prices.push(p); bad.push(b); t++; }
  const states = regimeStates({ dates, prices }, 50);
  it("finds planted bear markets with few switches", () => {
    let hit = 0, n = 0, turns = 0; for (let t = 1000; t < 3200; t++) { n++; if ((states[t] === 0) === bad[t]) hit++; if (states[t] !== states[t - 1]) turns++; }
    expect(hit / n).toBeGreaterThan(0.88); expect(turns).toBeLessThan(14);
  });
  it("a day's regime does not depend on later prices", () => {
    const again = regimeStates({ dates: dates.slice(0, 2500), prices: prices.slice(0, 2500) }, 50);
    expect(Array.from(again)).toEqual(Array.from(states.slice(0, 2500)));
  });
  it("a higher penalty means fewer switches, and without history nothing is called a bear market", () => {
    const X = Array.from({ length: 300 }, () => [gauss(r)]), count = (s: Uint8Array) => s.reduce((a, x, i) => a + (i && x !== s[i - 1] ? 1 : 0), 0);
    expect(count(jumpPath(X, [[-1], [1]], 5).states)).toBeLessThan(count(jumpPath(X, [[-1], [1]], 0).states));
    expect(bullMarket({ dates: ["2026-01-01"], market: undefined }, {})).toBe(true);
  });
});
