/**
 * Israeli tax on company shares and securities, for an individual resident who is not a dealer or a holder of 10%.
 * An estimate for planning, not advice: the open questions are listed in NOTES and shown in the app.
 *
 * Every figure comes from one function, the tax of a whole year. What a sale costs is that year's tax with the sale
 * minus the tax without it, so brackets, surtax and losses fall into place without special cases.
 */
export interface YearRules { brackets: [number, number][]; surtaxFrom: number; surtax: number; capitalSurtax: number; capital: number; settled: boolean }

/** Up to this much salary a year, this rate. Checked on 2026-12-24 against the sources below. */
const B2025: [number, number][] = [[84_120, 0.1], [120_720, 0.14], [193_800, 0.2], [269_280, 0.31], [560_280, 0.35], [Infinity, 0.47]];
const B2026: [number, number][] = [[84_120, 0.1], [120_720, 0.14], [228_000, 0.2], [301_200, 0.31], [560_280, 0.35], [Infinity, 0.47]];
const base = { surtaxFrom: 721_560, surtax: 0.03, capitalSurtax: 0.02, capital: 0.25 };
const RULES: Record<number, YearRules> = { 2025: { ...base, brackets: B2025, settled: true }, 2026: { ...base, brackets: B2026, settled: true } };
/** Other years use the nearest known rules and say so. */
export const rulesOf = (year: number): YearRules => RULES[year] ?? { ...RULES[year < 2025 ? 2025 : 2026], settled: false };

export const SOURCES = [
  { title: "Surtax, Tax Authority instruction 5/2025", url: "https://www.gov.il/BlobFolder/policy/inst-05-2025/he/IncomeTax_inst-05-2025.pdf" },
  { title: "Tax brackets 2026", url: "https://adircpa.com/numbers/tax-brackets" },
  { title: "Section 102 and RSUs", url: "https://www.bshcpa.co.il/%D7%9E%D7%99%D7%A1%D7%95%D7%99-%D7%90%D7%95%D7%A4%D7%A6%D7%99%D7%95%D7%AA-%D7%95%D7%9E%D7%A0%D7%99%D7%95%D7%AA-%D7%9C%D7%A2%D7%95%D7%91%D7%93%D7%99%D7%9D/" },
  { title: "Offsetting capital losses", url: "https://www.klf.co.il/tax-updates/7-must-know-rules-on-how-to-offset-capital-losses-on-securities-in-israel-and-maximize-your-tax-benefits" },
  { title: "Losses, Tax Authority circular 10/2025", url: "https://www.gov.il/BlobFolder/policy/professional-directives-271125-1/he/IncomeTax_professional-directives-271125-1.pdf" },
];
export const NOTES = [
  "In the capital track, the average price of the 30 trading days before the grant is taxed as salary and the rest as a capital gain, once 24 months have passed since the grant was deposited with the trustee.",
  "Sold earlier, the whole amount is taxed as salary.",
  "Some plans count the 24 months differently. The date on the trustee's statement decides.",
  "National Insurance and health contributions are not included.",
  "Tax credits are not included. They do not change what one more sale costs.",
  "Israel has no fixed waiting period before buying a sold security back, but the Tax Authority may ignore a sale that was made only for tax (section 86).",
  "A loss carried to another year counts only if an annual return was filed for the year of the loss, and then only against gains, not dividends.",
  "Whether December 31 counts by trade day or by settlement day is not settled in the sources. Selling a few days earlier avoids the question.",
];

export interface Year {
  /** Taxable salary, without the amounts below. */
  salary: number;
  /** Realised gains and losses of the year, both positive. */
  gains: number; losses: number;
  /** Dividends and interest. */
  income: number;
  /** Losses from earlier years, confirmed by a filed return. */
  carriedIn: number;
}
export const emptyYear = (salary = 0): Year => ({ salary, gains: 0, losses: 0, income: 0, carriedIn: 0 });

/** What is left to tax after losses. This year's losses also reduce dividends and interest; older ones only gains. */
export function taxableCapital(y: Year) {
  const net = y.gains - y.losses, usedCarry = Math.min(Math.max(net, 0), y.carriedIn), rest = net - usedCarry;
  return { taxable: Math.max(0, rest + y.income), usedCarry, unusedLoss: Math.max(0, -(rest + y.income)), carryLeft: y.carriedIn - usedCarry };
}
export function yearTax(y: Year, r: YearRules) {
  let salaryTax = 0, from = 0;
  for (const [to, rate] of r.brackets) { if (y.salary > from) salaryTax += (Math.min(y.salary, to) - from) * rate; from = to; }
  const { taxable } = taxableCapital(y);
  const surtax = r.surtax * Math.max(0, y.salary + taxable - r.surtaxFrom) + r.capitalSurtax * Math.max(0, taxable - r.surtaxFrom);
  return { salaryTax, capitalTax: taxable * r.capital, surtax, total: salaryTax + taxable * r.capital + surtax };
}

/** Two parts of a sale: what is taxed like salary, and what is taxed as a gain (or a loss, when negative). */
export interface Taxed { salary: number; capital: number }
export const add = (y: Year, t: Taxed): Year => ({ ...y, salary: y.salary + t.salary, gains: y.gains + Math.max(0, t.capital), losses: y.losses + Math.max(0, -t.capital) });
/** The extra tax of a year when these amounts are added to it. */
export const extraTax = (y: Year, t: Taxed, r: YearRules) => yearTax(add(y, t), r).total - yearTax(y, r).total;

/**
 * Gain in shekels on something bought and sold in foreign currency. Only the real part counts: a rise of the currency is
 * exempt and a fall of it is no deductible loss. So it is the smaller of the two, and nothing when they disagree.
 */
export function realGain(cost: number, proceeds: number, fxBuy: number, fxSell: number): number {
  const nominal = proceeds * fxSell - cost * fxBuy, inCurrency = (proceeds - cost) * fxSell;
  return Math.sign(nominal) !== Math.sign(inCurrency) ? 0 : Math.abs(nominal) < Math.abs(inCurrency) ? nominal : inCurrency;
}

export type Plan = "102-capital" | "102-income" | "102-no-trustee" | "other" | "unknown";
export interface Lot { plan: Plan; shares: number; avg30: number | null; fmvVest: number | null; fxVest: number | null; longFrom: string | null }
/** How a sale of a lot on `day` is taxed. Null when a figure it depends on is missing. */
export function lotTaxed(l: Lot, price: number, fx: number, day: string): Taxed | null {
  const all = l.shares * price * fx;
  if (l.plan === "unknown") return null;
  if (l.plan === "102-income") return { salary: all, capital: 0 };
  if (l.plan === "102-capital") {
    if (!l.longFrom) return null;
    if (day < l.longFrom) return { salary: all, capital: 0 };
    if (l.avg30 == null) return null;
    const salary = l.shares * Math.min(l.avg30, price) * fx;
    return { salary, capital: all - salary };
  }
  // no trustee: the value at vesting was taxed as salary then, so only the change since counts
  if (l.fmvVest == null || l.fxVest == null) return null;
  return { salary: 0, capital: realGain(l.shares * l.fmvVest, l.shares * price, l.fxVest, fx) };
}

export function addMonths(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number), t = new Date(Date.UTC(y, m - 1 + n, 1)), last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last)); return t.toISOString().slice(0, 10);
}
/** First day the lot is taxed as a long-term holding. */
export function longTermFrom(g: { plan: Plan; grantDate: string; trusteeDepositDate: string | null; holdingPeriodEndsOn: string | null }): string | null {
  if (g.plan !== "102-capital") return null;
  return g.holdingPeriodEndsOn ?? addMonths(g.trusteeDepositDate ?? g.grantDate, 24);
}
