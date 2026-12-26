import { describe, expect, it } from "vitest";
import { buildDefaultPool, computeWeights, covariance, sanitizeSpec, type Window } from "../src/engine/strategies.js";
import { cemWeights, clusterOrder, ensembleScores, psoWeights, schurAllocate, screen } from "../src/engine/optimizers.js";
import { buildSchedule } from "../src/engine/backtest.js";
import { backtestFixed, fixedCurve, sinceSaved } from "../src/engine/portfolios.js";
import { hedgeQuote, marketCapOf, putPrice, spreadOf } from "../src/engine/analysis.js";
import { parseFacts, trailing } from "../src/services/fundamentals.js";
import { lastScheduledRun, nightlyMissing } from "../src/cron.js";
import { DEFAULT_UNIVERSE, sectorOf } from "../src/data/universe.js";
import { dropDust } from "../src/engine/cycle.js";
import { clip, decodeEntities } from "../src/engine/signals.js";
import { cleanKey, ecb } from "../src/data/providers.js";
import { syntheticMatrix } from "./fixtures.js";

const m = syntheticMatrix(4), sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
const win = (len: number, scale = 1): Window => { const symbols = Object.keys(m.prices), T = m.dates.length; return { symbols, assets: symbols.map((s) => m.assets[s]), prices: Array.from({ length: len }, (_, i) => symbols.map((s) => (m.prices[s][T - len + i] as number) * scale)) }; };
const NEW = buildDefaultPool().filter((s) => ["pso", "cem", "schur_hrp", "ml_ensemble"].includes(s.family));

describe("new optimisers", () => {
  it("a dividend that rescales one price history does not reshuffle the picks", () => {
    for (const s of buildDefaultPool().filter((x) => ["pso", "cem", "schur_hrp", "ml_ensemble", "ml_ridge", "rank_boost", "sharpe_net", "ml_adaptive"].includes(x.family))) {
      const w = { ...win(600), dates: m.dates.slice(-600) }, paid = { ...w, prices: w.prices.map((r) => r.map((p, i) => (i % 3 ? p : p * 0.9875))) };
      const a = computeWeights(s, w), b = computeWeights(s, paid);
      expect(Math.max(...a.map((x, i) => Math.abs(x - b[i]))), s.family).toBeLessThan(5e-3);   // the searches may stop a hair apart
    }
  });
  it("give valid, repeatable, long-only weights within caps", () => {
    expect(new Set(NEW.map((s) => s.family)).size).toBe(4);
    for (const s of NEW) {
      const w = win(560), a = computeWeights(s, w), b = computeWeights(s, w);
      expect(a).toEqual(b);
      expect(a.every((x) => Number.isFinite(x) && x >= 0)).toBe(true);
      expect(sum(a)).toBeLessThanOrEqual(1 + 1e-6);
      a.forEach((x, i) => expect(x).toBeLessThanOrEqual((w.assets[i].kind === "stock" ? 0.08 : 0.35) + 1e-9));
      if (s.family !== "ml_ensemble") expect(sum(a)).toBeCloseTo(1, 4);
    }
  });
  it("respect the limit on the number of holdings", () => {
    const w = win(400), idx = w.assets.map((a, i) => (a.kind === "etf" ? i : -1)).filter((i) => i >= 0), caps = w.assets.map(() => 0.35);
    expect(psoWeights(w, idx, caps, { maxNames: 5 }).filter((x) => x > 1e-9).length).toBeLessThanOrEqual(5);
    expect(cemWeights(w, idx, caps, { maxNames: 5 }).filter((x) => x > 1e-9).length).toBeLessThanOrEqual(5);
  });
  it("find a planted winner: one asset with higher return and lower risk gets its full allowance", () => {
    const w = win(400), k = w.symbols.indexOf("QQQ"); let p = 100;
    w.prices = w.prices.map((r, t) => { p *= 1.001 + 0.0005 * Math.sin(t); const c = [...r]; c[k] = p; return c; });
    const idx = w.assets.map((a, i) => (a.kind === "etf" ? i : -1)).filter((i) => i >= 0), caps = w.assets.map(() => 0.35);
    expect(psoWeights(w, idx, caps, { maxNames: 6 })[k]).toBeGreaterThan(0.33);
    expect(cemWeights(w, idx, caps, { maxNames: 6 })[k]).toBeGreaterThan(0.3);
  });
  it("Schur allocation matches the published end points", () => {
    const two = schurAllocate([[1, 0], [0, 4]], [1, 1], 0.5), t = sum(two);
    expect(two[0] / t).toBeCloseTo(0.75, 9);
    for (const g of [0.1229033, 0.2217569]) expect(sum(schurAllocate([[400, 18], [18, 1]], [1, 1], g))).toBeCloseTo(0, 4);
    const w = win(300), rets = w.prices.slice(1).map((r, t) => r.slice(0, 8).map((p, i) => p / w.prices[t][i] - 1)), S = covariance(rets, 0.1);
    const mv = schurAllocate(S, S.map(() => 1), 1), total = sum(mv), x = mv.map((v) => v / total), g = S.map((r) => sum(r.map((v, j) => v * x[j])));
    for (const v of g) expect(v / g[0]).toBeCloseTo(1, 5);        // minimum variance: equal marginal risk everywhere
    const hrp = schurAllocate(S, S.map(() => 1), 0); expect(sum(hrp)).toBeCloseTo(1, 9); expect(Math.min(...hrp)).toBeGreaterThan(0);
    expect([...clusterOrder(S).order].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });
  it("the ensemble learns a planted relationship", () => {
    const n = 30, T = 560, prices: number[][] = [Array(n).fill(100)]; const drift = Array.from({ length: n }, (_, i) => (i - n / 2) * 0.00012);
    let s = 9; const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647 - 0.5; };
    for (let t = 1; t < T; t++) prices.push(prices[t - 1].map((p, i) => p * (1 + drift[i] + 0.006 * r())));
    const w: Window = { symbols: drift.map((_, i) => `S${i}`), assets: drift.map(() => m.assets.SPY), prices };
    const e = ensembleScores(w, drift.map((_, i) => i), {});
    expect(e.kept).toBeGreaterThan(3);
    expect(sum(e.scores.slice(20)) / 10).toBeGreaterThan(sum(e.scores.slice(0, 10)) / 10 + 0.5);
  });
  it("never look ahead", () => {
    const cut = m.dates.length - 60, twisted = { ...m, prices: Object.fromEntries(Object.entries(m.prices).map(([s, c]) => [s, c.map((p, i) => (i > cut && p ? p * 1.7 : p))])) };
    for (const s of NEW) {
      const a = buildSchedule(m, s, m.dates.length - 130, []), b = buildSchedule(twisted, s, m.dates.length - 130, []);
      const pick = (x: typeof a) => x.rebalances.filter((r) => r.index <= cut).map((r) => r.base);
      expect(pick(a).length).toBeGreaterThan(1); expect(pick(b)).toEqual(pick(a));
    }
  });
  it("screening keeps every fund and at most the asked number of names", () => {
    const w = win(300), k = screen(w, w.symbols.map((_, i) => i), 30);
    expect(k.length).toBeLessThanOrEqual(30); expect(w.assets.filter((a) => a.kind === "etf").length).toBe(k.filter((i) => w.assets[i].kind === "etf").length);
  });
  it("model proposals for the new families are clamped", () => {
    expect(sanitizeSpec({ family: "pso", params: { maxNames: 900, riskAversion: 5 } })!.params.maxNames).toBe(25);
    expect(sanitizeSpec({ family: "schur_hrp", params: { gamma: 7 } })!.params.gamma).toBe(1);
  });
});

describe("portfolio book maths", () => {
  it("a single holding tracks its price, and cash stays cash", () => {
    const f = m.dates.length - 300, full = fixedCurve(m, { SPY: 1 }, f, false)!, half = fixedCurve(m, { SPY: 0.5 }, f, false)!;
    const r = (m.prices.SPY[m.dates.length - 1] as number) / (m.prices.SPY[f] as number);
    expect(full.equity.at(-1)).toBeCloseTo(r, 9); expect(half.equity.at(-1)).toBeCloseTo(0.5 + 0.5 * r, 9);
  });
  it("reports holdings without history instead of inventing them, and longer periods differ", () => {
    const mm = { ...m, prices: { ...m.prices, NEWCO: m.dates.map((_, i) => (i > m.dates.length - 30 ? 10 : null)) }, assets: { ...m.assets, NEWCO: m.assets.AAPL } };
    const r = backtestFixed(mm, { SPY: 0.6, NEWCO: 0.4 }, 1)!; expect(r.missing).toEqual(["NEWCO"]); expect(r.coverage).toBeCloseTo(0.6);
    expect(backtestFixed(m, { SPY: 1 }, 1)!.metrics.cagr).not.toBeCloseTo(backtestFixed(m, { SPY: 1 }, 3)!.metrics.cagr, 4);
  });
  it("performance since saving starts at the saving date", () => {
    const d = m.dates[m.dates.length - 21], l = sinceSaved(m, { QQQ: 0.5, BND: 0.5 }, d)!;
    expect(l.start).toBe(d); expect(l.days).toBe(20); expect(sum(Object.values(l.drift))).toBeCloseTo(1, 9);
  });
  it("prices a put sensibly and flags contracts too big for the account", () => {
    expect(putPrice(100, 100, 1, 0.2, 0)).toBeCloseTo(7.966, 2);
    const h = hedgeQuote(680, 0.6, 27000, 0.15); expect(h.contractsNeeded).toBeCloseTo(0.238, 2); expect(h.practical).toBe(false);
  });
  it("spread adds up", () => {
    const s = spreadOf({ AAPL: 0.25, XLK: 0.25, TLT: 0.5 }, m.assets);
    expect(s.sectors[0]).toEqual({ name: "Technology", weight: 0.5 }); expect(sum(s.sectors.map((x) => x.weight))).toBeCloseTo(1); expect(s.effectiveHoldings).toBeCloseTo(1 / 0.375);
  });
  it("every default security has a sector", () => { expect(DEFAULT_UNIVERSE.filter((a) => ["Other", "Unknown"].includes(sectorOf(a))).map((a) => a.symbol)).toEqual([]); });
  it("the daily run skips weekends", () => {
    expect(lastScheduledRun(new Date("2026-12-20T12:00:00Z")).toISOString()).toBe("2026-12-18T22:30:00.000Z");
    expect(lastScheduledRun(new Date("2026-12-22T22:29:00Z")).toISOString()).toBe("2026-12-21T22:30:00.000Z");
    const sat = new Date("2026-12-26T07:35:00Z");
    expect(nightlyMissing("2026-12-25T22:29:59.653Z", sat)).toBe(false); expect(nightlyMissing("2026-12-25T18:00:00Z", sat)).toBe(true); expect(nightlyMissing(null, sat)).toBe(true);
  });
});

describe("company accounts", () => {
  const f = (start: string, end: string, val: number, filed: string, form = "10-Q") => ({ start, end, val, filed, form });
  const rev = [f("2024-01-01", "2024-12-31", 100, "2025-02-01", "10-K"), f("2025-01-01", "2025-12-31", 120, "2026-02-01", "10-K"), f("2025-01-01", "2025-06-30", 55, "2025-08-01"), f("2026-01-01", "2026-06-30", 70, "2026-08-01"), f("2026-04-01", "2026-06-30", 36, "2026-08-01")];
  it("builds the last twelve months from the year, the year so far and the same months a year earlier", () => {
    expect(trailing(rev)).toEqual({ value: 135, end: "2026-06-30", prior: 120 });
    expect(trailing(rev.slice(0, 2))!.value).toBe(120); expect(trailing([])).toBeNull();
  });
  it("reads facts and filings, and leaves missing figures empty", () => {
    const facts = { facts: { "us-gaap": { Revenues: { units: { USD: rev } }, NetIncomeLoss: { units: { USD: rev.map((x) => ({ ...x, val: x.val / 10 })) } }, StockholdersEquity: { units: { USD: [{ end: "2026-06-30", val: 54, filed: "2026-08-01", form: "10-Q" }] } } } } };
    const r = parseFacts("ACME", facts, { filings: { recent: { form: ["4", "10-Q"], filingDate: ["2026-08-02", "2026-08-01"], accessionNumber: ["0-0-0", "0001-26-000123"], primaryDocument: ["x.xml", "q2.htm"] } } }, { cik: 77, name: "Acme", exchange: "NYSE" });
    expect(r.netMargin).toBeCloseTo(0.1); expect(r.roe).toBeCloseTo(0.25); expect(r.eps).toBeNull(); expect(r.debtToEquity).toBeNull();
    expect(r.filings).toEqual([{ form: "10-Q", date: "2026-08-01", url: "https://www.sec.gov/Archives/edgar/data/77/000126000123/q2.htm" }]);
  });
});

describe("tidy output", () => {
  it("drops positions too small to buy and keeps the total", () => {
    const w = dropDust({ A: 0.6, B: 0.297, C: 0.003 });
    expect(Object.keys(w)).toEqual(["A", "B"]); expect(w.A + w.B).toBeCloseTo(0.9, 9);
    expect(dropDust({ A: 0.001 })).toEqual({ A: 0.001 });
  });
  it("does not trust a share count that covers one class only", () => {
    expect(marketCapOf(100, { shares: 100, netIncome: 1000, eps: 1 })).toBe(100_000);
    expect(marketCapOf(100, { shares: 980, netIncome: 1000, eps: 1 })).toBe(98_000);
    expect(marketCapOf(100, { shares: 100, netIncome: null, eps: null })).toBeNull();
  });
  it("cleans titles once and pasted keys", () => {
    expect(decodeEntities("&quot;S&amp;P&#39;s&quot; &amp;lt;")).toBe("\"S&P's\" &lt;");
    expect(cleanKey(' "abc"\n')).toBe("abc");
  });
});

describe("central-bank exchange rate", () => {
  it("covers USD/ILS only and returns ascending closes", async () => {
    expect([ecb.supports!("USDILS=X"), ecb.supports!("AAPL")]).toEqual([true, false]);
    const real = globalThis.fetch;
    globalThis.fetch = (async () => new Response(JSON.stringify({ rates: { "2026-12-22": { ILS: 3.35 }, "2026-12-21": { ILS: 3.32 }, "2026-12-01": { ILS: 9 } } }))) as any;
    try { expect(await ecb.history("USDILS=X", "2026-12-20")).toEqual([{ date: "2026-12-21", close: 3.32 }, { date: "2026-12-22", close: 3.35 }]); }
    finally { globalThis.fetch = real; }
  });
});

describe("headline storage", () => {
  it("never stores half an emoji or a NUL, which Postgres rejects", () => {
    expect(clip("ab\u{1F680}", 3)).toBe("ab\uFFFD");
    expect(clip("a\u0000b", 9)).toBe("ab");
    expect(clip("שלום \u{1F680}", 50)).toBe("שלום \u{1F680}");
  });
});
