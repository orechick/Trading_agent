/**
 * The format in which Muse delivers the owner's own money: company shares (E*TRADE), the IBI account, and the
 * monthly picture of everything owned and owed. One definition checks every delivery and also produces the published
 * JSON Schema, so the two cannot drift apart.
 *
 * Rules that hold everywhere: every delivery is a full picture, not a list of changes; what is not known is null, never
 * a guess; unknown fields are refused; nothing that looks like a password, a key or an account number is accepted.
 * Problems are reported by field name only, so values never end up in a log or an error message.
 */
import { z } from "zod";

export const FORMAT_VERSION = 1;
export const DATASETS = ["rsu", "ibi", "networth"] as const;
export type Dataset = (typeof DATASETS)[number];

const day = z.iso.date().describe("Calendar day, YYYY-MM-DD");
const id = z.string().regex(/^[\w .:/#-]{1,48}$/).describe("A label that stays the same in every delivery. Not an account number");
const label = z.string().trim().min(1).max(80).describe("Plain name. No account numbers, ID numbers or addresses");
const amount = z.number().min(0).max(1e10);
const shares = z.number().min(0).max(1e8);
const signed = z.number().min(-1e10).max(1e10);
const fraction = z.number().min(0).max(1);
const currency = z.string().regex(/^[A-Z]{3}$/).describe("ISO code: USD, ILS, EUR. Never agorot");
const ticker = z.string().regex(/^[A-Z][A-Z0-9.-]{0,11}$/).describe("Yahoo ticker: ISRG, AMAT, LUMI.TA");
const tax = z.strictObject({ kind: z.enum(["income_tax", "capital_gains", "national_insurance", "health", "us_withholding", "other"]), amount, currency });

const rsu = z.strictObject({
  salesCompleteSince: day.describe("Every sale from this day on is listed under sales"),
  grants: z.array(z.strictObject({
    grantId: id, symbol: ticker, grantDate: day, sharesGranted: shares.describe("In today's shares, after splits"),
    plan: z.enum(["102-capital", "102-income", "102-no-trustee", "other", "unknown"]).describe("Israeli tax track written in the grant letter or the trustee's statement. Use unknown rather than guess"),
    trusteeDepositDate: day.nullable().describe("Day the grant was deposited with the trustee"),
    holdingPeriodEndsOn: day.nullable().describe("Day the section 102 holding period ends, as the trustee states it"),
    avgPrice30dBeforeGrantUsd: amount.nullable().describe("Average closing price of the 30 trading days before the grant, as the trustee states it"),
    vests: z.array(z.strictObject({
      vestId: id, date: day, shares, status: z.enum(["vested", "scheduled", "cancelled"]),
      fmvUsd: amount.nullable().describe("Fair market value of one share on the vesting day"),
      sharesWithheld: shares.describe("Kept back to pay tax"), sharesSold: shares, sharesHeld: shares.describe("Still held today"),
      taxWithheld: z.array(tax).max(8),
    })).min(1).max(120),
  })).max(200),
  sales: z.array(z.strictObject({ saleId: id, grantId: id, vestId: id, date: day, shares, priceUsd: amount, feesUsd: amount, taxWithheld: z.array(tax).max(8) })).max(3000),
  dividends: z.array(z.strictObject({ date: day, symbol: ticker, amountUsd: amount, usWithheldUsd: amount })).max(1000).describe("Dividends paid on these shares, before tax. May be empty"),
  positions: z.array(z.strictObject({ symbol: ticker, sharesHeld: shares })).max(20).describe("Total vested shares held per company, as the account page shows it. Used to check the lines above"),
});

const ibi = z.strictObject({
  positions: z.array(z.strictObject({
    securityId: z.string().regex(/^(\d{1,8}|[A-Z]{2}[A-Z0-9]{9}\d)$/).nullable().describe("Tel Aviv security number or ISIN"),
    symbol: ticker.nullable().describe("Null when there is no Yahoo ticker, as with Israeli mutual funds"),
    name: label, kind: z.enum(["stock", "etf", "fund", "bond", "money_market", "other"]), currency, quantity: shares,
    costBasis: amount.nullable().describe("Total paid for what is still held, in the security's currency"),
    costBasisIls: amount.nullable().describe("The same in shekels at the exchange rates of the purchase days"),
    marketValueIls: amount,
    marketValue: amount.nullable().optional().describe("The same in the security's currency, as the account page shows it"),
    equityShare: fraction.nullable().describe("Part invested in shares, 0 to 1. Needed for funds; null when unknown"),
    region: z.enum(["us", "il", "world"]).nullable(),
  })).max(400),
  cash: z.array(z.strictObject({ currency, amountIls: signed, amount: signed.optional().describe("In its own currency") })).max(10),
  totalValueIls: signed.describe("Account total as IBI shows it, cash included"),
  taxYears: z.array(z.strictObject({
    year: z.number().int().min(2015).max(2100), status: z.enum(["final", "interim"]).describe("final: from the yearly form 867"), through: day,
    gainsIls: amount.describe("All realised gains of the year"), lossesIls: amount.describe("All realised losses, as a positive number"),
    foreignGainsIls: amount.nullable().describe("Part of gainsIls from securities listed abroad"), foreignLossesIls: amount.nullable(),
    dividendsIls: amount, interestIls: amount,
    taxOnGainsIls: amount.describe("Israeli tax withheld on gains, after refunds inside the year"), taxOnIncomeIls: amount.describe("Israeli tax withheld on dividends and interest"),
    foreignTaxIls: amount.describe("Tax withheld abroad on dividends"),
    saleProceedsIls: amount.nullable().describe("Turnover of sales, needed for the annual return"),
    lossCarriedInIls: amount.nullable().describe("Losses from earlier years that a filed return carries into this year. 0 only when confirmed"),
  })).max(12).refine((l) => new Set(l.map((x) => x.year)).size === l.length, "each year may appear once"),
  realized: z.array(z.strictObject({
    year: z.number().int().min(2015).max(2100), currency, through: day, net: signed.describe("Realised result as the account page shows it"),
    gains: amount.nullable(), losses: amount.nullable().describe("As a positive number"), note: z.string().trim().max(160).nullable().describe("Anything odd about the figure, in words"),
  })).max(24).optional().describe("Results the broker displays, in their own currency. Shown as they are and never used as tax figures; those belong in taxYears"),
});

const networth = z.strictObject({
  assets: z.array(z.strictObject({
    id, name: label, category: z.enum(["home", "real_estate", "pension", "gemel", "study_fund", "brokerage", "employer_shares", "cash", "deposit", "vehicle", "other"]),
    valueIls: amount, valuedOn: day, method: z.enum(["statement", "appraisal", "estimate", "market"]),
    covers: z.enum(["rsu", "ibi"]).nullable().describe("Set it when this line is the E*TRADE or IBI account, so it is not counted twice"),
    equityShare: fraction.nullable().describe("Part invested in shares, 0 to 1, from the fund's track. Null when unknown"),
    foreignCurrencyShare: fraction.nullable().describe("Part exposed to foreign currency, 0 to 1"),
    availableFrom: day.nullable().describe("When it can be withdrawn, for a study fund for example"),
  })).min(1).max(100),
  liabilities: z.array(z.strictObject({
    id, name: label, category: z.enum(["mortgage", "loan", "credit", "other"]), balanceIls: amount, asOf: day,
    annualRate: z.number().min(0).max(1).nullable().describe("0.045 means 4.5%"), linkage: z.enum(["none", "cpi", "prime", "fx", "mixed"]).nullable(),
    monthlyPaymentIls: amount.nullable(), endsOn: day.nullable(),
  })).max(60),
  totals: z.strictObject({ assetsIls: amount, liabilitiesIls: amount, netWorthIls: signed }),
  income: z.array(z.strictObject({ year: z.number().int().min(2015).max(2100), employmentTaxableIls: amount.describe("Taxable salary of the year without amounts from share sales (form 106). For the current year, the expected full-year figure"), estimated: z.boolean() })).max(6)
    .describe("Decides the tax bracket and the surtax. May be empty; the app then assumes the highest bracket"),
});

const head = {
  schemaVersion: z.literal(FORMAT_VERSION), asOf: day.describe("The day the figures are true for"), deliveryId: id.describe("Your own reference for this delivery"),
  source: z.strictObject({ name: label, retrievedAt: z.iso.datetime({ offset: true }) }),
  verified: z.strictObject({ by: label, at: z.iso.datetime({ offset: true }), checks: z.array(z.string().trim().min(1).max(160)).max(20).describe("What was compared, in words, without figures") }),
  complete: z.boolean().describe("false when something is known to be missing. The app then warns instead of refusing totals that do not add up"),
};
export const delivery = z.discriminatedUnion("dataset", [
  z.strictObject({ ...head, dataset: z.literal("rsu"), data: rsu }),
  z.strictObject({ ...head, dataset: z.literal("ibi"), data: ibi }),
  z.strictObject({ ...head, dataset: z.literal("networth"), data: networth }),
]);
export type Delivery = z.infer<typeof delivery>;
export type Rsu = z.infer<typeof rsu>;
export type Ibi = z.infer<typeof ibi>;
export type NetWorth = z.infer<typeof networth>;
export interface Problem { path: string; problem: string }

export const jsonSchema = () => z.toJSONSchema(delivery, { io: "input" });

const SECRET = /pass(word|code|wd)|סיסמ|\botp\b|one.time.code|\bpin\b|secret|bearer|api.?key|session.?id|cookie|private.?key/i;
/** Text that has no business here. Field names and the reason are reported, never the text. */
function screen(x: unknown, path: string, out: Problem[]) {
  if (typeof x === "string") {
    const isId = /(Id|securityId)$/.test(path);
    if (SECRET.test(x)) out.push({ path, problem: "looks like login details. Never send these" });
    else if (/[^\s@]+@[^\s@]+\.[a-z]{2,}/i.test(x)) out.push({ path, problem: "contains an email address" });
    else if (/[A-Za-z0-9_\-+/=]{32,}/.test(x) || /^eyJ/.test(x)) out.push({ path, problem: "looks like a key or token" });
    else if (!isId && /\d(?:[ -]?\d){8,}/.test(x.replace(/\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d\d:\d\d)?)?/g, ""))) out.push({ path, problem: "contains a long number that looks like an account or ID number" });
  } else if (Array.isArray(x)) x.forEach((v, i) => screen(v, `${path}[${i}]`, out));
  else if (x && typeof x === "object") for (const [k, v] of Object.entries(x)) {
    if (SECRET.test(k)) out.push({ path: path ? `${path}.${k.slice(0, 40)}` : k.slice(0, 40), problem: "looks like login details. Never send these" });
    else screen(v, path ? `${path}.${k}` : k, out);
  }
}

const pathOf = (p: PropertyKey[]) => p.map((k, i) => (typeof k === "number" ? `[${k}]` : `${i ? "." : ""}${String(k).slice(0, 40)}`)).join("") || "(whole message)";
const explain = (i: z.core.$ZodIssue): string => {
  if (i.code === "unrecognized_keys") return `unknown field: ${i.keys.slice(0, 5).map((k) => k.slice(0, 40)).join(", ")}`;
  if (i.code === "invalid_type") return `should be ${i.expected}. Send null only where the format allows it`;
  if (i.code === "invalid_value") return `should be one of: ${i.values.join(", ")}`;
  if (i.code === "too_small") return `is below the smallest allowed (${i.minimum})`;
  if (i.code === "too_big") return `is above the largest allowed (${i.maximum})`;
  if (i.code === "invalid_format") return "has the wrong form";
  if (i.code === "invalid_union") return `should be one of: ${DATASETS.join(", ")}`;
  return i.code === "custom" ? i.message : "is not valid";
};

const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;
const sum = <T>(l: T[], f: (x: T) => number) => l.reduce((a, x) => a + f(x), 0);

/** Does the delivery agree with itself? `errors` stop a complete delivery; `warnings` are kept and shown. */
function reconcile(d: Delivery): { errors: Problem[]; warnings: Problem[] } {
  const errors: Problem[] = [], warnings: Problem[] = [], bad = (path: string, problem: string) => (d.complete ? errors : warnings).push({ path, problem }), warn = (path: string, problem: string) => warnings.push({ path, problem });
  if (d.dataset === "rsu") {
    const { grants, sales, positions, salesCompleteSince } = d.data, seen = new Set<string>(), vests = new Set<string>();
    grants.forEach((g, i) => {
      const at = `data.grants[${i}]`;
      if (seen.has(g.grantId)) errors.push({ path: `${at}.grantId`, problem: "appears twice" }); seen.add(g.grantId);
      if (g.grantDate > d.asOf) errors.push({ path: `${at}.grantDate`, problem: "is after asOf" });
      if (!near(sum(g.vests, (v) => v.shares), g.sharesGranted, 0.01)) bad(`${at}.vests`, "shares do not add up to sharesGranted. Include scheduled and cancelled vests");
      if (g.plan === "unknown") warn(`${at}.plan`, "tax cannot be estimated until the track is known");
      if (g.plan === "102-capital" && g.avgPrice30dBeforeGrantUsd == null) warn(`${at}.avgPrice30dBeforeGrantUsd`, "missing; the app estimates it from its own prices");
      if (g.plan.startsWith("102-") && g.plan !== "102-no-trustee" && !g.holdingPeriodEndsOn) warn(`${at}.holdingPeriodEndsOn`, "missing; the app counts 24 months from the deposit or the grant");
      g.vests.forEach((v, j) => {
        const p = `${at}.vests[${j}]`, key = `${g.grantId}|${v.vestId}`;
        if (vests.has(key)) errors.push({ path: `${p}.vestId`, problem: "appears twice in this grant" }); vests.add(key);
        if (v.status === "vested") {
          if (v.date > d.asOf) errors.push({ path: `${p}.date`, problem: "is vested but dated after asOf" });
          if (!near(v.sharesHeld + v.sharesSold + v.sharesWithheld, v.shares, 0.01)) bad(p, "sharesHeld, sharesSold and sharesWithheld do not add up to shares");
          if (v.fmvUsd == null) warn(`${p}.fmvUsd`, "missing for a vested date");
          if (v.date >= salesCompleteSince && !near(sum(sales.filter((s) => s.grantId === g.grantId && s.vestId === v.vestId), (s) => s.shares), v.sharesSold, 0.01)) bad(`${p}.sharesSold`, "does not match the sales listed for it");
        } else if (v.sharesHeld || v.sharesSold || v.sharesWithheld) errors.push({ path: p, problem: `is ${v.status}, so held, sold and withheld must be 0` });
        else if (v.status === "scheduled" && v.date < d.asOf) warn(`${p}.date`, "is in the past but still scheduled");
      });
    });
    const ids = new Set<string>();
    sales.forEach((s, i) => {
      if (ids.has(s.saleId)) errors.push({ path: `data.sales[${i}].saleId`, problem: "appears twice" }); ids.add(s.saleId);
      if (!vests.has(`${s.grantId}|${s.vestId}`)) errors.push({ path: `data.sales[${i}]`, problem: "points to a grantId and vestId that are not listed" });
      if (s.date > d.asOf) errors.push({ path: `data.sales[${i}].date`, problem: "is after asOf" });
    });
    for (const sym of new Set([...grants.map((g) => g.symbol), ...positions.map((p) => p.symbol)])) {
      const p = positions.filter((x) => x.symbol === sym), held = sum(grants.filter((g) => g.symbol === sym), (g) => sum(g.vests, (v) => v.sharesHeld));
      if (p.length !== 1) errors.push({ path: "data.positions", problem: `needs exactly one line for each company in grants` });
      else if (!near(p[0].sharesHeld, held, 0.01)) bad(`data.positions[${positions.indexOf(p[0])}].sharesHeld`, "does not match the sum of sharesHeld in the vests");
    }
  } else if (d.dataset === "ibi") {
    const x = d.data, total = sum(x.positions, (p) => p.marketValueIls) + sum(x.cash, (c) => c.amountIls);
    if (!near(total, x.totalValueIls, Math.max(5, Math.abs(x.totalValueIls) * 0.005))) bad("data.totalValueIls", "does not match positions plus cash");
    x.positions.forEach((p, i) => {
      if (p.costBasis == null || p.costBasisIls == null) warn(`data.positions[${i}].costBasisIls`, "without both cost figures no gain or loss can be shown");
      else if (p.currency === "ILS" && !near(p.costBasis, p.costBasisIls, 1)) errors.push({ path: `data.positions[${i}].costBasisIls`, problem: "must equal costBasis for a shekel security. Check agorot" });
      if (p.kind === "fund" && p.equityShare == null) warn(`data.positions[${i}].equityShare`, "missing for a fund; it is shown as unknown");
    });
    x.taxYears.forEach((t, i) => {
      const at = `data.taxYears[${i}]`;
      if ((t.foreignGainsIls ?? 0) > t.gainsIls + 1) errors.push({ path: `${at}.foreignGainsIls`, problem: "is larger than gainsIls" });
      if ((t.foreignLossesIls ?? 0) > t.lossesIls + 1) errors.push({ path: `${at}.foreignLossesIls`, problem: "is larger than lossesIls" });
      if (Number(t.through.slice(0, 4)) !== t.year) errors.push({ path: `${at}.through`, problem: "is not in that year" });
      if (t.status === "final" && !t.through.endsWith("-12-31")) errors.push({ path: `${at}.through`, problem: "a final year ends on December 31" });
      if (t.lossCarriedInIls == null) warn(`${at}.lossCarriedInIls`, "unknown; the app counts it as 0 and says so");
    });
    (x.realized ?? []).forEach((r, i) => {
      if (r.gains != null && r.losses != null && !near(r.gains - r.losses, r.net, 1)) errors.push({ path: `data.realized[${i}].net`, problem: "is not gains minus losses" });
      if (Number(r.through.slice(0, 4)) !== r.year) errors.push({ path: `data.realized[${i}].through`, problem: "is not in that year" });
    });
    for (const y of [2025, 2026]) if (Number(d.asOf.slice(0, 4)) <= 2027 && !x.taxYears.some((t) => t.year === y)) warn("data.taxYears", `${y} is missing`);
  } else {
    const x = d.data, a = sum(x.assets, (v) => v.valueIls), l = sum(x.liabilities, (v) => v.balanceIls);
    if (!near(a, x.totals.assetsIls, 5)) bad("data.totals.assetsIls", "does not match the sum of the assets");
    if (!near(l, x.totals.liabilitiesIls, 5)) bad("data.totals.liabilitiesIls", "does not match the sum of the liabilities");
    if (!near(x.totals.assetsIls - x.totals.liabilitiesIls, x.totals.netWorthIls, 5)) bad("data.totals.netWorthIls", "is not assets minus liabilities");
    for (const c of ["rsu", "ibi"] as const) if (x.assets.filter((v) => v.covers === c).length !== 1) warn("data.assets", `${x.assets.some((v) => v.covers === c) ? "more than one line covers" : "no line covers"} ${c}`);
    if (new Set([...x.assets, ...x.liabilities].map((v) => v.id)).size !== x.assets.length + x.liabilities.length) errors.push({ path: "data", problem: "two lines share an id" });
    x.assets.forEach((v, i) => { if (["pension", "gemel", "study_fund"].includes(v.category) && v.equityShare == null) warn(`data.assets[${i}].equityShare`, "missing; this money is shown as unknown risk"); });
    if (!x.income.length) warn("data.income", "missing; the highest tax bracket is assumed");
  }
  return { errors, warnings };
}

export type Checked = { ok: true; value: Delivery; warnings: Problem[] } | { ok: false; problems: Problem[] };
/** Everything a delivery has to pass before a single figure is stored. */
export function check(raw: unknown, today: string): Checked {
  const screened: Problem[] = []; screen(raw, "", screened);
  if (screened.length) return { ok: false, problems: screened.slice(0, 40) };
  const p = delivery.safeParse(raw);
  if (!p.success) return { ok: false, problems: p.error.issues.slice(0, 40).map((i) => ({ path: pathOf(i.path), problem: explain(i) })) };
  // one day of grace, because Israel is ahead of the server's clock
  if (Date.parse(p.data.asOf) > Date.parse(today) + 86400_000) return { ok: false, problems: [{ path: "asOf", problem: "is in the future" }] };
  const { errors, warnings } = reconcile(p.data);
  return errors.length ? { ok: false, problems: errors.slice(0, 40) } : { ok: true, value: p.data, warnings: warnings.slice(0, 60) };
}
