import { afterAll, beforeAll, describe, expect, it } from "vitest";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || "postgres://trader:trader@localhost/trading_test";
import { closeDb, getPool, migrate, q } from "../src/db.js";
import { memberDays, refreshMembers, tidyMembers } from "../src/data/members.js";
import { loadMatrix, mayPick, refreshQueue } from "../src/data/prices.js";
import { forgetTable, marketTable, refreshQuotes } from "../src/data/quotes.js";
import { search } from "../src/data/search.js";
import { listAssets, sectorOf, seedUniverse } from "../src/data/universe.js";
import { buildSchedule } from "../src/engine/backtest.js";
import { buildDefaultPool } from "../src/engine/strategies.js";
import { learnedCagr } from "../src/engine/scenarios.js";
import { syntheticMatrix } from "./fixtures.js";

const day = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
/** Daily closes for the last `days` days, moving by `step(i)` a day. */
const prices = (s: string, days: number, step: (i: number) => number, until = 1) => {
  let p = 100; const rows: [string, number][] = [];
  for (let i = days; i >= until; i--) { const d = day(i), w = new Date(d).getUTCDay(); if (w === 0 || w === 6) continue; p *= 1 + step(i); rows.push([d, p]); }
  return q(`INSERT INTO price_blocks (symbol, year, days, closes, source) SELECT $1, extract(year FROM d), array_agg((d - DATE '2000-01-01')::smallint ORDER BY d), array_agg(c ORDER BY d), 'test' FROM unnest($2::date[], $3::float8[]) AS t(d, c) GROUP BY 2 ON CONFLICT (symbol, year) DO UPDATE SET days = EXCLUDED.days, closes = EXCLUDED.closes`, [s, rows.map((r) => r[0]), rows.map((r) => r[1])]);
};
const filler = Array.from({ length: 497 }, (_, i) => `ZZ${i}`);
const reply = (extra: [string, string, string | null][] = [], size = 497): any => ({
  sp500: { rows: [...filler.slice(0, size).map((s) => [s, "2010-01-04", null]), ["AAPL", "2010-01-04", null], ["NEWCO", "2023-06-01", null], ["GONE", "2010-01-04", "2024-03-01"], ["OLDCO", "2010-01-04", "2025-01-02"], ["ANCIENT", "2001-01-02", "2009-01-02"], ...extra],
    names: { AAPL: ["Apple", "Technology"], NEWCO: ["New Company", "Real Estate"], GONE: ["Gone", null], OLDCO: ["Old Name", null], ANCIENT: ["Ancient", null], ...Object.fromEntries(filler.map((s) => [s, [s, "Energy"]])) } },
  ndx: { error: "page moved" },
});

describe("index lists", () => {
  beforeAll(async () => { await getPool().query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;"); expect(await migrate()).toBe(true); await seedUniverse(); });
  afterAll(closeDb);

  it("adds missing members, keeps recent leavers for their own days, and names a failed source", async () => {
    const s = await refreshMembers(async () => reply());
    expect(s.current).toEqual({ sp500: 499 }); expect(s.errors).toEqual({ ndx: "page moved" });
    const by = Object.fromEntries((await listAssets(false)).map((a) => [a.symbol, a]));
    expect(by.NEWCO).toMatchObject({ role: "pick", active: true, asset_class: "reit", name: "New Company" }); expect(sectorOf(by.NEWCO)).toBe("Real Estate");
    expect(by.GONE).toMatchObject({ role: "past", active: true }); expect(by.ANCIENT).toBeUndefined();
    expect(await memberDays(["GONE"])).toEqual({ GONE: [["2010-01-04", "2024-03-01"]] });
  });
  it("refuses a list of an unlikely size and keeps the one it had", async () => {
    const s = await refreshMembers(async () => reply([], 40));
    expect(s.errors.sp500).toMatch(/unexpected size: 42/); expect((await q(`SELECT count(*)::int AS n FROM index_members WHERE end_date IS NULL`))[0].n).toBe(499);
  });
  it("reports who joined and who left", async () => {
    const next = reply([["JOINER", "2026-12-01", null]]); next.sp500.names.JOINER = ["Joiner", "Energy"]; next.sp500.rows = next.sp500.rows.map((r: any) => (r[0] === "ZZ1" ? ["ZZ1", "2010-01-04", "2026-12-01"] : r));
    expect(await refreshMembers(async () => next)).toMatchObject({ added: ["JOINER"], left: ["ZZ1"] });
    expect((await listAssets(false)).find((a) => a.symbol === "ZZ1")?.role).toBe("past");
  });
  it("tidies up: no price, a second ticker of the same company, and stocks in neither index", async () => {
    const wave = (i: number) => Math.sin(i) / 50;
    await prices("NEWCO", 400, wave); await prices("OLDCO", 400, wave); await prices("AAPL", 400, (i) => Math.cos(i) / 60);
    await q(`INSERT INTO price_fetch_log (symbol, provider, ok, rows) VALUES ('GONE', 'yfinance', FALSE, 0)`);
    expect((await tidyMembers()).viewOnly).toEqual([]);   // one list alone does not say who is in neither
    await q(`UPDATE assets SET active = TRUE WHERE symbol IN ('GONE', 'OLDCO')`);
    const both = reply([["JOINER", "2026-12-01", null]]); both.sp500.rows = both.sp500.rows.map((r: any) => (r[0] === "ZZ1" ? ["ZZ1", "2010-01-04", "2026-12-01"] : r)); both.ndx = { rows: [...filler.slice(2, 102).map((s) => [s, "2015-01-02", null]), ["GOOGL", "2015-01-02", null]], names: { GOOGL: ["Alphabet", "Communication"] } };
    expect((await refreshMembers(async () => both)).current).toEqual({ sp500: 499, ndx: 101 });
    const t = await tidyMembers();
    expect(t.noPrice).toEqual(["GONE"]); expect(t.twins).toEqual(["OLDCO"]); expect(t.viewOnly).toContain("MSFT"); for (const s of ["AAPL", "GOOGL"]) expect(t.viewOnly).not.toContain(s);
    const m = await loadMatrix(); expect(Object.keys(m.prices).sort()).toEqual(["AAPL", "NEWCO"]);
    expect([mayPick(m, "NEWCO", "2023-05-31"), mayPick(m, "NEWCO", "2023-06-01"), mayPick(m, "GONE", "2020-01-02")]).toEqual([false, true, true]);
  });
  it("shows quotes next to stored closes, in one currency, and flags what stopped trading", async () => {
    await prices("USDILS=X", 400, () => 0); await prices("TEVA.TA", 400, () => 0.001); await prices("MSFT", 400, () => 0, 60); await prices("SPY", 400, () => 0.001);
    const at = Math.floor(Date.now() / 1000), asked: string[] = [];
    const r = await refreshQuotes(async (s) => { asked.push(...s); return { errors: [], quotes: { AAPL: { price: 200, day: 2, at, cap: 3e12, volume: 5 }, "TEVA.TA": { price: 5000, day: -1, at, cap: 4e11 }, "USDILS=X": { price: 4, at }, MSFT: { price: 90, at: at - 60 * 86400 }, "SI=F": { price: 30, day: 1, at }, BAD: { price: 0 } } }; });
    expect(r).toMatchObject({ got: 5 }); expect(asked).toEqual(expect.arrayContaining(["^NDX", "SLV", "CL=F", "AAPL"])); expect(asked).not.toContain("ZZ1");
    forgetTable(); const t = await marketTable(), row = (s: string) => t.rows.find((x) => x.symbol === s)!;
    expect(row("AAPL")).toMatchObject({ price: 200, day: 0.02, cap: 3e12, index: ["sp500"], stale: false, live: true, viewOnly: false });
    expect(row("TEVA.TA")).toMatchObject({ cap: 1e11, index: ["il"] }); expect(row("TEVA.TA").month).toBeCloseTo(1.001 ** 21 * 0.99 - 1, 3);
    expect(row("MSFT")).toMatchObject({ stale: true, live: false, week: null, viewOnly: true }); expect(row("ZZ1")).toBeUndefined();
    expect(row("SLV").viewOnly).toBe(true); expect(t.series.find((s) => s.symbol === "SI=F")).toMatchObject({ price: 30, fund: "SLV", group: "commodity" });
  });
  it("asks for view-only funds and index series too, and for former members last", async () => {
    await q(`UPDATE assets SET active = TRUE WHERE symbol = 'GONE'`); await q(`DELETE FROM price_fetch_log`);
    const queue = await refreshQueue(); expect(queue).toEqual(expect.arrayContaining(["USO", "^NDX", "HG=F"])); expect(queue.indexOf("GONE")).toBeGreaterThan(queue.indexOf("ZZ5"));
  });
});

describe("a stock can be bought only while it is in an index", () => {
  const m = syntheticMatrix(6), pool = buildDefaultPool(), spec = pool.find((s) => s.family === "momentum" && s.params.scope === "all")!, join = m.dates[1000], leave = m.dates[1200];
  it("in every month of a backtest", () => {
    const held = (r: any) => (r.symbols as string[]).filter((_, i) => r.base[i] > 0), free = buildSchedule(m, spec, 300, pool).rebalances, star = [...new Set(free.flatMap(held))].filter((s) => m.assets[s].kind === "stock");
    expect(star.length).toBeGreaterThan(3);
    const members = Object.fromEntries(star.map((s) => [s, [[join, leave] as [string, string | null]]])), bound = buildSchedule({ ...m, members }, spec, 300, pool).rebalances;
    for (const r of bound) for (const s of held(r)) if (members[s]) { expect(m.dates[r.index] >= join).toBe(true); expect(m.dates[r.index] < leave).toBe(true); }
    expect(bound.some((r) => held(r).some((s) => members[s]))).toBe(true);
  });
});

it("compares strategies on the learning years only", () => {
  const p = (totalReturn: number, years: number) => ({ totalReturn, years, cagr: 0 }) as any;
  expect(learnedCagr({ train: p(0.21, 1), validation: p(0, 1), full: { cagr: 9 } as any })).toBeCloseTo(0.1, 6);
});

describe("search", () => {
  const list = [["GLD", "Gold"], ["GS", "Goldman Sachs"], ["SLV", "Silver"], ["USO", "Oil (WTI)"], ["XOM", "Exxon Mobil"], ["XLE", "Energy Select"], ["DELL", "Dell Technologies"], ["LUMI.TA", "Bank Leumi"], ["WDC", "Western Digital"], ["GLW", "Corning"], ["KGC", "Marigold Mines"]].map(([symbol, name]) => ({ symbol, name }));
  const find = (t: string) => search(list, t).map((x) => x.symbol);
  it("knows commodities by name and matches only the start of words", () => {
    expect(find("silver")).toEqual(["SLV"]); expect(find("oil")).toEqual(["USO", "XLE"]); expect(find("gold")).toEqual(["GLD", "GS"]); expect(find("uso")[0]).toBe("USO"); expect(find("lumi")[0]).toBe("LUMI.TA"); expect(find("dig")).toEqual(["WDC"]); expect(find("qqqq")).toEqual([]);
  });
});
