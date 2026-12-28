import { afterAll, beforeAll, describe, expect, it } from "vitest";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || "postgres://trader:trader@localhost/trading_test";
import { closeDb, getPool, migrate, q, q1 } from "../src/db.js";
import { setProviders } from "../src/data/providers.js";
import { seedUniverse } from "../src/data/universe.js";
import { refreshPrices, today } from "../src/data/prices.js";
import { planPurchases } from "../src/engine/buylist.js";
import { createPortfolio, hideDraft, recordDaily } from "../src/engine/portfolios.js";
import { paperState, rebalancePaper } from "../src/engine/learning.js";
import { seededRandom } from "../src/engine/optimizers.js";
import { deliverReview, openReview, reviewPacket } from "../src/engine/reviews.js";
import { chanceBetter, decideSwitch, followed, follow, switchCost, type SwitchInput } from "../src/engine/switching.js";
import { addDevice, awake, listAlerts, markSeen, pushPending, sharpDrop, watchHoldings } from "../src/engine/watch.js";
import { race, valuePortfolios } from "../src/engine/valuation.js";
import { fakeProvider, SMALL } from "./fixtures.js";

const now = new Date("2026-12-24T23:00:00Z"), cheap = { nav: 29000, turnover: 0.4, costUsd: 23, taxUsd: 40 };
const base: SwitchInput = { current: { strategyKey: "a", strategyName: "A", since: "2026-11-20T23:00:00Z", settings: "s", dropped: false }, settings: "s", candidate: { key: "b", name: "B", cagr: 0.2 }, incumbent: { cagr: 0.12, sure: 0.95 }, move: cheap, horizonDays: 365, unpriced: [], now };
const act = (x: Partial<SwitchInput>) => decideSwitch({ ...base, ...x });

const young = { ...base.current!, since: "2026-12-20T23:00:00Z" }, small = { nav: 29000, turnover: 0.03, costUsd: 2, taxUsd: 0 };
describe("keep or switch", () => {
  it("switches only when the new pick is ahead by every test, and shows each one", () => {
    const d = act({}); expect(d).toMatchObject({ action: "switch", turnover: 0.4 }); expect(d.checks.map((c) => [c.key, c.ok])).toEqual([["sure", true], ["lead", true], ["worth", true], ["days", true]]);
    for (const [x, key] of [[{ incumbent: { cagr: 0.12, sure: 0.8 } }, "sure"], [{ incumbent: { cagr: 0.185, sure: 0.95 }, move: small }, "lead"], [{ move: { ...cheap, taxUsd: 3000 } }, "worth"], [{ current: young }, "days"]] as const) {
      const k = act({ refresh: small, ...x } as Partial<SwitchInput>); expect(k.action).toBe("keep"); expect(k.checks.filter((c) => !c.ok).map((c) => c.key)).toEqual([key]);
    }
  });
  it("does not go back and forth: after a change nothing else changes for four weeks, however good the next pick looks", () => {
    const d = act({ current: young, incumbent: { cagr: 0.01, sure: 1 } });
    expect(d).toMatchObject({ action: "keep", strategy: "A", candidate: "B", sure: 1, days: 4, turnover: 0.4, costUsd: 23, taxUsd: 40 }); expect(d.reason).toMatch(/too recent/);
    expect(act({ current: young, candidate: { key: "a", name: "A", cagr: 0.2 }, incumbent: { cagr: 0.2, sure: 0.5 }, refresh: small })).toMatchObject({ action: "keep", candidate: null, sure: null, checks: [], turnover: 0.03, costUsd: 2 });
  });
  it("new settings move the same strategy, and do not jump to another one", () => {
    expect(act({ current: young, settings: "other", incumbent: { cagr: 0.12, sure: 0.62 }, refresh: { ...cheap, turnover: 0.3 } })).toMatchObject({ action: "update", strategy: "A", candidate: "B", turnover: 0.3 });
    expect(act({ current: young, settings: "other" })).toMatchObject({ action: "switch", strategy: "B" });   // unless it is clearly better for them
  });
  it("updates the same strategy once a month, when there is something to trade", () => {
    const weak = { incumbent: { cagr: 0.1, sure: 0.5 } };
    expect(act({ ...weak })).toMatchObject({ action: "update", strategy: "A" }); expect(act({ ...weak, refresh: small })).toMatchObject({ action: "keep", turnover: 0.4 });
    expect(act({ ...weak, current: young })).toMatchObject({ action: "keep", reason: "The new pick is not clearly better" });
    expect(act({ ...weak, current: young, unpriced: ["X"] })).toMatchObject({ action: "update", reason: "X stopped trading" });
  });
  it("moves to the index core once, unless that was undone", () => {
    const core = { ...base, candidate: { ...base.candidate, key: "core(extra=null,nasdaq=0.25,share=0)" } } as any;
    expect(decideSwitch(core)).toMatchObject({ action: "switch", reason: "Autopilot now starts from an index core" });
    expect(decideSwitch({ ...core, declined: core.candidate.key }).action).not.toBe("switch");
  });
  it("starts, and moves on when there is nothing left to follow", () => {
    expect(act({ current: null }).action).toBe("start"); expect(act({ incumbent: null }).action).toBe("switch");
    expect(act({ current: { ...base.current!, dropped: true }, incumbent: { cagr: 0.1, sure: 0.5 } }).action).toBe("switch");
  });
  it("prices a move: 0.1% of what is traded, and tax on net gains only", () => {
    const pos = [{ symbol: "A", shares: 10, avg_cost: 50, price: 100 }, { symbol: "B", shares: 10, avg_cost: 120, price: 100 }];
    const c = switchCost(pos, 0, { C: 1 }, 0.25);
    expect(c.turnover).toBeCloseTo(1, 9); expect(c.costUsd).toBeCloseTo(4, 9); expect(c.taxUsd).toBeCloseTo((500 - 200) * 0.25, 9);
    expect(switchCost(pos, 0, { A: 0.5, B: 0.5 }, 0.25)).toMatchObject({ turnover: 0, costUsd: 0, taxUsd: 0 });
    expect(switchCost(pos, 0, { A: 0.75, B: 0.25 }, 0.25).taxUsd).toBe(0);
  });
  it("is sure about a steady edge and unsure about noise", () => {
    const r = seededRandom(3), a = Array.from({ length: 900 }, () => (r() - 0.5) * 0.02);
    expect(chanceBetter(a, a)).toBe(0.5); expect(chanceBetter(a.map((x) => x + 0.001), a)).toBe(1); expect(chanceBetter(a, a.map((x) => x + 0.001))).toBe(0);
    const p = chanceBetter(a, Array.from({ length: 900 }, () => (r() - 0.5) * 0.02)); expect(p).toBeGreaterThan(0.02); expect(p).toBeLessThan(0.98);
  });
});

describe("buy list", () => {
  const info = { SPY: { name: "SPY", currency: "USD" as const, price: 700 }, BND: { name: "BND", currency: "USD" as const, price: 73 }, "LUMI.TA": { name: "Leumi", currency: "ILS" as const, price: 75.5 }, BKNG: { name: "Booking", currency: "USD" as const, price: 5400 } };
  it("buys whole shares within the money and says what to exchange", () => {
    const b = planPurchases({ SPY: 0.4, BND: 0.3, "LUMI.TA": 0.25, BKNG: 0.05 }, info, { usd: 4100, ils: 85000 }, 3.4);
    expect(b.lines.every((l) => Number.isInteger(l.shares) && l.shares > 0)).toBe(true); expect(b.tooExpensive.map((x) => x.symbol)).toEqual(["BKNG"]);
    expect(b.convert).toMatchObject({ from: "ILS", to: "USD" }); expect(b.left.usd).toBeCloseTo(0, 6); expect(b.left.ils).toBeGreaterThan(0);
    const usd = b.lines.filter((l) => l.currency === "USD").reduce((a, l) => a + l.amount, 0), ils = b.lines.filter((l) => l.currency === "ILS").reduce((a, l) => a + l.amount, 0);
    expect(4100 + b.convert!.get - usd).toBeCloseTo(b.left.usd, 6); expect(85000 - b.convert!.pay - ils).toBeCloseTo(b.left.ils, 6);
    expect(b.invested + b.left.usd + b.left.ils / 3.4).toBeCloseTo(b.total, 6);
    for (const l of b.lines) expect(Math.abs(l.actual - l.target)).toBeLessThan(0.02);
  });
  it("never spends more than there is, in either currency", () => {
    for (const [usd, ils] of [[0, 900], [250, 0], [50, 3000], [1e6, 10]]) {
      const b = planPurchases({ SPY: 0.5, "LUMI.TA": 0.5 }, info, { usd, ils }, 3.4);
      expect(b.left.usd).toBeGreaterThanOrEqual(-1e-6); expect(b.left.ils).toBeGreaterThanOrEqual(-1e-6);
    }
    expect(planPurchases({ SPY: 1 }, { SPY: { ...info.SPY, price: null } }, { usd: 1000, ils: 0 }, 3.4)).toMatchObject({ lines: [], noPrice: ["SPY"] });
  });
});

describe("alerts", () => {
  it("a sharp drop is judged against the security's own days", () => {
    const calm = Array.from({ length: 70 }, (_, i) => 100 * (1 + 0.002 * (i % 2))), wild = Array.from({ length: 70 }, (_, i) => 100 * (1 + 0.04 * (i % 2)));
    expect(sharpDrop([...calm, calm[69] * 0.96])).toBeCloseTo(-0.04, 6); expect(sharpDrop([...wild, wild[69] * 0.96])).toBeNull();
    expect(sharpDrop([...wild, wild[69] * 0.92])).toBeCloseTo(-0.08, 6); expect(sharpDrop([...calm, calm[69] * 0.98])).toBeNull();
  });
  it("nothing is sent at night in Israel", () => { expect(awake(new Date("2026-12-24T23:00:00Z"))).toBe(false); expect(awake(new Date("2026-12-24T07:00:00Z"))).toBe(true); });
});

describe("a kept portfolio on the database", () => {
  const W = { NVDA: 0.08, SPY: 0.42, BND: 0.5 };
  beforeAll(async () => {
    await getPool().query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;"); await migrate(); await seedUniverse();
    await q(`UPDATE assets SET active = FALSE WHERE NOT symbol = ANY($1)`, [[...SMALL]]);
    setProviders([fakeProvider() as any]); await refreshPrices(["NVDA", "BND", "SPY", "USDILS=X"]);
    await q(`INSERT INTO signals (symbol, source, score, confidence, title, url, model, item_hash, published) VALUES ('NVDA', 'news', -0.9, 0.9, 'Nvidia cuts guidance', 'https://example.com/a', 'test', 'sw-test', now())`);
  });
  afterAll(async () => { await closeDb(); });
  let root = 0, first = 0;
  const offline = async <T>(f: () => Promise<T>) => { const real = globalThis.fetch; globalThis.fetch = (async () => { throw new Error("offline"); }) as any; try { return await f(); } finally { globalThis.fetch = real; } };

  it("is recognised from the last packet, with the age of the daily portfolio it came from", async () => offline(async () => {
    expect(await followed()).toBeNull();
    root = await createPortfolio({ weights: W, name: "Daily" }); await q(`UPDATE portfolio_targets SET origin = 'daily', strategy_key = 'momentum:test', pinned = FALSE, created_at = now() - interval '9 days' WHERE id = $1`, [root]);
    await openReview(root, W); const p: any = await reviewPacket(), ev = p.prompt.match(/\[(E\d+)\] news [^\n]*Nvidia/)[1];
    const r: any = await deliverReview({ targetId: root, review: { summary: "cut", changes: [{ symbol: "NVDA", delta: -0.02, reason: "guidance", evidence: [ev] }] } }); first = r.reviewedId;
    await q(`UPDATE review_packets SET settled_at = now() - interval '1 day', created_at = now() - interval '1 day'`);
    const f = (await followed())!; expect(f).toMatchObject({ id: first, rootId: root, dropped: false }); expect((Date.now() - Date.parse(f.since)) / 86400000).toBeCloseTo(9, 1);
  }));
  it("a review without changes trades nothing and makes no new version", async () => offline(async () => {
    const row = await q1<any>(`SELECT * FROM portfolio_targets WHERE id = $1`, [first]), before = await paperState(), n = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM portfolio_targets`))!.n, trades = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM paper_trades`))!.n;
    await recordDaily(first, [], null, { decision: { action: "keep" }, previousId: first });
    expect(await openReview(first, row.weights, 90, true)).toMatchObject({ status: "waiting" });
    const p: any = await reviewPacket(); expect(p).toMatchObject({ needed: true, targetId: first });
    expect(await deliverReview({ targetId: first, review: { summary: "Nothing new.", changes: [] } })).toMatchObject({ status: "saved", reviewedId: null, view: "unchanged" });
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM portfolio_targets`))!.n).toBe(n); expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM paper_trades`))!.n).toBe(trades);
    expect((await paperState())!.positions).toEqual(before!.positions); expect(await reviewPacket()).toMatchObject({ needed: false, status: "delivered" });
    expect(await openReview(first, row.weights, 90, true)).toMatchObject({ status: "done", by: "claude" });   // a second run the same day does not ask again
    expect((await q1<any>(`SELECT detail FROM learning_log WHERE kind = 'daily_portfolio' ORDER BY id DESC LIMIT 1`)).detail.review).toMatchObject({ by: "Claude", status: "unchanged" });
  }));
  it("a later review that changes something replaces it, worth what it is worth today", async () => offline(async () => {
    await q(`UPDATE review_packets SET settled_at = now() - interval '1 day', created_at = now() - interval '1 day' WHERE target_id = $1`, [first]);
    await q(`UPDATE portfolio_targets SET created_at = now() - interval '9 days' WHERE id = $1`, [first]);
    const row = await q1<any>(`SELECT * FROM portfolio_targets WHERE id = $1`, [first]), worth = (await valuePortfolios([row])).get(first)!.value;
    await openReview(first, row.weights, 90, true); const p: any = await reviewPacket(), ev = p.prompt.match(/\[(E\d+)\] news [^\n]*Nvidia/)[1];
    const r: any = await deliverReview({ targetId: first, review: { summary: "again", changes: [{ symbol: "NVDA", delta: -0.02, reason: "guidance", evidence: [ev] }] } });
    const next = await q1<any>(`SELECT * FROM portfolio_targets WHERE id = $1`, [r.reviewedId]);
    expect(Number(next.capital_usd)).toBeCloseTo(worth, 1); expect(next.name).toBe(`Claude ${today()}`);
    expect(await followed()).toMatchObject({ id: next.id, rootId: root }); expect((await q1<any>(`SELECT archive_reason FROM portfolio_targets WHERE id = $1`, [first])).archive_reason).toBe("Replaced by Claude's review");
  }));
  it("tonight's unused pick stays out of the lists, and a newer daily portfolio gets its own packet", async () => offline(async () => {
    const c = await createPortfolio({ weights: { SPY: 1 } }); await q(`UPDATE portfolio_targets SET origin = 'candidate' WHERE id = $1`, [c]); await hideDraft(c);
    expect(await reviewPacket()).toMatchObject({ needed: false, targetId: first });
    const d = await createPortfolio({ weights: { SPY: 1 } }); await q(`UPDATE portfolio_targets SET origin = 'daily' WHERE id = $1`, [d]);
    expect(await reviewPacket()).toMatchObject({ needed: true, targetId: d });
    await rebalancePaper(d, { SPY: 1 }, 1000); await follow(d); expect((await followed())!.id).toBe(d);
  }));
  it("tells each thing once, and draws every line from the SPY line", async () => {
    const days = (await q<{ year: number; days: number[]; closes: number[] }>(`SELECT year, days, closes FROM price_blocks WHERE symbol = 'NVDA' ORDER BY year DESC LIMIT 1`))[0], cl = days.closes.slice(); cl[cl.length - 1] = cl[cl.length - 2] * 0.85;
    await q(`UPDATE price_blocks SET closes = $1 WHERE symbol = 'NVDA' AND year = $2`, [cl, days.year]);
    const decision = decideSwitch(base);
    expect((await watchHoldings({ decision, name: null, targetId: 1 })).added).toBeGreaterThan(1); expect((await watchHoldings({ decision, name: null, targetId: 1 })).added).toBe(0);
    const a = await listAlerts(); expect(a.items.find((x: any) => x.kind === "drop")).toMatchObject({ symbol: "NVDA", title: "NVDA fell 15.0%", seen: false }); expect(a.items.some((x: any) => x.title === "Switched to B")).toBe(true);
    await markSeen(); expect((await listAlerts()).unseen).toBe(0); expect(await pushPending(new Date("2026-12-24T23:00:00Z"))).toBeNull();
    await expect(addDevice({ endpoint: "https://evil.example.com/x", keys: { p256dh: "a", auth: "b" } })).rejects.toThrow();
    await q(`UPDATE portfolio_targets SET created_at = now() - interval '40 days', archived_at = NULL WHERE id = $1`, [root]);
    const r = await race(), spy = r.series[0], old = r.series.find((s) => s.id === root)!;
    expect(spy.name).toBe("SPY"); expect(old.points.length).toBe(r.dates.length);
    const at = old.points.findIndex((x) => x != null); expect(old.points[at]).toBeCloseTo(spy.points[at]!, 9);
    const end = r.dates.length - 1, i = at; expect(old.points[end]! / spy.points[i]! - 1).toBeCloseTo(old.ret, 9);
  });
});
