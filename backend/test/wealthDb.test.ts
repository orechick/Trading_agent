import { afterAll, beforeAll, expect, it, vi } from "vitest";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || "postgres://trader:trader@localhost/trading_test";
process.env.BRIDGE_TOKEN = "test-bridge";
import express from "express";
import type { AddressInfo } from "node:net";
import { closeDb, getPool, migrate, q, q1, setSetting } from "../src/db.js";
import { seedUniverse } from "../src/data/universe.js";
import { engine } from "../src/routes/engine.js";
import { eraseWealth } from "../src/wealth/store.js";
import { saveWealthSettings, wealthAlerts, wealthRule, wealthView } from "../src/wealth/view.js";
import { ibiDoc, rsuDoc, worthDoc } from "./wealthFixtures.js";

const day = "2026-12-24"; let url = "", server: any;
const post = async (body: unknown, opt: { token?: string; q?: string } = {}) => { const r = await fetch(`${url}/api/bridge/wealth${opt.q ?? ""}`, { method: "POST", headers: { "content-type": "application/json", "x-hub-token": opt.token ?? "test-bridge" }, body: typeof body === "string" ? body : JSON.stringify(body) }); return { http: r.status, body: await r.json() as any }; };
const flat = (s: string, price: number) => q(`INSERT INTO price_blocks (symbol, year, days, closes, source) SELECT $1, extract(year FROM d), array_agg((d::date - DATE '2000-01-01')::smallint ORDER BY d), array_agg($2::float8 ORDER BY d), 'test' FROM generate_series(DATE '2023-01-01', DATE '2026-12-24', interval '1 day') d GROUP BY 2`, [s, price]);

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${day}T12:00:00Z`) });
  await getPool().query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;"); expect(await migrate()).toBe(true); await seedUniverse();
  await flat("ISRG", 100); await flat("AMAT", 200); await flat("USDILS=X", 4);
  const app = express(); app.use(engine); await new Promise<void>((r) => { server = app.listen(0, "127.0.0.1", () => r()); }); url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { server?.close(); vi.useRealTimers(); await closeDb(); });

it("shows an empty state, and no rule, before anything arrives", async () => { expect(await wealthRule(day)).toBeNull(); expect((await wealthView({ riskLevel: 7 }, day)).ready).toBe(false); });

it("takes deliveries only with the token, and stores nothing it refuses", async () => {
  expect((await post(rsuDoc(), { token: "wrong" })).http).toBe(401);
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const broken = await post('{"dataset": "rsu", "secretNumber": 98765'); expect(broken.http).toBe(400); expect(JSON.stringify(broken.body)).not.toContain("98765");
  const bad = rsuDoc(); bad.data.positions[0].sharesHeld = 1; const r = await post(bad); expect(r.http).toBe(422); expect(r.body.problems[0].path).toBe("data.positions[0].sharesHeld");
  expect((await post(rsuDoc(), { q: "?dryRun=1" })).body).toMatchObject({ status: "valid", dataset: "rsu", current: true });
  expect((await post("[" + "1,".repeat(1_100_000) + "1]")).http).toBe(413);
  expect((await q(`SELECT 1 FROM wealth_documents`)).length).toBe(0); expect(JSON.stringify(log.mock.calls)).not.toContain("98765"); log.mockRestore();
});

it("saves, repeats, corrects and orders deliveries", async () => {
  expect((await post(rsuDoc())).body.status).toBe("saved"); expect((await post(rsuDoc())).body.status).toBe("exists");
  const fixed = rsuDoc(); fixed.data.grants[2].vests[0].fmvUsd = 151; expect((await post(fixed)).body.status).toBe("replaced"); expect((await post(rsuDoc())).body.status).toBe("replaced");
  const old = rsuDoc("2026-12-20"); expect((await post(old)).body).toMatchObject({ status: "saved", current: false });
  expect((await post(ibiDoc())).body.status).toBe("saved"); expect((await post(worthDoc())).body.status).toBe("saved");
  const less = rsuDoc("2026-12-25"); less.data.grants = less.data.grants.slice(0, 2); less.data.positions = less.data.positions.slice(0, 1);
  const odd = await post(less, { q: "?dryRun=1" }); expect(odd.body.warnings.map((w: any) => w.problem).join()).toContain("full picture");
  const s = await (await fetch(`${url}/api/bridge/wealth`, { headers: { "x-hub-token": "test-bridge" } })).json() as any;
  expect(s.datasets.map((d: any) => [d.dataset, d.asOf, d.late])).toEqual([["rsu", day, false], ["ibi", day, false], ["networth", "2026-12-01", false]]);
  expect(JSON.stringify(s)).not.toMatch(/2000000|400000|sharesHeld":/);
  expect((await fetch(`${url}/api/bridge/wealth/schema`, { headers: { "x-hub-token": "test-bridge" } })).status).toBe(200); expect((await fetch(`${url}/api/bridge/wealth/schema`)).status).toBe(401);
});

it("adds up total wealth once, with the detailed accounts in place of their single line", async () => {
  const v: any = await wealthView({ riskLevel: 7 }, day), o = v.overview;
  expect(o.total).toBeCloseTo(2_000_000 + 300_000 + 100_000 + 116_000 + 100_000 + 50_000, 4); expect(o.netWorth).toBeCloseTo(1_766_000, 4); expect(o.financial).toBeCloseTo(666_000, 4);
  for (const [k, x] of Object.entries({ employer: 116_000, shares: 229_000, safe: 221_000, unknown: 100_000, property: 2_000_000 })) expect(o.buckets[k], k).toBeCloseTo(x, 4);
});

it("prices every lot and finds the cheapest way back under the limit", async () => {
  const r = (await wealthView({ riskLevel: 7 }, day) as any).rsu, lot = (g: string, v = "1") => r.lots.find((l: any) => l.grantId === g && l.vestId === v);
  expect(lot("A-2023").rateNow).toBeCloseTo((240 * 0.35 + 160 * 0.25) / 400, 6); expect(lot("A-2023").waiting).toBe(false);
  expect(lot("A-2025")).toMatchObject({ waiting: true, longFrom: "2027-08-20" }); expect(lot("A-2025").taxNow).toBeCloseTo(12_600, 4); expect(lot("A-2025").waitSaves).toBeCloseTo(360, 4);
  expect(lot("B-2024").taxNow).toBeCloseTo(1500, 4);
  const isrg = r.companies.find((c: any) => c.symbol === "ISRG"); expect(isrg.share).toBeCloseTo(92_000 / 666_000, 6);
  // 92,000 is 25,400 above a tenth of 666,000, which is 64 shares at 400 each
  expect(r.steps).toHaveLength(1); expect(r.steps[0]).toMatchObject({ when: "now", symbol: "ISRG", grantId: "A-2023", shares: 64, why: "lowest_tax" }); expect(r.steps[0].taxIls).toBeCloseTo(64 * 124, 4); expect(r.notPlaced).toBe(0);
});

it("uses older shares first and gives the date for the rest", async () => {
  await saveWealthSettings({ limit: 0.04 }); const r = (await wealthView({ riskLevel: 7 }, day) as any).rsu, s = r.steps.filter((x: any) => x.symbol === "ISRG");
  expect(s.map((x: any) => [x.when, x.grantId, x.shares])).toEqual([["now", "A-2023", 100], ["now", "A-2023", 40], ["2027-08-20", "A-2025", 24]]);
  expect(s.reduce((a: number, x: any) => a + x.shares, 0)).toBe(Math.ceil((92_000 - 26_640) / 400)); await saveWealthSettings({ limit: 0.1 });
});

it("prepares the annual return and the losses worth taking", async () => {
  const v: any = await wealthView({ riskLevel: 7 }, day), y = (n: number) => v.returns.find((x: any) => x.year === n);
  expect(y(2026)).toMatchObject({ gains: 16_000, losses: 2000, income: 1000, taxable: 11_000, due: 2750, withheld: 3650, balance: 900, surtax: 0 }); expect(y(2026).shareSales).toMatchObject({ salary: 4800, capital: 4000 });
  expect(y(2025)).toMatchObject({ taxable: 0, balance: 250, carriedOut: 4000 });
  expect(v.ibi.losses.map((l: any) => [l.name, Math.round(l.gainIls), Math.round(l.saves), Math.round(l.usedNow)])).toEqual([["S&P 500 fund", -7000, 1750, 7000], ["Mixed fund", -4000, 750, 3000]]);
});

it("keeps a company out of the picks while it is above the limit, and stops when told to", async () => {
  expect(await wealthRule(day)).toEqual({ avoid: ["ISRG"] }); await saveWealthSettings({ limit: 0.03 }); expect(await wealthRule(day)).toEqual({ avoid: ["AMAT", "ISRG"] });
  await saveWealthSettings({ use: false }); expect(await wealthRule(day)).toBeNull(); await setSetting("wealth", {}); expect(await wealthRule("2027-06-01")).toBeNull();
});

it("tells about a lot that became long-term and about late data, without amounts", async () => {
  const a = await wealthAlerts("2027-08-22"); expect(a.map((x) => x.kind)).toContain("tax"); expect(a.filter((x) => x.kind === "tax")).toHaveLength(1); expect(JSON.stringify(a)).not.toMatch(/₪|\d{4,}(?!-)/);
  expect(await wealthAlerts(day)).toEqual([]);
});

it("still works with only one data set, and erases everything on request", async () => {
  await q(`DELETE FROM wealth_documents WHERE dataset <> 'rsu'`); const v: any = await wealthView({ riskLevel: 7 }, day);
  expect(v.ruleOff).toBe("no_networth"); expect(v.salary).toBe("assumed"); expect(v.rsu.steps).toEqual([]); expect(v.overview.netWorth).toBeNull();
  // without a known salary the highest bracket and the surtax are assumed: 60 of 100 at 50%, 40 at 28%
  expect(v.rsu.lots.find((l: any) => l.grantId === "A-2023").rateNow).toBeCloseTo(0.6 * 0.5 + 0.4 * 0.28, 6);
  expect((await eraseWealth()).erased).toBe(2); expect((await q1<any>(`SELECT count(*)::int AS n FROM wealth_documents`))!.n).toBe(0);
});
