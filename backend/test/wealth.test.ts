import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { check, jsonSchema } from "../src/wealth/format.js";
import { applyWealth, correlation } from "../src/wealth/limits.js";
import { add, addMonths, emptyYear, extraTax, longTermFrom, lotTaxed, realGain, rulesOf, taxableCapital, yearTax } from "../src/wealth/tax.js";
import { buildReviewPrompt } from "../src/engine/analyst.js";
import { profileKey, settingsKey } from "../src/engine/switching.js";
import { ibiDoc, rsuDoc, worthDoc } from "./wealthFixtures.js";

const day = "2026-12-24", problems = (d: any) => { const c = check(d, day); return c.ok ? [] : c.problems.map((p) => `${p.path}: ${p.problem}`); };

describe("the delivery format", () => {
  it("accepts a complete example of each data set", () => { for (const d of [rsuDoc(), ibiDoc(), worthDoc()]) expect(problems(d)).toEqual([]); });
  it("publishes the same rules as JSON Schema", () => { const t = JSON.stringify(jsonSchema()); for (const k of ["holdingPeriodEndsOn", "lossCarriedInIls", "covers", "additionalProperties"]) expect(t).toContain(k); });
  it("accepts the examples in the document Muse works from", () => {
    const [head, ...data] = [...readFileSync(new URL("../../docs/BRIDGE_SCHEMA.md", import.meta.url), "utf8").matchAll(/```json\n([\s\S]*?)```/g)].map((m) => JSON.parse(m[1]));
    expect(data).toHaveLength(3); ["rsu", "ibi", "networth"].forEach((dataset, i) => expect(problems({ ...head, dataset, data: data[i] })).toEqual([]));
  });
  it("refuses fields it does not know, wrong types, wrong dates and a wrong data set", () => {
    const a = rsuDoc(); a.data.grants[0].note = "x"; expect(problems(a)[0]).toContain("unknown field: note");
    const b = ibiDoc(); b.data.totalValueIls = "100000"; expect(problems(b)[0]).toContain("data.totalValueIls: should be number");
    const c = worthDoc(); c.data.assets[0].valuedOn = "24/12/2026"; expect(problems(c)[0]).toContain("data.assets[0].valuedOn");
    expect(problems({ ...rsuDoc(), dataset: "bank" }).join()).toContain("rsu, ibi, networth");
    expect(problems(rsuDoc("2027-01-05"))).toEqual(["asOf: is in the future"]);
    for (const x of [null, [], "hi", 5]) expect(problems(x).length).toBeGreaterThan(0);
  });
  it("refuses login details, keys, emails and account numbers, without repeating them", () => {
    const put = (f: (d: any) => void) => { const d = worthDoc(); f(d); return problems(d); };
    const tries: [string[], string][] = [
      [put((d) => { d.data.password = "hunter2hunter2"; }), "login details"], [put((d) => { d.data.assets[0].name = "PIN 4821"; }), "login details"], [put((d) => { d.source.name = "me@example.com"; }), "email"],
      [put((d) => { d.data.assets[1].name = "Pension 123-456-789"; }), "account or ID number"], [put((d) => { d.source.name = "Zx".repeat(20); }), "key or token"],
    ];
    for (const [got, want] of tries) { expect(got.join()).toContain(want); expect(got.join()).not.toMatch(/hunter2|4821|example\.com|123-456|ZxZx/); }
  });
  it("refuses figures that disagree with each other", () => {
    const a = rsuDoc(); a.data.positions[0].sharesHeld = 231; expect(problems(a)).toEqual(["data.positions[0].sharesHeld: does not match the sum of sharesHeld in the vests"]);
    const b = rsuDoc(); b.data.sales = []; expect(problems(b)[0]).toContain("does not match the sales listed");
    const c = rsuDoc(); c.data.grants[0].vests[2].sharesHeld = 5; expect(problems(c)[0]).toContain("is scheduled");
    const d = worthDoc(); d.data.totals.netWorthIls = 2_000_000; expect(problems(d)[0]).toContain("is not assets minus liabilities");
    const e = ibiDoc(); e.data.positions[0].costBasis = 3_000_000; expect(problems(e)[0]).toContain("Check agorot");
    const f = ibiDoc(); f.data.totalValueIls = 120000; expect(problems(f)[0]).toContain("does not match positions plus cash");
    // said to be incomplete: kept, with the mismatch as a warning
    const g = check({ ...f, complete: false }, day); expect(g.ok && g.warnings.some((w) => w.path === "data.totalValueIls")).toBe(true);
  });
  it("says what is missing instead of filling it in", () => {
    const c = check(rsuDoc(), day); expect(c.ok && c.warnings.map((w) => w.path)).toEqual(["data.grants[0].holdingPeriodEndsOn"]);
    const w = check(worthDoc(), day); expect(w.ok && w.warnings.map((x) => x.path)).toEqual(["data.assets[2].equityShare"]);
  });
});

describe("Israeli tax", () => {
  const r = rulesOf(2026);
  it("follows the salary brackets", () => {
    expect(yearTax(emptyYear(400_000), r).total).toBeCloseTo(92_264, 6);
    expect(yearTax(emptyYear(250_000), rulesOf(2025)).total - yearTax(emptyYear(250_000), r).total).toBeCloseTo((228_000 - 193_800) * 0.11, 6);
    expect(rulesOf(2027).settled).toBe(false);
  });
  it("adds 3% on everything above the threshold, and 2% only when investment income passes it by itself", () => {
    expect(yearTax({ ...emptyYear(0), gains: 1_000_000 }, r).surtax).toBeCloseTo(278_440 * 0.05, 6);
    expect(yearTax({ ...emptyYear(800_000), gains: 100_000 }, r).surtax).toBeCloseTo(178_440 * 0.03, 6);
    expect(yearTax({ ...emptyYear(300_000), gains: 300_000 }, r).surtax).toBe(0);
  });
  it("sets this year's losses against gains, dividends and interest, and older ones against gains only", () => {
    expect(taxableCapital({ salary: 0, gains: 1000, losses: 3000, income: 1500, carriedIn: 0 })).toMatchObject({ taxable: 0, unusedLoss: 500 });
    expect(taxableCapital({ salary: 0, gains: 1000, losses: 0, income: 1500, carriedIn: 5000 })).toMatchObject({ taxable: 1500, usedCarry: 1000, carryLeft: 4000 });
    expect(taxableCapital({ salary: 0, gains: 0, losses: 200, income: 0, carriedIn: 5000 })).toMatchObject({ unusedLoss: 200, carryLeft: 5000 });
  });
  it("counts only the part of a dollar gain that is not the exchange rate", () => {
    expect(realGain(100, 150, 3.5, 4)).toBeCloseTo(200); expect(realGain(100, 150, 4, 3)).toBeCloseTo(50);
    expect(realGain(100, 80, 3.5, 4)).toBeCloseTo(-30); expect(realGain(100, 100, 4, 3.5)).toBe(0); expect(realGain(100, 110, 4, 3)).toBe(0);
  });
  it("splits a section 102 sale into salary and gain after 24 months, and taxes it all as salary before", () => {
    const lot = { plan: "102-capital" as const, shares: 100, avg30: 60, fmvVest: 80, fxVest: 3.5, longFrom: "2026-03-01" };
    expect(lotTaxed(lot, 100, 4, "2026-03-01")).toEqual({ salary: 24_000, capital: 16_000 });
    expect(lotTaxed(lot, 100, 4, "2026-02-28")).toEqual({ salary: 40_000, capital: 0 });
    expect(lotTaxed(lot, 50, 4, "2026-12-24")).toEqual({ salary: 20_000, capital: 0 });
    expect(lotTaxed({ ...lot, avg30: null }, 100, 4, "2026-12-24")).toBeNull(); expect(lotTaxed({ ...lot, plan: "unknown" }, 100, 4, "2026-12-24")).toBeNull();
    expect(lotTaxed({ ...lot, plan: "102-no-trustee" }, 100, 4, "2026-12-24")).toEqual({ salary: 0, capital: 8000 });
    expect(lotTaxed({ ...lot, plan: "102-income" }, 100, 4, "2026-12-24")).toEqual({ salary: 40_000, capital: 0 });
  });
  it("counts the 24 months from the trustee's own date, then the deposit, then the grant", () => {
    const g = { plan: "102-capital" as const, grantDate: "2024-02-29", trusteeDepositDate: null, holdingPeriodEndsOn: null };
    expect(longTermFrom(g)).toBe("2026-02-28"); expect(longTermFrom({ ...g, trusteeDepositDate: "2024-04-01" })).toBe("2026-04-01"); expect(longTermFrom({ ...g, holdingPeriodEndsOn: "2026-06-30" })).toBe("2026-06-30");
    expect(longTermFrom({ ...g, plan: "102-no-trustee" })).toBeNull(); expect(addMonths("2026-08-31", 6)).toBe("2027-02-28");
  });
  it("prices one more sale as the difference it makes to the year", () => {
    const y = emptyYear(550_280); expect(extraTax(y, { salary: 20_000, capital: 0 }, r)).toBeCloseTo(10_000 * 0.35 + 10_000 * 0.47, 6);
    expect(extraTax({ ...y, losses: 5000 }, { salary: 0, capital: 5000 }, r)).toBe(0); expect(add(y, { salary: 0, capital: -7 }).losses).toBe(7);
  });
});

describe("the picks", () => {
  const n = 260, dates = Array.from({ length: n }, (_, i) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10)), wave = (k: number) => dates.map((_, i) => 100 * Math.exp(0.02 * Math.sin(i * k) + 0.0002 * i));
  const a = (symbol: string, kind = "stock", market = "US", asset_class = "equity") => ({ symbol, name: symbol, kind, market, asset_class, currency: "USD", active: true });
  const m: any = { dates, prices: { OWN: wave(1.3), TWIN: wave(1.3), TWIN2: wave(1.3), FAR: wave(0.37), SPY: wave(1.3), BND: wave(0.9), EIS: wave(0.5), "IL.TA": wave(1.3) }, assets: { OWN: a("OWN"), TWIN: a("TWIN"), TWIN2: a("TWIN2"), FAR: a("FAR"), SPY: a("SPY", "etf"), BND: a("BND", "etf", "US", "bond"), EIS: a("EIS", "etf"), "IL.TA": a("IL.TA", "stock", "IL") } };
  const total = (w: Record<string, number>) => Object.values(w).reduce((x, y) => x + y, 0);
  it("leaves out what is already owned and limits shares that move with it", () => {
    expect(correlation(m, "OWN", "TWIN")).toBeCloseTo(1, 6);
    const w = { OWN: 0.1, TWIN: 0.2, TWIN2: 0.1, FAR: 0.2, "IL.TA": 0.1, BND: 0.3 }, out = applyWealth(w, m, { avoid: ["OWN"] });
    expect(out.weights.OWN).toBeUndefined(); expect(out.weights.TWIN + out.weights.TWIN2 + out.weights["IL.TA"]).toBeCloseTo(0.15, 9);
    expect(out.weights.FAR).toBe(0.2); expect(out.weights.BND).toBe(0.3); expect(total(out.weights)).toBeCloseTo(1, 9);
    // the country split stays: what leaves an Israeli share goes to the Israeli fund
    expect(out.weights.EIS + out.weights["IL.TA"]).toBeCloseTo(0.1, 9); expect(out.moved.map((x) => x.kind)).toEqual(["owned", "related", "related", "related"]);
  });
  it("changes nothing without a rule", () => { const w = { OWN: 0.5, SPY: 0.5 }; for (const rule of [null, undefined, { avoid: [] }]) expect(applyWealth(w, m, rule)).toEqual({ weights: w, moved: [] }); });
  it("never tells the reviewing model what the owner has", () => {
    const text = buildReviewPrompt({ weights: { FAR: 1 }, m, riskLevel: 7, horizonDays: 180, strategyName: "x", own: { avoid: ["OWN"] } }, []);
    expect(text).not.toContain("OWN"); expect(text.toLowerCase()).not.toMatch(/employer|wealth|rsu|own elsewhere/);
  });
  it("counts a change of what is owned as a change of settings, and stays quiet otherwise", () => {
    const p: any = { riskLevel: 7, horizonDays: 182, learnUntilYear: 2022, mix: null, maxStock: 0.08 };
    expect(profileKey(p, [])).toBe(profileKey(p)); expect(profileKey(p, ["ISRG"])).not.toBe(profileKey(p));
    expect(profileKey(p, ["ISRG"])).toBe(settingsKey({ ...p, learnUntil: "2022-12-31", avoid: ["ISRG"] }));
  });
});
