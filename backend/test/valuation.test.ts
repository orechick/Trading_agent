import { afterAll, beforeAll, describe, expect, it } from "vitest";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || "postgres://trader:trader@localhost/trading_test";
import { closeDb, getPool, migrate, q, q1 } from "../src/db.js";
import { setProviders } from "../src/data/providers.js";
import { seedUniverse } from "../src/data/universe.js";
import { addDays, fillGaps, lastExpectedSession, latestUsdPrices, refreshPrices, today } from "../src/data/prices.js";
import { createPortfolio, deletePortfolio, hideDraft, listBook, trackDraft, undoDelete } from "../src/engine/portfolios.js";
import { describeTarget } from "../src/engine/cycle.js";
import { markPaper, rebalancePaper } from "../src/engine/learning.js";
import { paperMoney, trackedSymbols, valuePortfolios, valueRow } from "../src/engine/valuation.js";
import { fakeProvider, SMALL } from "./fixtures.js";

const W = { NVDA: 0.3, "LUMI.TA": 0.2, BND: 0.5 };
const add = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
beforeAll(async () => {
  await getPool().query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;"); await migrate(); await seedUniverse();
  await q(`UPDATE assets SET active = FALSE WHERE NOT symbol = ANY($1)`, [[...SMALL]]);
  setProviders([fakeProvider() as any]); await refreshPrices(["NVDA", "LUMI.TA", "BND", "SPY", "USDILS=X"]);
});
afterAll(async () => { await closeDb(); });
const backdate = (id: number, days: number) => q(`UPDATE portfolio_targets SET created_at = now() - make_interval(days => $2) WHERE id = $1`, [id, days]);

describe("one calculation of money", () => {
  it("contributions add up to the return, and every screen shows the same value", async () => {
    const id = await createPortfolio({ name: "A", weights: W }); await backdate(id, 40);
    await createPortfolio({ name: "Israel only", weights: { "LUMI.TA": 1 } });
    const list = (await listBook("active")).portfolios.find((p) => p.id === id)!.live, t = (await describeTarget(`WHERE id = $1`, [id]))!, h = t.money.holdings;
    expect(list.days).toBeGreaterThan(15); expect(list.ret).not.toBe(0);
    expect(h.reduce((a, x) => a + x.contribution, 0)).toBeCloseTo(list.ret, 9);
    expect(h.reduce((a, x) => a + x.gain, 0)).toBeCloseTo(list.gain, 6);
    expect(t.money.value).toBe(list.value); expect([t.money.start, t.money.days]).toEqual([list.start, list.days]); expect(t.holdings.reduce((a, x) => a + x.usd, 0)).toBeCloseTo(list.value, 6);
    expect(list.value).toBeCloseTo(list.invested * (1 + list.ret), 6);
    const m = (await valuePortfolios([{ id, weights: W, capital_usd: 1000, created_at: new Date(Date.now() - 40 * 864e5) }])).get(id)!;
    for (const x of m.holdings) expect(x.contribution).toBeCloseTo(W[x.symbol as keyof typeof W] * x.ret!, 12);
    if (list.best) expect(list.best.contribution).toBe(Math.max(...h.map((x) => x.contribution)));
  });
  it("a portfolio saved after the last close has no invented result", async () => {
    const id = await createPortfolio({ name: "B", weights: W }), l = (await listBook("active")).portfolios.find((p) => p.id === id)!.live;
    expect(l.days).toBe(0); expect(l.value).toBe(l.invested); expect(l.start).toBeTruthy(); expect(l.best).toBeNull();
  });
  it("a holding without a price is counted as nothing, not guessed", () => {
    const dates = ["2026-01-05", "2026-01-06", "2026-01-07"], a = (s: string) => ({ symbol: s, asset_class: "equity" }) as any;
    const m = { dates, prices: { X: [10, 11, 12], SPY: [1, 1, 1], BND: [1, 1, 1] }, assets: { X: a("X") }, missing: ["Y"] } as any;
    const v = valueRow(m, { weights: { X: 0.5, Y: 0.5 }, capital_usd: 100, created_at: "2026-01-05T20:00:00Z" });
    expect(v.ret).toBeCloseTo(0.2); expect(v.holdings.reduce((s, h) => s + h.contribution, 0)).toBeCloseTo(0.2); expect(v.holdings.find((h) => h.symbol === "Y")!.ret).toBeNull();
    expect(v.holdings.reduce((s, h) => s + h.value, 0)).toBeCloseTo(v.value);
  });
  it("the autopilot figure splits into start, costs and market", async () => {
    const id = await createPortfolio({ name: "C", weights: W }); await rebalancePaper(id, W, 30000); await rebalancePaper(id, { BND: 1 }, 30000); const nav = await markPaper(), p = (await paperMoney())!;
    expect(p.invested).toBeCloseTo(30000, 4); expect(p.value).toBeCloseTo(nav!, 6); expect(p.costs).toBeGreaterThan(0);
    expect(p.invested + p.market - p.costs).toBeCloseTo(p.value, 6);
  });
});

describe("tracking and deleting", () => {
  it("a search result stays out of the lists until it is tracked", async () => {
    const id = await createPortfolio({ name: "D", weights: { SPY: 1 } }), ids = async () => (await listBook("active")).portfolios.map((p) => p.id); await backdate(id, 5); await hideDraft(id);
    expect(await ids()).not.toContain(id); expect(await undoDelete(id)).toBe(false);
    expect(await trackDraft(id)).toBe(true); expect(await ids()).toContain(id);
    expect((await q1<any>(`SELECT created_at > now() - interval '1 minute' AS fresh FROM portfolio_targets WHERE id = $1`, [id]))!.fresh).toBe(true);
  });
  it("delete can be undone, the chosen one stays chosen, and old deletions stay deleted", async () => {
    const id = await createPortfolio({ name: "E", weights: { SPY: 1 } }); await q(`UPDATE portfolio_targets SET status = 'active' WHERE id = $1`, [id]);
    const r = (await deletePortfolio(id))!; expect(r.wasActive).toBe(true); expect(await deletePortfolio(id)).toBeNull(); expect(await trackDraft(id)).toBe(false);
    expect(await undoDelete(id, r.wasActive)).toBe(true); expect((await describeTarget(`WHERE id = $1`, [id]))!.status).toBe("active");
    await deletePortfolio(id); await q(`UPDATE portfolio_targets SET deleted_at = now() - interval '2 hours' WHERE id = $1`, [id]); expect(await undoDelete(id)).toBe(false);
  });
  it("followed symbols come from tracked portfolios only", async () => {
    const id = await createPortfolio({ name: "F", weights: { AAPL: 1 } }); expect(await trackedSymbols()).toContain("AAPL");
    await deletePortfolio(id); expect(await trackedSymbols()).not.toContain("AAPL");
  });
});

describe("missing sessions", () => {
  it("fills a day one provider left out, scaled to our series, and leaves holidays alone", async () => {
    const days = (await q<{ date: string }>(`SELECT date::text AS date FROM prices WHERE symbol = 'SPY' AND date >= $1::date ORDER BY date`, [addDays(today(), -14)])).map((r) => r.date), gap = days[days.length - 3], shut = days[days.length - 5];
    const at = async (s: string, d: string) => (await q1<{ close: number }>(`SELECT close::float8 AS close FROM prices WHERE symbol = $1 AND date = $2::date`, [s, d]))?.close;
    const full: Record<string, { date: string; close: number }[]> = {};
    for (const s of ["SPY", "NVDA"]) {
      full[s] = await q(`SELECT date::text AS date, close::float8 AS close FROM prices WHERE symbol = $1 AND date >= $2::date ORDER BY date`, [s, addDays(today(), -20)]);
      for (const d of [gap, shut]) await q(`UPDATE price_blocks SET closes = (SELECT array_agg(c ORDER BY x) FROM unnest(days, closes) u(x, c) WHERE DATE '2000-01-01' + x::int <> $2::date), days = (SELECT array_agg(x ORDER BY x) FROM unnest(days) x WHERE DATE '2000-01-01' + x::int <> $2::date) WHERE symbol = $1`, [s, d]);
      expect(await at(s, gap)).toBeUndefined();
    }
    const was = full.NVDA.find((b) => b.date === gap)!.close;
    setProviders([{ name: "twelvedata", configured: () => true, history: async (s: string) => full[s].filter((b) => b.date !== shut).map((b) => ({ ...b, close: b.close * 2 })) } as any]);
    const r = await fillGaps(["NVDA", "SPY", "NVDA", "LUMI.TA"].sort((a) => (a === "SPY" ? -1 : 1)));
    expect(r.filled).toBe(2); expect(await at("NVDA", gap)).toBeCloseTo(was, 6); expect(await at("NVDA", shut)).toBeUndefined();
    expect((await fillGaps(["SPY", "NVDA"])).asked).toBe(0);
    // the newest closes are late: they are filled too, and a day nobody has yet is not called a holiday
    const last = days.filter((d) => d <= lastExpectedSession()).pop()!, drop = `UPDATE price_blocks SET closes = (SELECT array_agg(c ORDER BY x) FROM unnest(days, closes) u(x, c) WHERE DATE '2000-01-01' + x::int < $2::date), days = (SELECT array_agg(x ORDER BY x) FROM unnest(days) x WHERE DATE '2000-01-01' + x::int < $2::date) WHERE symbol = $1 AND year = extract(year FROM $2::date)`;
    for (const s of ["SPY", "NVDA"]) await q(drop, [s, last]);
    const late = await at("NVDA", last); expect(late).toBeUndefined();
    const all = { ...full }; for (const s of ["SPY", "NVDA"]) full[s] = full[s].filter((b) => b.date < last);
    await fillGaps(["SPY", "NVDA"]); expect(await at("NVDA", last)).toBeUndefined();
    Object.assign(full, all); await fillGaps(["SPY", "NVDA"]); expect(await at("NVDA", last)).toBeCloseTo(all.NVDA.find((b) => b.date === last)!.close, 6);
    expect(add({ x: (await latestUsdPrices(["NVDA"])).NVDA.price })).toBeGreaterThan(0);
  });
});
