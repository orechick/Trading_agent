import { afterAll, beforeAll, describe, expect, it } from "vitest";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || "postgres://trader:trader@localhost/trading_test";
process.env.BRIDGE_TOKEN = "test-bridge";
import express from "express";
import type { AddressInfo } from "node:net";
import { closeDb, getPool, migrate, q, q1, setSetting } from "../src/db.js";
import { addDays, refreshPrices, today } from "../src/data/prices.js";
import { setProviders } from "../src/data/providers.js";
import { seedUniverse } from "../src/data/universe.js";
import { askOwner } from "../src/engine/autopilot.js";
import { getProfile, paperState, rebalancePaper } from "../src/engine/learning.js";
import { Pace } from "../src/engine/pace.js";
import { createPortfolio } from "../src/engine/portfolios.js";
import { deliverReview, openReview } from "../src/engine/reviews.js";
import { applyOwner, applyRules, ownerWith, type Rule } from "../src/engine/rules.js";
import { decideSwitch, follow, followed, type SwitchInput } from "../src/engine/switching.js";
import { engine } from "../src/routes/engine.js";
import { fakeProvider, SMALL } from "./fixtures.js";

let url = "", server: any;
const api = async (path: string, method = "GET", body?: unknown) => { const r = await fetch(`${url}/api/${path}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }); return { http: r.status, ...((await r.json()) as any) }; };
const rule = (subject: string, kind: Rule["kind"], value: number | null = null): Rule => ({ id: 1, subject, kind, value, reason: null, until: null, createdAt: "" });
const total = (w: Record<string, number>) => Object.values(w).reduce((a, b) => a + b, 0);
const system = async (weights: Record<string, number>, key: string, origin = "daily") => (await q1<{ id: number }>(`INSERT INTO portfolio_targets (risk_level, horizon_days, capital_usd, strategy_key, weights, base_weights, metrics, forecast, explain, origin) VALUES (5, 365, 10000, $1, $2, $2, '{}', '{}', $3, $4) RETURNING id`, [key, JSON.stringify(weights), JSON.stringify({ strategy: { key, name: key, family: "momentum" }, selection: { learnUntil: "2020-12-31", mix: { us: 0.65, il: 0.2, world: 0.15 }, maxStock: 0.08 } }), origin]))!.id;
const START = { AAPL: 0.08, NVDA: 0.08, SPY: 0.24, EIS: 0.1, BND: 0.5 }; let key = "", first = 0;

beforeAll(async () => {
  await getPool().query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;"); await migrate(); await seedUniverse();
  await q(`UPDATE assets SET active = FALSE WHERE NOT symbol = ANY($1)`, [[...SMALL]]);
  setProviders([fakeProvider() as any]); await refreshPrices((await q<{ symbol: string }>(`SELECT symbol FROM assets WHERE active`)).map((x) => x.symbol).concat("USDILS=X"));
  const app = express(); app.use(express.json()); app.use(engine); await new Promise<void>((r) => { server = app.listen(0, "127.0.0.1", () => r()); }); url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await api("strategies"); key = (await q1<{ key: string }>(`SELECT key FROM strategies WHERE family = 'momentum' ORDER BY key LIMIT 1`))!.key;
  first = await system(START, key); await follow(first); await rebalancePaper(first, START, 10_000);
}, 120_000);
afterAll(async () => { server?.close(); await closeDb(); });

describe("the owner's rules", () => {
  const w = { AAPL: 0.08, NVDA: 0.08, LUMI: 0, "TEVA.TA": 0.08, SPY: 0.26, BND: 0.5 }; delete (w as any).LUMI;
  const on = async (...rules: Rule[]) => applyRules(w, await ownerWith(rules));
  it("never: gone, and the money stays in the same region", async () => {
    const r = await on(rule("AAPL", "never")); expect(r.weights.AAPL).toBeUndefined(); expect(r.weights.SPY).toBeCloseTo(0.34, 9); expect(total(r.weights)).toBeCloseTo(1, 9); expect(r.moves[0]).toMatchObject({ symbol: "AAPL", to: 0, rule: "Never hold AAPL" });
    expect((await on(rule("TEVA.TA", "never"))).weights.EIS).toBeCloseTo(0.08, 9); expect((await on(rule("BND", "never"))).weights.IEF).toBeCloseTo(0.5, 9);
  });
  it("never a sector, except a security with its own rule", async () => {
    const r = await on(rule("sector:Technology", "never"), rule("NVDA", "most", 0.05)); expect(r.weights.AAPL).toBeUndefined(); expect(r.weights.NVDA).toBeCloseTo(0.05, 9); expect(total(r.weights)).toBeCloseTo(1, 9);
  });
  it("a sector rule covers the fund of that sector too", async () => {
    const r = applyRules({ XLE: 0.2, SPY: 0.3, BND: 0.5 }, await ownerWith([rule("sector:Energy", "most", 0.05)])); expect(r.weights.XLE).toBeCloseTo(0.05, 9); expect(r.weights.SPY).toBeCloseTo(0.45, 9);
  });
  it("at most and at least", async () => {
    expect((await on(rule("sector:Technology", "most", 0.1))).weights).toMatchObject({ AAPL: 0.05, NVDA: 0.05 });
    const r = await on(rule("GLD", "least", 0.1)); expect(r.weights.GLD).toBeCloseTo(0.1, 9); expect(r.weights.BND).toBeCloseTo(0.5, 9); expect(total(r.weights)).toBeCloseTo(1, 9);
    expect((await on(rule("SPY", "least", 0.2))).moves).toEqual([]); expect((await on(rule("SPY", "never"))).weights.SPY).toBeUndefined();
  });
  it("an At least rule comes before what the owner holds elsewhere", async () => {
    const m = { dates: [], prices: {}, assets: {} } as any; expect(applyOwner({ BND: 1 }, m, { avoid: ["AAPL"] }, await ownerWith([rule("AAPL", "least", 0.1)])).weights.AAPL).toBeCloseTo(0.1, 9);
  });
});

describe("the controls", () => {
  it("builds on the new portfolio when a switch still waits for its news review", async () => {
    const id = (await api("autopilot")).following.id, [{ weights }] = await q<any>(`SELECT weights FROM portfolio_targets WHERE id = $1`, [id]), gone = Object.keys(weights).find((s) => s !== "NVDA" && s !== "GLD")!;
    const next: any = { ...weights, GLD: weights[gone] }; delete next[gone]; const ask = async () => (await api("autopilot/preview", "POST", { rule: { subject: "NVDA", kind: "never" } })).moves.find((x: any) => x.symbol === gone)?.to;
    await q(`UPDATE portfolio_targets SET weights = $2 WHERE id = $1`, [id, JSON.stringify(next)]); expect(await ask()).not.toBe(0);
    await q(`INSERT INTO review_packets (target_id, weights, candidates, evidence, fallback_at, kept) VALUES ($1, $2, '[]', '[]', now() + interval '1 hour', FALSE)`, [id, JSON.stringify(next)]); expect(await ask()).toBe(0);
    await q(`DELETE FROM review_packets WHERE target_id = $1`, [id]); await q(`UPDATE portfolio_targets SET weights = $2 WHERE id = $1`, [id, JSON.stringify(weights)]);
  });
  it("shows a rule before it is made, makes it, and undoes it for free on the same prices", async () => {
    const before = await paperState(), p = await api("autopilot/preview", "POST", { rule: { subject: "nvda", kind: "never", reason: "I know something" } });
    expect(p.http).toBe(200); expect(p.turnover).toBeCloseTo(0.08, 2); expect(p.moves.find((x: any) => x.symbol === "NVDA").to).toBe(0); expect((await api("autopilot")).rules).toEqual([]);
    const a = await api("autopilot/apply", "POST", { rule: { subject: "NVDA", kind: "never", reason: "I know something", until: addDays(today(), 5) } }); expect(a.http).toBe(200);
    const s = await api("autopilot"); expect(s.following).toMatchObject({ id: a.id, own: false }); expect(s.rules[0]).toMatchObject({ subject: "NVDA", text: "Never hold NVDA", reason: "I know something" }); expect(s.undo).toMatchObject({ what: "Never hold NVDA", free: true });
    expect((await paperState())!.positions.some((x) => x.symbol === "NVDA")).toBe(false); expect((await q1(`SELECT archived_at IS NOT NULL AS gone FROM portfolio_targets WHERE id = $1`, [first]))!.gone).toBe(true);
    expect((await api("inbox")).needs.find((n: any) => n.kind === "rule")).toMatchObject({ detail: "Never hold NVDA (I know something)", ifNot: "the rule ends, and Autopilot decides again." });
    // the version keeps the time of the portfolio it came from, so a rule does not restart the four weeks
    const f = (await followed())!; expect(f.rootId).toBe(first); expect(f.settings).toContain("rules never NVDA");
    expect(await api("autopilot/undo", "POST")).toMatchObject({ id: first, free: true });
    const after = await paperState(); expect(after!.nav).toBeCloseTo(before!.nav, 6); expect(after!.positions.map((x) => [x.symbol, x.shares])).toEqual(before!.positions.map((x) => [x.symbol, x.shares]));
    const z = await api("autopilot"); expect(z.rules).toEqual([]); expect(z.undo).toBeNull(); expect(z.following.id).toBe(first); expect((await api("paper")).money.costs).toBeCloseTo(before!.nav ? 10_000 - before!.nav : 0, 1);
  });
  it("refuses rules that cannot be kept", async () => {
    for (const r of [{ subject: "NOPE", kind: "never" }, { subject: "sector:Technology", kind: "least", value: 5 }, { subject: "AAPL", kind: "most", value: 0 }, { subject: "AAPL", kind: "sometimes" }, { subject: "AAPL", kind: "least", value: 70 }, { subject: "AAPL", kind: "never", until: "2020-01-01" }]) expect((await api("autopilot/preview", "POST", { rule: r })).http, JSON.stringify(r)).toBeGreaterThanOrEqual(400);
  });
  it("changes the plan with a preview, and undo brings the old plan back", async () => {
    const plan = { riskLevel: 9, mix: { us: 100, il: 0, world: 0 } }, p = await api("autopilot/preview", "POST", { plan });
    expect(p.changes.map((c: any) => c.label)).toEqual(["Risk", "US / Israel / world"]); expect((await getProfile()).riskLevel).toBe(5);
    await api("autopilot/apply", "POST", { plan }); expect((await getProfile()).riskLevel).toBe(9); expect((await followed())!.settings.startsWith("9|")).toBe(true);
    await api("autopilot/undo", "POST"); expect((await getProfile()).riskLevel).toBe(5); expect((await followed())!.id).toBe(first);
  });
  it("takes over the owner's own mix, and then nobody else changes it", async () => {
    const mine = await createPortfolio({ name: "Mine", weights: { SPY: 60, GLD: 40 } }), p = await api("autopilot/preview", "POST", { targetId: mine }); expect(p.own).toBe(true);
    await api("autopilot/apply", "POST", { targetId: mine }); const f = (await followed())!; expect(f.own).toBe(true); expect(f.weights).toEqual({ SPY: 0.6, GLD: 0.4 });
    expect((await q1(`SELECT archived_at FROM portfolio_targets WHERE id = $1`, [mine]))!.archived_at).toBeNull();
    // the news review is written down, and nothing moves
    await openReview(f.id, f.weights, 90, true); const before = (await paperState())!.positions.map((x) => x.shares), r = await deliverReview({ targetId: f.id, review: { summary: "Nothing new", changes: [] } });
    expect(r.status).toBe("saved"); expect((await paperState())!.positions.map((x) => x.shares)).toEqual(before);
    await api("autopilot/undo", "POST"); expect((await followed())!.id).toBe(first);
  });
  it("asks first: yes makes the change, no keeps everything and is remembered", async () => {
    expect((await api("autopilot", "PUT", { mode: "ask" })).mode).toBe("ask"); expect((await api("autopilot", "PUT", { pausedUntil: "2020-01-01" })).http).toBeGreaterThanOrEqual(400);
    const wait = async () => { const id = await system({ SPY: 0.5, BND: 0.5 }, "other", "candidate"); await q(`UPDATE portfolio_targets SET draft = TRUE, deleted_at = now() WHERE id = $1`, [id]); await askOwner({ targetId: id, kind: "switch", key: "other", name: "Other", reason: "Clearly better", at: new Date().toISOString(), turnover: 0.4, costUsd: 8, taxUsd: 2 }); return id; };
    await wait(); expect((await api("inbox")).needs.find((n: any) => n.kind === "approve")).toMatchObject({ title: "Autopilot wants to switch to Other", detail: "Clearly better. It moves 40% of the money and costs about $10.", ifNot: "nothing changes." });
    await api("autopilot/answer", "POST", { accept: false }); expect((await followed())!.id).toBe(first); expect((await api("inbox")).needs.some((n: any) => n.kind === "approve")).toBe(false);
    const id = await wait(); await api("autopilot/answer", "POST", { accept: true }); expect((await followed())!.id).toBe(id); expect((await api("autopilot")).undo.what).toBe("Switched to Other");
    await api("autopilot/undo", "POST"); expect((await followed())!.id).toBe(first); expect((await q1(`SELECT value->>'key' AS k FROM settings WHERE key = 'autopilot_declined'`))!.k).toBe("other");
  });
  it("trades back at today's prices once new ones arrived", async () => {
    await api("autopilot/apply", "POST", { rule: { subject: "AAPL", kind: "never" } }); await q(`UPDATE settings SET value = value || '{"day": "2020-01-01"}' WHERE key = 'autopilot_undo'`);
    expect((await api("autopilot")).undo.free).toBe(false); expect((await api("autopilot/undo", "POST")).free).toBe(false); expect((await paperState())!.positions.find((x) => x.symbol === "AAPL")!.weight).toBeGreaterThan(0.07);
  });
  it("lists what is missing, and hides it on request", async () => {
    await setSetting("autopilot", {}); const a = (await api("inbox")).needs.map((n: any) => n.kind); expect(a).toContain("wealth"); expect(a).not.toContain("plan");
    const id = (await api("inbox")).needs.find((n: any) => n.kind === "wealth").id; expect((await api("inbox/hide", "POST", { id })).needs.some((n: any) => n.kind === "wealth")).toBe(false);
  });
  it("checks any idea against the plan, the rules and Autopilot", async () => {
    await api("autopilot/apply", "POST", { rule: { subject: "AAPL", kind: "never" } });
    const c = await api("check", "POST", { weights: { AAPL: 50, SPY: 50 } }); expect(c.http).toBe(200); expect(c.findings.map((f: any) => f.text)).toEqual(expect.arrayContaining(["Breaks your rule: Never hold AAPL", "AAPL 50% is above your 8% limit for one stock"]));
    expect(c.overlap).toBeGreaterThan(0.2); expect(c.fixed.AAPL).toBeUndefined(); expect(c.mix.cagr).toBeTypeOf("number"); expect(c.lines.length).toBeGreaterThan(50); expect((await api("check", "POST", { weights: {} })).http).toBeGreaterThanOrEqual(400);
  });
});

describe("the nightly decision respects the owner", () => {
  const cheap = { nav: 1e5, turnover: 0.3, costUsd: 30, taxUsd: 0 }, x: SwitchInput = { current: { strategyKey: "a", strategyName: "A", since: "2026-01-01T00:00:00Z", settings: "s", dropped: false }, settings: "s", candidate: { key: "b", name: "B", cagr: 0.3 }, incumbent: { cagr: 0.1, sure: 0.99 }, move: cheap, horizonDays: 365, unpriced: [], now: new Date("2026-12-24T23:00:00Z") };
  it("switches when nothing speaks against it, and holds still when paused, declined or owned", () => {
    expect(decideSwitch(x).action).toBe("switch"); expect(decideSwitch({ ...x, paused: "2027-01-31" })).toMatchObject({ action: "keep", reason: "You paused Autopilot until 2027-01-31" });
    expect(decideSwitch({ ...x, declined: "b" }).action).not.toBe("switch"); expect(decideSwitch({ ...x, current: { ...x.current!, own: true }, incumbent: null })).toMatchObject({ action: "keep", reason: "Autopilot holds your own mix, so only you change it" });
  });
});

it("tells how long a calculation still needs", () => {
  let t = 0; const p = new Pace({ marks: [["a", 0], ["b", 20_000], ["c", 30_000]], total: 100_000 }, () => t); p.mark("a"); t = 40_000; p.mark("b");
  expect(p.view()).toEqual({ progress: 0.2, etaSec: 160 }); t = 60_000; expect(p.view()).toEqual({ progress: 0.3, etaSec: 140 }); t = 90_000; expect(p.view().progress).toBe(0.3); expect(new Pace(null, () => t).view().etaSec).toBeNull();
});
