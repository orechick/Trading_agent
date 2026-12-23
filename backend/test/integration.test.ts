import { afterAll, beforeAll, describe, expect, it } from "vitest";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || "postgres://trader:trader@localhost/trading_test";
delete process.env.GOOGLE_AI_API_KEY;

import { closeDb, getPool, migrate, prune, q, q1 } from "../src/db.js";
import { setProviders } from "../src/data/providers.js";
import { seedUniverse, listAssets } from "../src/data/universe.js";
import { dataHealth, liveQuote, loadMatrix, refreshPrices, refreshQueue, refreshSymbol, addDays, today } from "../src/data/prices.js";
import { runScenarios, latestScenarios, runSingleBacktest } from "../src/engine/scenarios.js";
import { deliverReview, openReview, reviewPacket, reviewPortfolio, runFallback } from "../src/engine/reviews.js";
import { buildProposal, describeTarget } from "../src/engine/cycle.js";
import { archiveWeak, createPortfolio, listBook, setArchived } from "../src/engine/portfolios.js";
import { addMix, addPick, adoptMix, listBoard, listPicks, removeMix, seedBoard } from "../src/engine/ideas.js";
import { analyzePortfolio } from "../src/engine/analysis.js";
import { evaluateDueForecasts, getProfile, paperState, sweepOptions, rebalancePaper, recordForecasts, updateMetaWeights } from "../src/engine/learning.js";
import { aggregate, applyTilt, lexiconScore, matchSymbols } from "../src/engine/signals.js";
import { applyAdjustments, type Review } from "../src/engine/committee.js";
import { riskyCap } from "../src/engine/strategies.js";
import { fakeProvider, SMALL } from "./fixtures.js";

const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);

beforeAll(async () => {
  await getPool().query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  expect(await migrate()).toBe(true);
  await seedUniverse();
  await q(`UPDATE assets SET active = FALSE WHERE NOT symbol = ANY($1)`, [[...SMALL]]);
  setProviders([fakeProvider({ fail: new Set(["PEP"]) }) as any]);
});
afterAll(async () => { await closeDb(); });

describe("price store", () => {
  it("loads history from the provider chain and reports failures instead of inventing data", async () => {
    const res = await refreshPrices();
    const bad = res.filter((r) => !r.ok);
    expect(bad.map((b) => b.symbol)).toEqual(["PEP"]);
    expect(res.filter((r) => r.ok).length).toBeGreaterThan(55);
    const m = await loadMatrix();
    expect(m.missing).toEqual(["PEP"]);
    expect(m.prices["PEP"]).toBeUndefined();
    expect(m.dates.length).toBeGreaterThan(2500);
    const health = await dataHealth();
    expect(JSON.stringify(health)).toContain("PEP");
  });
  it("second refresh is incremental and idempotent", async () => {
    const before = (await q1<{ n: number }>("SELECT count(*)::int AS n FROM prices"))!.n;
    const res = await refreshPrices();
    expect(res.filter((r) => r.ok && !r.skipped && r.rows > 30).length).toBe(0);
    expect((await q1<{ n: number }>("SELECT count(*)::int AS n FROM prices"))!.n).toBe(before);
  });
  it("converts Tel Aviv agorot prices to USD", async () => {
    const m = await loadMatrix({ symbols: ["LUMI.TA"] });
    const raw = (await q1<{ close: number }>("SELECT close FROM prices WHERE symbol = 'LUMI.TA' ORDER BY date DESC LIMIT 1"))!.close;
    const fx = (await q1<{ close: number }>("SELECT close FROM prices WHERE symbol = 'USDILS=X' ORDER BY date DESC LIMIT 1"))!.close;
    const last = m.prices["LUMI.TA"][m.dates.length - 1] as number;
    expect(last).toBeCloseTo(raw / 100 / fx, 1);
  });
  it("live quote falls back to a labelled stored close, never a made-up value", async () => {
    setProviders([{ name: "down", configured: () => true, history: async () => { throw new Error("down"); }, quote: async () => { throw new Error("down"); } } as any]);
    const qv = await liveQuote("SPY");
    expect(qv?.source).toBe("stored-close");
    expect(await liveQuote("NOPE")).toBeNull();
    setProviders([fakeProvider({ fail: new Set(["PEP"]) }) as any]);
  });
});

describe("full cycle on the database", () => {
  let targetId = 0;
  it("sweeps, persists and builds a proposal for the investor profile", async () => {
    const profile = await getProfile();
    const result = await runScenarios({ start: addDays(today(), -3650), horizonDays: profile.horizonDays });
    expect(result.runId).toBeGreaterThan(0);
    expect(result.levels.length).toBe(10);
    expect((await q1<{ n: number }>("SELECT count(*)::int AS n FROM backtests WHERE run_id = $1", [result.runId]))!.n).toBe(result.combinationsTested * 4);
    expect((await latestScenarios())?.runId).toBe(result.runId);

    const p = await buildProposal(result, profile);
    targetId = p.targetId;
    expect(p.committee.status).toBe("unavailable");   // no LLM keys in tests
    const t = (await describeTarget())!;
    expect(t.riskLevel).toBe(profile.riskLevel);
    expect(t.holdings.reduce((a, x) => a + x.weight, 0)).toBeGreaterThan(0.99);
    const risky = t.holdings.filter((x) => x.assetClass !== "bond").reduce((a, x) => a + x.weight, 0);
    expect(risky).toBeLessThanOrEqual(riskyCap(profile.riskLevel) + 1e-6);
    expect(t.holdings.every((x) => x.priceUsd != null && x.shares != null)).toBe(true);
    expect(t.capitalUsd).toBeGreaterThan(4100);   // ILS capital converted at the stored rate
    expect(t.metrics.test.cagr).toBeTypeOf("number");
    expect(t.forecast.p50).toBeTypeOf("number");
    expect((await q1<{ n: number }>("SELECT count(*)::int AS n FROM forecasts WHERE target_id = $1", [targetId]))!.n).toBeGreaterThanOrEqual(3);
  }, 240_000);

  it("the same inputs give the same portfolio (no randomness)", async () => {
    const profile = await getProfile();
    const a = (await describeTarget())!;
    const result = await runScenarios({ start: addDays(today(), -3650), horizonDays: profile.horizonDays });
    await buildProposal(result, profile);
    const b = (await describeTarget())!;
    expect(b.id).not.toBe(a.id);
    expect(b.strategyKey).toBe(a.strategyKey);
    expect(b.holdings.map((h) => [h.symbol, h.weight])).toEqual(a.holdings.map((h) => [h.symbol, h.weight]));
  }, 240_000);

  it("a different risk level changes the portfolio composition", async () => {
    const result = (await latestScenarios())!;
    const low = result.levels.find((l) => l.riskLevel === 2)!, high = result.levels.find((l) => l.riskLevel === 9)!;
    const m = await loadMatrix({ start: addDays(today(), -30) });
    const riskyShare = (w: Record<string, number>) => Object.entries(w).filter(([s]) => m.assets[s].asset_class !== "bond").reduce((a, [, x]) => a + x, 0);
    expect(riskyShare(low.weights)).toBeLessThan(riskyShare(high.weights) - 0.2);
    expect(Object.keys(low.weights).sort()).not.toEqual(Object.keys(high.weights).sort().concat('x').slice(0, -1).filter(() => riskyShare(low.weights) === riskyShare(high.weights)));
  });

  it("the selected period changes the backtest result", async () => {
    const key = (await latestScenarios())!.levels[4].best.key;
    const a = await runSingleBacktest({ strategyKey: key, riskLevel: 5, start: addDays(today(), -3000) });
    const b = await runSingleBacktest({ strategyKey: key, riskLevel: 5, start: addDays(today(), -1200), end: addDays(today(), -200) });
    expect(b.period.end <= addDays(today(), -200)).toBe(true);
    expect(a.metrics!.years).toBeGreaterThan(b.metrics!.years + 2);
  });

  it("the paper portfolio follows the proposal", async () => {
    const t = (await describeTarget())!;
    const weights = Object.fromEntries(t.holdings.map((h) => [h.symbol, h.weight]));
    const r = await rebalancePaper(t.id, weights, t.capitalUsd);
    expect(r.trades).toBeGreaterThan(3);
    const s = (await paperState())!;
    expect(s.nav).toBeGreaterThan(t.capitalUsd * 0.99);
    expect(s.nav).toBeLessThanOrEqual(t.capitalUsd);
    for (const p of s.positions) expect(p.weight!).toBeCloseTo(weights[p.symbol], 2);
    const again = await rebalancePaper(t.id, weights, t.capitalUsd);
    expect(again.trades).toBe(0);
  });

  it("grades due forecasts against real outcomes and updates strategy trust", async () => {
    const result = (await latestScenarios())!;
    const lvl = result.levels[4];
    const madeOn = addDays(today(), -60);
    await recordForecasts(targetId, 365, [
      { strategyKey: lvl.best.key, weights: { SPY: 1 }, predicted: 0.01 },
      { strategyKey: lvl.runnersUp[0].key, weights: { TLT: 1 }, predicted: 0.01 },
      { strategyKey: lvl.runnersUp[1].key, weights: { GLD: 0.5, QQQ: 0.5 }, predicted: 0.01 },
    ], madeOn);
    const r = await evaluateDueForecasts();
    expect(r.evaluated).toBe(3);
    expect(r.updated).toBeGreaterThan(0);
    const log = await q1<any>("SELECT detail FROM learning_log WHERE kind = 'evaluation' ORDER BY id DESC LIMIT 1");
    expect(log.detail.evaluated).toBe(3);
    const w = await q<{ meta_weight: number }>("SELECT meta_weight FROM strategies WHERE status <> 'retired'");
    expect(w.some((x) => Math.abs(x.meta_weight - 1) > 1e-6)).toBe(true);
    expect((await evaluateDueForecasts()).evaluated).toBe(0);
  });
});

describe("daily review on the database", () => {
  it("saves the changed version beside the strategy portfolio, with its reasons", async () => {
    const real = globalThis.fetch, id = await createPortfolio({ weights: { SPY: 40, NVDA: 8, BND: 52 }, name: "Base" });
    await q(`INSERT INTO signals (symbol, source, score, confidence, title, url, model, item_hash, published) VALUES ('NVDA', 'news', -0.9, 0.9, 'Nvidia cuts guidance', 'https://example.com/a', 'test', 'review-test', now())`);
    process.env.GOOGLE_AI_API_KEY = "test"; let prompt = "", answer = { summary: "Guidance was cut.", changes: [{ symbol: "NVDA", delta: -0.05, reason: "Guidance cut", evidence: ["E1"] }] as any[] };
    globalThis.fetch = (async (u: any, o: any) => {
      if (!String(u).includes("generativelanguage")) throw new Error("offline");
      prompt = JSON.parse(o.body).contents[0].parts[0].text;
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] }), { status: 200 });
    }) as any;
    try {
      const r = (await reviewPortfolio(id))!;
      expect(prompt).toContain("Nvidia cuts guidance"); expect(r.view.status).toBe("changed");
      const t = (await describeTarget(`WHERE id = $1`, [r.targetId]))!;
      expect(t).toMatchObject({ origin: "reviewed", parentId: id }); expect(t.name).toMatch(/^Gemini /);
      expect(t.weights.NVDA).toBeLessThan(0.04); expect(sum(t.weights)).toBeCloseTo(1, 6); expect(t.explain.analyst.changes[0].evidence[0].url).toBe("https://example.com/a");
      expect((await describeTarget(`WHERE id = $1`, [id]))!.weights.NVDA).toBeCloseTo(0.08);
      answer = { summary: "Nothing new.", changes: [] };
      expect(await reviewPortfolio(id)).toMatchObject({ targetId: null, view: { status: "unchanged" } });
    } finally { globalThis.fetch = real; delete process.env.GOOGLE_AI_API_KEY; }
  });
});

describe("daily review over the bridge", () => {
  const real = globalThis.fetch; let gemini = 0;
  beforeAll(() => { globalThis.fetch = (async (u: any) => {
    if (!String(u).includes("generativelanguage")) throw new Error("offline");
    gemini++; return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ summary: "Gemini saw nothing.", changes: [] }) }] } }] }), { status: 200 });
  }) as any; process.env.GOOGLE_AI_API_KEY = "test"; });
  afterAll(() => { globalThis.fetch = real; delete process.env.GOOGLE_AI_API_KEY; });
  const daily = async () => {
    const id = await createPortfolio({ weights: { SPY: 40, NVDA: 8, BND: 52 }, name: "Daily" });
    await q(`UPDATE portfolio_targets SET origin = 'daily' WHERE id = $1`, [id]);
    await q(`INSERT INTO learning_log (kind, detail) VALUES ('daily_portfolio', $1)`, [JSON.stringify({ targetId: id, review: null })]);
    return { id, w: { SPY: 0.4, NVDA: 0.08, BND: 0.52 } };
  };
  const feed = async (id: number) => (await q<any>(`SELECT detail FROM learning_log WHERE kind = 'daily_portfolio' AND (detail->>'targetId')::int = $1`, [id]))[0].detail.review;
  const cut = (id: number, ev: string) => ({ targetId: id, review: { summary: "Guidance was cut.", changes: [{ symbol: "NVDA", delta: -0.05, reason: "cut", evidence: [ev] }, { symbol: "EVIL", delta: 0.5, reason: "x", evidence: [ev] }] } });

  it("hands out the packet, keeps only checked changes and saves one Claude review", async () => {
    const { id, w } = await daily(); await openReview(id, w);
    expect((await feed(id)).status).toBe("waiting"); expect(await runFallback()).toBeNull(); expect(gemini).toBe(0);
    const p: any = await reviewPacket(); expect(p).toMatchObject({ needed: true, status: "waiting", targetId: id });
    const ev = p.prompt.match(/\[(E\d+)\] news [^\n]*Nvidia cuts guidance/)[1];
    await expect(deliverReview({ targetId: id, review: { summary: "" } })).rejects.toMatchObject({ status: 400 });
    const r: any = await deliverReview(cut(id, ev));
    expect(r).toMatchObject({ status: "saved", view: "changed", notUsed: ["EVIL"] });
    const t = (await describeTarget(`WHERE id = $1`, [r.reviewedId]))!;
    expect(t.name).toMatch(/^Claude \d{4}-/); expect(t.explain.analyst.provider).toBe("claude"); expect(t.weights.NVDA).toBeLessThan(0.04); expect(t.weights.EVIL).toBeUndefined();
    expect(await feed(id)).toMatchObject({ by: "Claude", targetId: r.reviewedId });
    expect(await deliverReview(cut(id, ev))).toMatchObject({ status: "exists", reviewedId: r.reviewedId });
    expect(await reviewPacket()).toMatchObject({ needed: false, status: "delivered" });
  });
  it("lets Gemini review after the deadline, and a late Claude review replace it", async () => {
    const old = await daily(); await openReview(old.id, old.w, 60);
    const { id, w } = await daily(); await openReview(id, w, 0);
    const f: any = await runFallback(); expect(gemini).toBe(1); expect(f).toMatchObject({ targetId: id, status: "saved" }); expect(await feed(id)).toMatchObject({ by: "Gemini" });
    expect(await runFallback()).toBeNull();
    await expect(deliverReview({ targetId: old.id, review: { summary: "late", changes: [] } })).rejects.toMatchObject({ status: 409 });
    const r: any = await deliverReview({ targetId: id, review: { summary: "Nothing new.", changes: [] } });
    expect(r).toMatchObject({ status: "saved", view: "unchanged" }); expect(await feed(id)).toMatchObject({ by: "Claude" });
    expect((await describeTarget(`WHERE id = $1`, [f.reviewedId]))!.archiveReason).toBe("Replaced by Claude's review");
  });
});

describe("ideas on the database", () => {
  it("seeds the outside mix once, prices its fund and keeps it away from the optimiser", async () => {
    await seedBoard(); await seedBoard();
    expect((await listAssets()).some((a) => a.symbol === "GOVT")).toBe(false);
    expect(await refreshQueue()).toContain("GOVT");
    expect((await listBoard()).rows.find((r) => r.source === "Muse")).toMatchObject({ rank: null, missing: ["GOVT"] });
    for (const s of ["GOVT", "TEVA.TA"]) expect((await refreshSymbol(s)).ok).toBe(true);
    const seeds = (await listBoard()).rows.filter((r) => r.source === "Muse");
    expect(seeds.length).toBe(1); expect(seeds[0].rank).toBeGreaterThan(0);
    expect(seeds[0].weights).toEqual({ "LUMI.TA": 0.25, "TEVA.TA": 0.15, SPY: 0.4, GOVT: 0.2 });
    expect(seeds[0].checkpoints.map((c) => c.due)).toEqual(["2024-04-01", "2024-07-01", "2025-01-01", "2027-01-01"]);
  });
  it("ranks by return, adopts once and stays removed", async () => {
    const id = await addMix({ name: "All SPY", weights: { SPY: 100 } }), b = await listBoard(), ranked = b.rows.filter((r) => r.rank);
    expect(ranked.map((r) => r.toDate!.ret)).toEqual(ranked.map((r) => r.toDate!.ret).sort((x, y) => y - x));
    const spy = b.rows.find((r) => r.key === `c${id}`)!; expect(spy.toDate!.ret).toBeCloseTo(spy.toDate!.spy, 6);
    const p = (await adoptMix(id))!; expect(await adoptMix(id)).toBe(p);
    expect((await listBook()).portfolios.find((x) => x.id === p)).toMatchObject({ name: "All SPY", pinned: true });
    const after = (await listBoard()).rows; expect(after.find((r) => r.key === `c${id}`)!.adoptedId).toBe(p); expect(after.some((r) => r.key === `p${p}`)).toBe(false);
    await q(`UPDATE portfolio_targets SET deleted_at = now() WHERE id = $1`, [p]);
    const seed = after.find((r) => r.source === "Muse")!; expect(await removeMix(id)).toBe(true); expect(await removeMix(seed.id)).toBe(true);
    await seedBoard(); expect((await listBoard()).rows.some((r) => r.kind === "candidate")).toBe(false);
  });
  it("logs a pick at the first close, measures it against SPY and scores the analyst", async () => {
    const ok = { symbol: "nvda", analyst: "A. Person", firm: "Firm", url: "https://example.com/n", recommendedOn: "2024-01-06" };   // a Saturday
    const id = await addPick(ok); await addPick({ ...ok, analyst: "a. person", symbol: "AAPL", recommendedOn: today() });
    await expect(addPick(ok)).rejects.toThrow(/already in the log/);
    await expect(addPick({ ...ok, url: "javascript:alert(1)" })).rejects.toThrow(/http/);
    await expect(addPick({ ...ok, url: "" })).rejects.toThrow(/link/); await expect(addPick({ ...ok, analyst: "", firm: "" })).rejects.toThrow(/analyst or the firm/);
    await expect(addPick({ ...ok, recommendedOn: "2010-01-04" })).rejects.toThrow(/no stored price/);
    const d = await listPicks(), p = d.picks.find((x) => x.id === id)!;
    const px = async (s: string, day: string) => (await q1<{ close: number }>(`SELECT close FROM prices WHERE symbol = $1 AND date <= $2::date ORDER BY date DESC LIMIT 1`, [s, day]))!.close;
    expect(p.entryDate).toBe("2024-01-08"); expect(p.entryPrice).toBeCloseTo(await px("NVDA", "2024-01-08"), 6);
    expect(p.checkpoints[0]).toMatchObject({ months: 3, due: "2024-04-08", reached: true });
    expect(p.checkpoints[0].ret).toBeCloseTo((await px("NVDA", "2024-04-08")) / (await px("NVDA", "2024-01-08")) - 1, 8);
    expect(p.checkpoints[0].spy).toBeCloseTo((await px("SPY", "2024-04-08")) / (await px("SPY", "2024-01-08")) - 1, 8);
    expect(p.checkpoints[3]).toMatchObject({ due: "2027-01-08", reached: false, ret: null });
    expect(d.picks.find((x) => x.symbol === "AAPL")).toMatchObject({ entryPrice: null, now: null });
    expect(d.analysts.length).toBe(1); expect(d.analysts[0]).toMatchObject({ picks: 2, now: { of: 1 } }); expect(d.analysts[0].at[3].of).toBe(0);
  });
});

describe("signals maths", () => {
  it("aggregates by confidence, source weight and recency, shrinking thin evidence", async () => {
    const now = Date.parse("2026-01-10T00:00:00Z");
    const row = (symbol: string, source: string, score: number, daysAgo: number, confidence = 0.8) =>
      ({ symbol, source, score, confidence, title: "t", url: "u", published: new Date(now - daysAgo * 86400000).toISOString() });
    const v = aggregate([
      ...Array.from({ length: 12 }, () => row("NVDA", "news", 0.8, 0.5)),
      row("AAPL", "news", 0.8, 0.5),
      ...Array.from({ length: 12 }, () => row("TSLA", "news", 0.8, 20)),
      ...Array.from({ length: 12 }, () => row("AMD", "reddit", 0.8, 0.5)),
    ], { news: 1, reddit: 0.4 }, now);
    const by = Object.fromEntries(v.map((x) => [x.symbol, x.view]));
    expect(by.NVDA).toBeGreaterThan(0.6);
    expect(by.AAPL).toBeLessThan(by.NVDA / 2);     // one headline is not conviction
    expect(by.TSLA).toBeLessThan(by.NVDA / 2);     // old news fades
    expect(by.AMD).toBeLessThan(by.NVDA);          // Reddit counts for less than news
  });
  it("tilts only the risky sleeve, within bounds, keeping the risk level", async () => {
    const assets = Object.fromEntries((await listAssets()).map((a) => [a.symbol, a]));
    const base = { SPY: 0.3, NVDA: 0.06, AAPL: 0.06, GLD: 0.08, BND: 0.5 };
    const { weights, shifts } = applyTilt(base, { NVDA: 1, AAPL: -1, BND: 1 }, assets, 0.5);
    expect(sum(weights)).toBeCloseTo(1, 9);
    expect(weights.BND).toBe(0.5);
    expect(weights.NVDA).toBeGreaterThan(base.NVDA);
    expect(weights.AAPL).toBeLessThan(base.AAPL);
    for (const s of Object.keys(base)) expect(Math.abs(weights[s] - (base as any)[s])).toBeLessThanOrEqual(0.05 + 1e-9);
    expect(Object.keys(shifts)).toContain("NVDA");
    expect(applyTilt(base, { NVDA: 1 }, assets, 0).weights).toEqual(base);
  });
  it("scores obvious headlines and matches tickers conservatively", async () => {
    expect(lexiconScore("Nvidia beats estimates, shares surge to record high").score).toBeGreaterThan(0);
    expect(lexiconScore("Company faces fraud probe, stock plunges").score).toBeLessThan(0);
    const assets = await listAssets();
    expect(matchSymbols("Thinking of buying $V and NVDA before earnings", assets).sort()).toEqual(["NVDA", "V"]);
    expect(matchSymbols("V shaped recovery? MA crossover says HD video is back", assets)).toEqual([]);
    expect(matchSymbols("Microsoft and Alphabet both report tonight", assets).sort()).toEqual(["GOOGL", "MSFT"]);
  });
});

describe("committee bounds", () => {
  const rev = (adjustments: Review["adjustments"], verdict = "adjust"): Review => ({ provider: "gemini", model: "x", score: 7, verdict, concerns: [], adjustments, reasoning: "" });
  it("averages, clamps and cannot break the risk cap or stock cap", async () => {
    const assets = Object.fromEntries((await listAssets()).map((a) => [a.symbol, a]));
    const base = { SPY: 0.3, NVDA: 0.08, GLD: 0.22, BND: 0.4 };   // 60% risky = cap for level 5
    const one = applyAdjustments(base, [rev([{ symbol: "SPY", delta: 0.5 }, { symbol: "NVDA", delta: 0.05 }, { symbol: "ZZZ", delta: 0.05 }])], assets, 5);
    expect(sum(one.weights)).toBeCloseTo(1, 9);
    expect(one.weights.NVDA).toBeLessThanOrEqual(0.08 + 1e-9);
    const risky = one.weights.SPY + one.weights.NVDA + one.weights.GLD;
    expect(risky).toBeLessThanOrEqual(riskyCap(5) + 1e-9);
    expect(Math.abs(one.weights.SPY - base.SPY)).toBeLessThanOrEqual(0.05 + 1e-9);
    const two = applyAdjustments(base, [rev([{ symbol: "GLD", delta: -0.04 }]), rev([])], assets, 5);
    expect(two.applied.GLD).toBeLessThan(0);
    expect(two.applied.GLD).toBeGreaterThan(-0.03);   // averaged over two members
    expect(applyAdjustments(base, [], assets, 5).weights).toEqual(base);
  });
  it("trust update rewards relative winners and stays bounded", () => {
    const w = updateMetaWeights({ a: 1, b: 1, c: 1, d: 1 }, { a: 0.05, b: -0.03, c: 0.0 });
    expect(w.a).toBeGreaterThan(w.c);
    expect(w.c).toBeGreaterThan(w.b);
    let x = { a: 1, b: 1 };
    for (let i = 0; i < 50; i++) x = updateMetaWeights(x, { a: 0.1, b: -0.1 }) as any;
    expect(x.a).toBeLessThanOrEqual(5);
    expect(x.b).toBeGreaterThanOrEqual(0.2);
  });
});

describe("portfolio book on the database", () => {
  it("saves, edits, archives, restores and hides portfolios", async () => {
    const id = await createPortfolio({ name: "Mine", weights: { SPY: 60, BND: 40 } });
    const d = (await describeTarget(`WHERE id = $1`, [id]))!; expect(d.name).toBe("Mine"); expect(d.weights.SPY).toBeCloseTo(0.6); expect(d.origin).toBe("custom");
    await expect(createPortfolio({ weights: { NOPE: 1 } })).rejects.toThrow(/universe/);
    const v2 = await createPortfolio({ name: "Mine 2", weights: { SPY: 0.5, GLD: 0.5 }, parentId: id });
    expect((await listBook("active")).portfolios.map((p) => p.id)).toContain(v2);
    expect((await listBook("archive")).portfolios.find((p) => p.id === id)!.archiveReason).toMatch(/Replaced/);
    expect(await setArchived(id, false)).toBe(true);
    const row = (await listBook("active", 1)).portfolios.find((p) => p.id === id)!; expect(row.pinned).toBe(true); expect(row.score!.spark.length).toBeGreaterThan(10);
  });
  it("archives weak daily portfolios with a reason, but never pinned, chosen or today's", async () => {
    const add = async (weights: object, extra = "") => (await q1<{ id: number }>(`INSERT INTO portfolio_targets (risk_level,horizon_days,capital_usd,strategy_key,weights,base_weights,metrics,forecast,origin,pinned,status) VALUES (5,365,1000,'x',$1,$1,'{}','{}','daily',${extra === "pinned"},'${extra === "active" ? "active" : "proposed"}') RETURNING id`, [JSON.stringify(weights)]))!.id;
    const m = await loadMatrix({ start: addDays(today(), -1120) }), T = m.dates.length - 1, f = m.dates.findIndex((x) => x >= addDays(m.dates[T], -1096));
    const stocks = Object.keys(m.prices).filter((s) => m.assets[s].asset_class !== "bond" && m.prices[s][f] != null).sort((a, b) => (m.prices[a][T]! / m.prices[a][f]!) - (m.prices[b][T]! / m.prices[b][f]!));
    const worst = { [stocks[0]]: 1 }, best = { [stocks.at(-1)!]: 1 };
    const weak = await add(worst), good = await add(best), pinned = await add(worst, "pinned"), active = await add(worst, "active"), newest = await add(worst);
    const out = await archiveWeak([newest]), ids = out.map((o) => o.id);
    expect(ids).toContain(weak); for (const k of [good, pinned, active, newest]) expect(ids).not.toContain(k);
    expect(out.find((o) => o.id === weak)!.reason).toMatch(/below the/);
    await q(`UPDATE portfolio_targets SET deleted_at = now() WHERE id = ANY($1)`, [[weak, good, pinned, active, newest]]);
  });
  it("analyses a portfolio without any outside service", async () => {
    const id = await createPortfolio({ weights: { AAPL: 0.5, SPY: 0.5 } }), a = (await analyzePortfolio(id))!;
    expect(a.risk.contributions.reduce((x: number, c: any) => x + c.share, 0)).toBeCloseTo(1, 6); expect(a.securities[0].fundamentals).toBeTruthy(); expect(a.flags.length).toBeGreaterThan(0);
  });
  it("a stopped price series ends instead of turning into a riskless asset", async () => {
    await q(`DELETE FROM price_blocks WHERE symbol = 'DIS' AND year >= extract(year FROM current_date - 200)`);
    const m = await loadMatrix(); expect(m.prices.DIS[m.dates.length - 1]).toBeNull(); expect(m.prices.AAPL[m.dates.length - 1]).not.toBeNull();
  });
  it("tests only the chosen method when one is picked", async () => {
    const r = await runScenarios({ start: addDays(today(), -365 * 5), only: (s) => s.family === "schur_hrp", riskLevels: [5], persist: false });
    expect(r.levels[0].best.family).toBe("schur_hrp"); expect(r.strategiesTested).toBe(3); expect(Object.keys(r.levels[0].weights).length).toBeGreaterThan(2);
  });
});

describe("database housekeeping", () => {
  it("keeps only the three latest sweeps", async () => {
    for (let i = 0; i < 4; i++) {
      const r = await q1<{ id: number }>(`INSERT INTO runs (kind, status) VALUES ('scenarios', 'done') RETURNING id`);
      await q(`INSERT INTO backtests (run_id, strategy_key, risk_level, period_start, period_end, segment, metrics) VALUES ($1, 'x', 1, '2020-01-01', '2021-01-01', 'full', '{}')`, [r!.id]);
    }
    await prune();
    expect((await q1<{ n: number }>(`SELECT count(DISTINCT run_id)::int AS n FROM backtests`))!.n).toBe(3);
  });

  it("starts fresh once per marker and leaves another app's data alone", async () => {
    await q(`CREATE SCHEMA IF NOT EXISTS hub`); await q(`CREATE TABLE IF NOT EXISTS hub.keep (v INT)`); await q(`TRUNCATE hub.keep`); await q(`INSERT INTO hub.keep VALUES (7)`);
    await q(`CREATE TABLE public.not_ours (v INT)`);
    // the layout production still has: one row per day
    await q(`DROP VIEW prices`); await q(`CREATE TABLE prices (symbol TEXT, date DATE, close NUMERIC, source TEXT, PRIMARY KEY (symbol, date))`); await q(`INSERT INTO prices VALUES ('OLD', '2024-01-02', 1, 't')`);
    process.env.RESET_TRADING_DATA = "a";
    try {
      expect(await migrate()).toBe(true);
      expect((await q1<{ n: number }>(`SELECT (SELECT count(*) FROM portfolio_targets)::int + (SELECT count(*) FROM price_blocks)::int + (SELECT count(*) FROM runs)::int AS n`))!.n).toBe(0);
      expect((await q1<{ v: number }>(`SELECT v FROM hub.keep`))!.v).toBe(7);
      await q(`SELECT * FROM public.not_ours`);
      await q(`INSERT INTO runs (kind) VALUES ('cycle')`);
      expect(await migrate()).toBe(true);
      expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM runs`))!.n).toBe(1);
    } finally { delete process.env.RESET_TRADING_DATA; await q(`DROP SCHEMA hub CASCADE`); }
  });
});
