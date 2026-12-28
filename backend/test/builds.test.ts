import { afterAll, beforeAll, describe, expect, it } from "vitest";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || "postgres://trader:trader@localhost/trading_test";
import express from "express";
import type { AddressInfo } from "node:net";
import { closeDb, getPool, migrate, q, q1 } from "../src/db.js";
import { setProviders } from "../src/data/providers.js";
import { seedUniverse } from "../src/data/universe.js";
import { addDays, refreshPrices, today } from "../src/data/prices.js";
import { engine } from "../src/routes/engine.js";
import { seedBuilds } from "../src/engine/builds.js";
import { getProfile, rebalancePaper } from "../src/engine/learning.js";
import { entryFrom, headlineFor, logRatings } from "../src/engine/ratings.js";
import { firmName, ratingOf, readHeadline } from "../src/engine/headlines.js";
import { sameScenarios } from "../src/engine/scenarios.js";
import { listPicks, removePick } from "../src/engine/ideas.js";
import { createPortfolio } from "../src/engine/portfolios.js";
import { follow } from "../src/engine/switching.js";
import { fakeProvider, SMALL } from "./fixtures.js";

let url = "", server: any;
const api = async (path: string, method = "GET", body?: unknown) => { const r = await fetch(`${url}/api/${path}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }); return { http: r.status, ...(await r.json() as any) }; };
const learn = new Date().getUTCFullYear() - 4, form = { riskLevel: 8, horizonDays: 182, learnUntilYear: learn, mix: { us: 0, il: 100, world: 0 }, maxStock: 0.05, capital: { usd: 5000, ils: 0 }, committee: false, wait: true };

beforeAll(async () => {
  await getPool().query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;"); await migrate(); await seedUniverse();
  await q(`UPDATE assets SET active = FALSE WHERE NOT symbol = ANY($1)`, [[...SMALL]]);
  setProviders([fakeProvider() as any]); await refreshPrices((await q<{ symbol: string }>(`SELECT symbol FROM assets WHERE active`)).map((x) => x.symbol));
  const app = express(); app.use(express.json()); app.use(engine); await new Promise<void>((r) => { server = app.listen(0, "127.0.0.1", () => r()); }); url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 120_000);
afterAll(async () => { server?.close(); await closeDb(); });

describe("build runs", () => {
  let run = 0;
  it("a backtest is kept with its settings and result, and leaves the nightly settings alone", async () => {
    const before = await getProfile(), r = await api("optimize", "POST", { ...form, family: "momentum" });
    expect(r.job.error).toBeUndefined(); expect(r.job.state).toBe("done"); run = r.job.result.id; expect(run).toBeGreaterThan(0);
    expect(await getProfile()).toEqual(before);
    const list = await api("build"); expect(list.nightly.riskLevel).toBe(before.riskLevel); expect(list.score).toMatchObject({ early: 0.4, late: 0.6, uneven: 0.25 });
    expect(list.runs[0]).toMatchObject({ id: run, tracked: false, settings: { riskLevel: 8, learnUntilYear: learn, maxStock: 0.05, pick: "f:momentum", capital: { usd: 5000, ils: 0 }, mix: { us: 0, il: 1, world: 0 } } }); expect(list.runs[0].top.from > `${learn}-12-31`).toBe(true);
  }, 120_000);
  it("opens again with one consistent order, and only Israel means only Israel", async () => {
    const b = await api(`build/${run}`); expect(b.options[0].place).toBe(1);
    expect(b.ranking.map((x: any) => x.score)).toEqual(b.ranking.map((x: any) => x.score).sort((x: number, y: number) => y - x));
    for (const o of b.options) expect(b.ranking.find((x: any) => x.place === o.place)).toMatchObject({ key: o.key, score: o.score });
    const kind = Object.fromEntries((await q<any>(`SELECT symbol, market, asset_class FROM assets`)).map((a) => [a.symbol, a]));
    for (const o of b.options) for (const s of Object.keys(o.weights)) if (["equity", "reit"].includes(kind[s].asset_class)) expect(kind[s].market === "IL" || s === "EIS", s).toBe(true);
    expect((await api("build/999999")).http).toBe(404);
  });
  it("tracks any option once, with the money and horizon of that run", async () => {
    const a = await api(`build/${run}/track`, "POST", { place: 1 }); expect(a.http).toBe(201); expect((await api(`build/${run}/track`, "POST", { place: 1 })).id).toBe(a.id);
    const other = (await api(`build/${run}`)).options[1]?.place; expect(other).toBeGreaterThan(1);
    const c = await api(`build/${run}/track`, "POST", { place: other }); expect(c.id).not.toBe(a.id);
    expect(await q1<any>(`SELECT horizon_days, capital_usd::float8 AS usd FROM portfolio_targets WHERE id = $1`, [c.id])).toEqual({ horizon_days: 182, usd: 5000 });
    const b = await api(`build/${run}`); expect(b.tracked).toEqual({ "1": a.id, [String(other)]: c.id });
    await api(`portfolios/${a.id}`, "DELETE"); expect((await api(`build/${run}`)).tracked).toEqual({ [String(other)]: c.id });
    expect((await api(`build/${run}/track`, "POST", { place: 1 })).id).not.toBe(a.id);   // deleted by the investor, so tracking starts again
    expect((await api(`build/${run}/track`, "POST", { place: 77 })).http).toBe(404);
  });
  it("reuses a recent search under the same limits, even when it is not the last one", async () => {
    const put = (id: string, p: object, hours: number, ranking: unknown = [], params = { ...p, method: 2 }) => q(`INSERT INTO runs (kind, status, params, summary, started_at, finished_at) VALUES ('scenarios', 'done', $1, $2, now(), now() - make_interval(hours => $3))`, [JSON.stringify(params), JSON.stringify({ tag: id, levels: [{ ranking }] }), hours]);
    const a = { horizonDays: 182, learnUntil: "2022-12-31", mix: { us: 0.3, il: 0.45, world: 0.25 }, maxStock: 0.08 }, b = { ...a, mix: { us: 0, il: 1, world: 0 } }, none = { horizonDays: 90, learnUntil: null, mix: null, maxStock: 0.08 };
    await put("old", none, 30); await put("a", a, 3); await put("b", b, 1);
    expect(await sameScenarios(a)).toMatchObject({ tag: "a" }); expect(await sameScenarios(b)).toMatchObject({ tag: "b" }); expect(await sameScenarios(none)).toBeNull(); expect(await sameScenarios({ ...a, maxStock: 0.05 })).toBeNull();
    await q(`DELETE FROM runs WHERE summary ? 'tag'`);
  });
  it("keeps the form as a draft", async () => {
    expect((await api("build")).draft).toBeNull(); expect((await api("build/draft", "PUT", { riskLevel: 3 })).ok).toBe(true); expect((await api("build")).draft.value).toEqual({ riskLevel: 3 });
    expect((await api("build/draft", "PUT", { x: "a".repeat(5000) })).http).toBe(400);
  });
  it("says what new nightly settings would move before they are used", async () => {
    const id = (await api(`build/${run}`)).tracked["1"], row = await q1<any>(`SELECT weights FROM portfolio_targets WHERE id = $1`, [id]); await rebalancePaper(id, row.weights, 5000);
    const see = (plan: any) => api("autopilot/preview", "POST", { plan });
    // the first option's own row carries the full selection, so following it makes its settings the ones in use
    await q(`UPDATE build_runs SET tracked = '{}'`); const first = (await q1<any>(`SELECT target_id FROM build_runs WHERE id = $1`, [run]))!.target_id; await q(`UPDATE portfolio_targets SET deleted_at = NULL WHERE id = $1`, [first]); await follow(first);
    await api("profile", "PUT", form); const same = await see(form); expect(same.changes).toEqual([]); expect(same.turnover).toBeLessThan(0.001);
    const p = await see({ ...form, mix: { us: 100, il: 0, world: 0 } }); expect(p.changes.length).toBe(1); expect(p.turnover).toBeGreaterThan(0.1); expect(p.costUsd).toBeGreaterThan(0);
  });
  it("brings in backtests from before runs were kept, once", async () => {
    await q(`DELETE FROM build_runs`); await seedBuilds(); const n = (await api("build")).runs; expect(n.length).toBe(1); expect(n[0].top.name).toMatch(/Momentum/); await seedBuilds(); expect((await api("build")).runs.length).toBe(1);
    const b = await api(`build/${n[0].id}`); expect(b.options[0].weights).toBeTruthy(); expect(b.ranking).toBeUndefined();
  });
});

describe("analyst log", () => {
  it("reads the firms' words, and does not guess unknown ones", () => {
    for (const [w, r] of [["Strong Buy", "buy"], ["Sector Outperform", "buy"], ["Overweight", "buy"], ["Above Average", "buy"], ["Equal-Weight", "hold"], ["Market Perform", "hold"], ["In-Line", "hold"], ["Underperform", "sell"], ["Sector Underperform", "sell"], ["Underweight", "sell"], ["Below Average", "sell"], ["Not Rated", null], ["", null]] as const) expect(ratingOf(w), w).toBe(r);
    expect(entryFrom("2026-12-07 15:59:39")).toBe("2026-12-07"); expect(entryFrom("2026-12-07 21:30:00")).toBe("2026-12-08");
    const news = [{ title: "BofA lifts Dell target", url: "https://n/1", day: "2026-12-08" }]; expect(firmName("B of A Securities")).toBe("Bank of America"); expect(firmName("JP Morgan")).toBe("JPMorgan"); expect(firmName("Evercore ISI Group")).toBe("Evercore ISI"); expect(firmName("Some New Firm")).toBe("Some New Firm"); expect(headlineFor("Bank of America", "2026-12-07", news)).toBe("https://n/1"); expect(headlineFor("Mizuho", "2026-12-07", news)).toBeNull(); expect(headlineFor("Bank of America", "2026-11-01", news)).toBeNull();
  });
  it("reads ratings only from headlines that say them plainly", () => {
    const h = (t: string, s = "FISV", n = "Fiserv Inc") => readHeadline(t, s, n);
    expect(h("Truist Securities maintains Fiserv at Hold, lowers price target to $53 from $65 - TradingView")).toEqual({ firm: "Truist", grade: "Hold", rating: "hold", action: "same", target: 53, before: 65 });
    expect(h("BMO Capital initiates ConAgra stock coverage with Market Perform rating - Investing.com", "CAG", "Conagra Brands")).toMatchObject({ firm: "BMO Capital", rating: "hold", action: "new" });
    expect(h("TD Cowen maintains Buy on Teva, raises price target to $57 - scanx.trade", "TEVA.TA", "Teva Pharmaceutical")).toMatchObject({ firm: "TD Cowen", rating: "buy", target: 57 });
    expect(h("Bank of America Securities Keeps Their Buy Rating on Vistra Corp (VST) - The Globe and Mail", "VST", "Vistra Corp")).toMatchObject({ firm: "Bank of America", rating: "buy" });
    expect(h("Fiserv upgraded from Hold to Buy at Jefferies")).toMatchObject({ rating: "buy", action: "up" });
    expect(h("Fiserv (NASDAQ:FISV) Given New $1,188.00 Price Target at Stephens - MarketBeat")).toMatchObject({ rating: null, target: 1188 });
    for (const t of ["Fiserv Inc. stock outperforms competitors on strong trading day - MarketWatch", "Wells Fargo Keeps Their Hold Rating on Visa (V)", "Bank of America resets Fiserv stock price target after earnings", "Goldman Sachs and Citi raise Fiserv price target to $80",
      "Top analyst calls: Goldman Sachs upgrades Fiserv to Buy", "Fiserv downgraded to Sell at Unknown Research", "Fiserv: The Comeback Is Real (Rating Upgrade) - Seeking Alpha"]) expect(h(t), t).toBeNull();
    expect(readHeadline("Goldman Sachs price target raised to $900 at Citi", "GS", "Goldman Sachs Group")).toBeNull();
  });
  it("logs each rating once with its entry price, scores a sell the other way round, and says what has no source", async () => {
    await q(`DELETE FROM portfolio_targets`); await createPortfolio({ weights: { NVDA: 0.4, AAPL: 0.2, "LUMI.TA": 0.2, SPY: 0.2 } });
    const day = addDays(today(), -20), row = (firm: string, to: string, extra = {}) => ({ at: `${day} 14:00:00`, firm, to, from: "", action: "main", target: 100, before: 90, ...extra }); let asked: string[] = [];
    const source = async (symbols: string[]) => { asked = symbols; return { data: { NVDA: [row("Mizuho", "Outperform"), row("Needham", "Sell", { action: "down" }), row("Citigroup", "Neutral")] }, none: ["AAPL"], failed: {} }; };
    const s = await logRatings(source); expect(asked).toEqual(["AAPL", "NVDA"]); expect(s).toMatchObject({ ok: true, asked: 2, covered: 1, added: 3, none: ["AAPL", "LUMI.TA"] });
    expect((await logRatings(source)).added).toBe(0);
    const d = await listPicks(), by = (f: string) => d.picks.find((p) => p.firm === f)!, a = (f: string) => d.analysts.find((x) => x.firm === f)!;
    expect(by("Mizuho")).toMatchObject({ auto: true, rating: "buy", grade: "Outperform", action: "same", target: 100, targetBefore: 90 }); expect(by("Mizuho").entryPrice).toBeGreaterThan(0); expect(by("Mizuho").checkpoints.map((c) => c.months)).toEqual([3, 6, 12, 36]); expect(by("Mizuho").url).toContain("finance.yahoo.com/quote/NVDA");
    expect(a("Mizuho").now.excess! + a("Needham").now.excess!).toBeCloseTo(0, 9); expect(a("Mizuho").now.hits + a("Needham").now.hits).toBe(1); expect(a("Citigroup").now.of).toBe(0);
    // a headline fills a gap of Yahoo, but not twice for one opinion, and never for a company it does not name
    const story = (id: string, title: string, at: string, symbol = "NVDA") => q(`INSERT INTO signals (symbol, source, score, confidence, model, title, url, item_hash, published) VALUES ($1, 'news', 0, 0, 'none', $2, $3, $4, $5)`, [symbol, title, `https://news/${id}`, id, at]);
    await story("a", "Citi reiterates Neutral on NVIDIA stock - X", `${addDays(day, 1)}T12:00:00Z`); await story("b", "Barclays upgrades NVIDIA to Overweight, price target to $250 from $200 - X", `${addDays(day, 5)}T21:30:00Z`); await story("c", "Barclays upgrades NVIDIA to Overweight - Y", `${addDays(day, 6)}T09:00:00Z`); await story("d", "UBS downgrades Tesla to Sell - Y", `${addDays(day, 6)}T09:00:00Z`);
    expect(await logRatings(source)).toMatchObject({ added: 1, fromNews: 1 }); const n = (await listPicks()).picks.find((p) => p.firm === "Barclays")!; expect(n).toMatchObject({ rating: "buy", action: "up", target: 250, targetBefore: 200, url: "https://news/b" }); expect(n.entryDate! > addDays(day, 5)).toBe(true);
    await removePick(by("Mizuho").id); expect((await logRatings(source)).added).toBe(0);   // removed by hand stays removed
  });
  it("reports a source that does not answer, and keeps what was logged", async () => {
    const s = await logRatings(async () => { throw new Error("Too Many Requests"); }); expect(s).toMatchObject({ ok: false, error: "Too Many Requests" });
    const d = await api("picks"); expect(d.feed.ok).toBe(false); expect(d.picks.length).toBe(3);
  });
});
