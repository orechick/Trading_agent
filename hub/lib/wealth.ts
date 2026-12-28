import { q } from "./db";
import { currentMonth, today } from "./format";
import { FUND_KINDS, fundFacts } from "./funds";
import { decision } from "./goals";
import { homeData, valueHome } from "./home";
import { debtGaps } from "./loans";
import { baseline, knownOn, netWorth, projection } from "./queries";
import { exposure, holdings } from "./rsu";
import { brokerSales, deadlines, positions, taxReports } from "./taxcentre";

const r = Math.round;
const r1 = (n: number) => Math.round(n * 10) / 10;

export interface WealthSnapshot {
  day: string; net: number; netLow: number; netHigh: number; assets: number; liabilities: number;
  lines: { label: string; value: number }[]; debts: { label: string; value: number | null }[];
  stockShare: number; usdShare: number; income: number; expense: number; toInvest: number; yearAhead: number | null; stale: string[];
}

/** The figures of the monthly picture, taken from the same calculations the screens use. */
export async function wealthNow(): Promise<WealthSnapshot> {
  const [nw, plan, base, ahead, list] = await Promise.all([netWorth(), decision(), baseline(), projection(currentMonth(), 13, null), holdings()]);
  const exp = await exposure(list);
  const sum = (f: (a: (typeof nw.accounts)[number]) => boolean) => r(nw.accounts.filter(f).reduce((s, a) => s + a.value_ils, 0));
  return {
    day: today(), net: r(nw.net), netLow: r(nw.netLow), netHigh: r(nw.netHigh), assets: r(nw.assets), liabilities: r(nw.liabilities),
    lines: [
      { label: "עו״ש וחיסכון בבנק", value: r(nw.bank + nw.bankSavings + nw.bankSecurities) },
      { label: "פנסיה, גמל והשתלמות", value: sum((a) => FUND_KINDS.includes(a.kind)) },
      { label: "תיקי השקעות ופיקדונות", value: sum((a) => a.kind === "brokerage" || a.kind === "deposit") },
      { label: "מניות מהעבודה (לפני מס)", value: sum((a) => a.kind === "rsu") },
      { label: "הדירה (אומדן)", value: r(nw.home) },
    ].filter((l) => l.value !== 0),
    debts: [
      { label: "משכנתא", value: r(nw.mortgage) },
      ...nw.debts.filter((d) => d.kind !== "mortgage").map((d) => ({ label: d.name, value: d.balance === null ? null : r(d.balance) })),
      { label: "חיובי אשראי שטרם ירדו", value: r(nw.cards) },
    ].filter((l) => l.value !== 0),
    stockShare: r1(exp.ofInvested), usdShare: r1(exp.usdOfInvested), income: r(base.income), expense: r(base.expense), toInvest: r(plan.toInvest),
    yearAhead: ahead[12].balance === null ? null : r(ahead[12].balance),
    stale: nw.accounts.filter((a) => a.kind !== "real_estate" && knownOn(a) && (Date.now() - Date.parse(knownOn(a)!)) / 86_400_000 > 36).map((a) => a.name),
  };
}

/** Keeps this month's picture; the last day of each month stays for good. */
export async function saveWealthSnapshot(): Promise<void> {
  await q("INSERT INTO wealth_snapshots (month, data) VALUES ($1, $2) ON CONFLICT (month) DO UPDATE SET data = EXCLUDED.data, updated_at = now()", [currentMonth(), JSON.stringify(await wealthNow())]);
}

/** The household as data, for the Trading Agent's tax and investment optimisation. Unknown figures are null. */
export async function household() {
  const [nw, plan, list, tax, pos, dates, home, trades] = await Promise.all([netWorth(), decision(), holdings(), taxReports(), positions(), deadlines(), homeData(), brokerSales()]);
  const exp = await exposure(list);
  const v = valueHome(home);
  return {
    schemaVersion: 1, asOf: new Date().toISOString(), currency: "ILS",
    netWorth: {
      gross: r(nw.assets), liabilities: r(nw.liabilities), net: r(nw.net), netRange: { low: r(nw.netLow), high: r(nw.netHigh) }, bank: r(nw.bank + nw.bankSavings + nw.bankSecurities), invested: r(nw.investments),
      home: nw.home ? { value: r(nw.home), low: r(nw.homeLow), high: r(nw.homeHigh), confidence: v?.confidence ?? null } : null,
    },
    pension: nw.accounts.filter((a) => FUND_KINDS.includes(a.kind)).map((a) => {
      const f = fundFacts(a);
      return { provider: a.provider, name: a.name, kind: a.aggregate ? "provider_total" : a.kind, balance: r(a.value_ils), asOf: a.as_of, pulledOn: a.pulled_on, source: a.source, track: f.track ?? null, feeFromBalancePct: f.feeFromBalancePct ?? null, feeFromDepositsPct: f.feeFromDepositsPct ?? null, expectedPensionMonthly: f.expectedPensionMonthly ?? null, liquidFrom: f.liquidFrom ?? null };
    }),
    liabilities: [
      ...nw.debts.map((d) => ({ name: d.name, kind: d.kind, balance: d.balance === null ? null : r(d.balance), ratePct: d.rate_pct, rateType: d.rate_type, monthlyPayment: d.monthly_payment, endDate: d.end_on, missing: debtGaps(d).length > 0 })),
      { name: "card charges not yet billed", kind: "card", balance: r(nw.cards), ratePct: 0, rateType: null, monthlyPayment: null, endDate: null, missing: false },
    ],
    employerStock: list.map((h) => ({
      symbol: h.account.symbol, broker: h.account.provider || null, verified: h.verified, verifiedOn: h.account.verified_on, shares: h.account.shares, priceUsd: r1(h.price * 100) / 100, valueIls: r(h.account.value_ils), priceDate: h.account.as_of,
      // Before the broker's data arrives the share count is the user's estimate, and may include unvested shares.
      // 0 when the broker says nothing is left to vest, null when it is not known.
      unvestedShares: h.settled ? 0 : h.verified && h.vests.length ? h.coming.reduce((s, v) => s + v.shares, 0) : null, note: h.account.broker_note,
      vestCalendar: h.coming.map(({ vest_on, shares }) => ({ date: vest_on, shares })),
      lots: h.vests.map((x) => ({ grantRef: x.grant_ref, grantDate: x.granted_on, fmvAtGrantUsd: x.grant_fmv, taxTrack: x.tax_track, vestDate: x.vest_on, shares: x.shares, vested: x.vested, projected: x.projected, fmvAtVestUsd: x.vest_fmv, sharesWithheld: x.shares_withheld, taxWithheldUsd: x.tax_withheld_usd, capitalTrackFrom: x.capital_from })),
      sales: h.sales.map((s) => ({ date: s.sold_on, shares: s.shares, priceUsd: s.price, grantRef: s.grant_ref, proceedsUsd: s.proceeds_usd, feesUsd: s.fees_usd, taxWithheldIls: s.tax_withheld_ils, realisedGainUsd: s.gain_usd, ordinaryIncomeUsd: s.ordinary_usd, capitalGainUsd: s.capital_usd })),
      grants: h.grants.map((g) => ({ grantRef: g.grant_ref, planType: g.plan_type, grantDate: g.granted_on, sharesGranted: g.shares, sharesVested: g.vested, sharesHeld: g.left, fmvAtGrantUsd: g.grant_fmv, taxTrack: g.tax_track, capitalTrackFrom: g.capital_from })),
      sellableFrom: h.blockedUntil,
      missing: h.missing.length > 0, missingFields: h.missing,
      // Fixed count × live price × exchange rate, computed daily; the broker is not read again on a schedule.
      usdIls: r1(h.rate * 1000) / 1000, optionalRecheckOn: h.recheckOn,
    })),
    concentration: { employerStockPctOfInvested: r1(exp.ofInvested), employerStockPctOfNetWorth: r1(exp.ofNet), directUsdPctOfInvested: r1(exp.usdOfInvested) },
    brokerage: nw.accounts.filter((a) => a.kind === "brokerage").map((a) => ({ name: a.name, provider: a.provider, valueIls: r(a.value_ils), asOf: a.as_of, note: a.broker_note, positions: pos.filter((p) => p.account_id === a.id).map((p) => ({ symbol: p.symbol, quantity: p.quantity, value: p.value, currency: p.currency, costBasis: p.cost, unrealisedGain: p.gain })) })),
    tax: tax.map((t) => ({ account: t.account, year: t.year, currency: t.currency, realisedGain: t.realised_gain, realisedLoss: t.realised_loss, taxWithheld: t.tax_withheld, dividends: t.dividends, dividendTax: t.dividend_tax, interest: t.interest, lossCarriedForward: t.loss_carried, form867Received: t.form_867, asOf: t.as_of, note: t.note })),
    brokerageSales: trades.map((t) => ({ account: t.account, date: t.sold_on, symbol: t.symbol, quantity: t.quantity, proceeds: t.proceeds, realisedGain: t.gain, currency: t.currency, note: t.note })),
    deadlines: dates.filter((d) => !d.done).map((d) => ({ title: d.title, dueDate: d.due_on, note: d.note })),
    capacity: { additionalMonthlyInvestable: r(plan.toInvest), lumpSumInvestable: r(plan.cap.lumpSumAvailable), typicalIncome: r(plan.cap.baseline.income), typicalExpense: r(plan.cap.baseline.expense), emergencyGap: r(plan.cap.emergencyGap) },
  };
}
