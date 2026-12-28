import { afterAll, beforeAll, expect, it, vi } from "vitest";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || "postgres://trader:trader@localhost/trading_test";
import { closeDb, getPool, migrate, q } from "../src/db.js";
import { loadMatrix } from "../src/data/prices.js";
import { seedUniverse } from "../src/data/universe.js";
import { inbox } from "../src/engine/inbox.js";
import { race, trackedSymbols } from "../src/engine/valuation.js";
import { followSecurities, gapOf } from "../src/wealth/account.js";
import { receive } from "../src/wealth/store.js";
import { accountView, wealthView } from "../src/wealth/view.js";

// invented figures
const day = "2026-12-24";
const px = (s: string, f: (d: string) => number) => { const days: number[] = [], closes: number[] = []; for (let t = Date.UTC(2026, 10, 2); t <= Date.UTC(2026, 11, 23); t += 86400_000) { const d = new Date(t); if (d.getUTCDay() % 6 === 0) continue; days.push((t - Date.UTC(2000, 0, 1)) / 86400_000); closes.push(f(d.toISOString().slice(0, 10))); }
  return q(`INSERT INTO price_blocks (symbol, year, days, closes, source) VALUES ($1, 2026, $2::smallint[], $3::float8[], 'test')`, [s, days, closes]); };
const doc = (asOf: string, data: object, complete = false): any => ({ schemaVersion: 1, dataset: "ibi", asOf, deliveryId: `t-${asOf}`, source: { name: "Statement", retrievedAt: `${asOf}T08:00:00Z` }, verified: { by: "Muse", at: `${asOf}T08:00:00Z`, checks: [] }, complete, data });
const fund = (quantity: number, marketValueIls: number, x: object = {}) => ({ securityId: null, symbol: "XSD", name: "Chip fund", kind: "etf", currency: "USD", quantity, costBasis: quantity * 150, costBasisIls: null, marketValueIls, marketValue: marketValueIls / 4, equityShare: 1, region: "us", ...x });
const first = (x: object = {}) => ({ positions: [fund(10, 4000)], cash: [{ currency: "ILS", amountIls: 2000 }, { currency: "USD", amountIls: 400, amount: 100 }], totalValueIls: 10_000, taxYears: [], realized: [{ year: 2026, currency: "USD", through: "2026-12-18", net: 2000, gains: 3000, losses: 1000, note: null }, { year: 2025, currency: "USD", through: "2025-12-31", net: -5000, gains: null, losses: null, note: "One large sale" }], ...x });

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${day}T12:00:00Z`) });
  await getPool().query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;"); expect(await migrate()).toBe(true); await seedUniverse();
  await px("USDILS=X", () => 4); await px("SPY", (d) => (d < "2026-12-21" ? 500 : 505)); await px("XSD", (d) => (d < "2026-12-21" ? 100 : d < "2026-12-23" ? 110 : 121));
});
afterAll(async () => { vi.useRealTimers(); await closeDb(); });

it("shows nothing before a delivery", async () => { expect(await accountView(day)).toBeNull(); });

it("refuses results that disagree with themselves, and warns when the total has no holdings behind it", async () => {
  const bad = first(); 
  (bad.realized[0] as any).net = 1500; const r: any = await receive(doc("2026-12-18", bad)); expect(r.http).toBe(422); expect(r.body.problems[0].path).toBe("data.realized[0].net");
  expect((await receive(doc("2026-12-18", first(), true))).http).toBe(422);
  const ok: any = await receive(doc("2026-12-18", first())); expect(ok.http).toBe(200); expect(ok.body.warnings.map((w: any) => w.path)).toContain("data.totalValueIls");
});

it("follows a security it did not know, but never picks it", async () => {
  expect(await followSecurities(first() as any)).toEqual(["XSD"]); expect(await followSecurities(first() as any)).toEqual([]);
  expect((await loadMatrix()).prices.XSD).toBeUndefined(); expect(await trackedSymbols()).not.toContain("XSD");
});

it("values the account with today's prices and says what is not listed", async () => {
  const a = (await accountView(day))!;
  expect(a.valueIls).toBeCloseTo(4840 + 2400 + 3600, 6); expect(a.gapIls).toBeCloseTo(3600, 6); expect(a.listedIls).toBeCloseTo(7240, 6); expect(a.reportedIls).toBe(10_000); expect(a.complete).toBe(false);
  expect(a.positions[0]).toMatchObject({ symbol: "XSD", quantity: 10, cost: 1500, live: true, priceDate: "2026-12-23" }); expect(a.positions[0].value).toBeCloseTo(1210, 6); expect(a.positions[0].gain).toBeCloseTo(-290, 6);
  expect(a.since).toMatchObject({ start: "2026-12-18", days: 3 }); expect(a.since.ret).toBeCloseTo(1810 / 1600 - 1, 8); expect(a.since.spy).toBeCloseTo(0.01, 8);
  expect(a.saving).toMatchObject({ symbols: ["XSD"], year: 2026 }); expect(a.saving!.savesIls).toBeCloseTo(290 * 0.25 * 4, 6);
});

it("shows the same money in Wealth, and works out no tax from broker figures", async () => {
  const v: any = await wealthView({ riskLevel: 5 }, day), o = v.overview;
  expect(o.total).toBeCloseTo(v.account.valueIls, 6); expect(Object.values(o.buckets as Record<string, number>).reduce((x, y) => x + y, 0)).toBeCloseTo(o.total, 6); expect(o.buckets.unknown).toBeCloseTo(3600, 6);
  expect(v.returns.map((r: any) => [r.year, r.known, r.shownLoss])).toEqual([[2026, false, false], [2025, false, true]]);
});

it("asks about the gap and about the loss that still counts this year", async () => {
  const n = await inbox(day); expect(n.find((x) => x.id === "ibi-gap-2026-12-18")?.detail).toContain("₪3,600 more"); expect(n.find((x) => x.id === "loss-2026")?.detail).toContain("₪290");
});

it("runs in the comparison with SPY as growth, without amounts", async () => {
  const r = await race(), s = r.series.find((x: any) => x.name.startsWith("IBI"))!; expect(s.ret).toBeCloseTo(0.13125, 8); expect(s.gap).toBeCloseTo(0.12125, 8); expect(s.points[0]).toBeCloseTo(100, 8); expect(s.points).toHaveLength(r.dates.length);
});

it("does not count money that was paid in as a gain", async () => {
  await receive(doc("2026-12-22", { ...first(), positions: [fund(20, 8800)], cash: [], totalValueIls: 8800 }));
  const a = (await accountView(day))!; expect(a.gapIls).toBe(0); expect(a.valueIls).toBeCloseTo(20 * 121 * 4, 6); expect(a.since.start).toBe("2026-12-18"); expect(a.since.ret).toBeCloseTo((1700 / 1600) * 1.1 - 1, 8);
});

it("keeps the statement's value when a price does not match it", async () => {
  await receive(doc("2026-12-23", { ...first(), positions: [fund(10, 48_400)], cash: [], totalValueIls: 48_400 }));
  const a = (await accountView(day))!; expect(a.positions[0]).toMatchObject({ live: false, valueIls: 48_400, priceDate: "2026-12-23" }); expect(gapOf({ positions: [], cash: [], totalValueIls: 3, taxYears: [] })).toBe(0);
});
