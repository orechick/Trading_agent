import { cache } from "react";
import { getSetting, getSnapshot, q } from "./db";
import { addMonths, currentMonth, dateLabel, monthRange, monthsDiff, stampLabel, today } from "./format";
import { debts, type Debt } from "./loans";

/** Money moved into / out of investment and savings products — a transfer, not consumption. */
export const INVEST_SQL = `(coalesce(t.category,'') = 'השקעה וחיסכון' OR coalesce(t.expense_type,'') = 'השקעה וחיסכון')`;

export interface MonthSummary {
  month: string;
  income: number;
  expense: number;
  fixedExpense: number;
  variableExpense: number;
  investOut: number;
  investIn: number;
  net: number;
  count: number;
}

export async function monthSummaries(from: string, to: string): Promise<MonthSummary[]> {
  const rows = await q<Record<string, string>>(
    `SELECT t.cashflow_month AS month,
        coalesce(sum(t.amount) FILTER (WHERE t.is_income AND NOT ${INVEST_SQL}), 0) AS income,
        coalesce(sum(t.amount) FILTER (WHERE NOT t.is_income AND NOT ${INVEST_SQL}), 0) AS expense,
        coalesce(sum(t.amount) FILTER (WHERE NOT t.is_income AND NOT ${INVEST_SQL} AND t.actual_type = 'fixed'), 0) AS fixed_expense,
        coalesce(sum(t.amount) FILTER (WHERE NOT t.is_income AND ${INVEST_SQL}), 0) AS invest_out,
        coalesce(sum(t.amount) FILTER (WHERE t.is_income AND ${INVEST_SQL}), 0) AS invest_in,
        count(*) AS count
     FROM cash_tx t
     WHERE NOT t.excluded AND t.cashflow_month BETWEEN $1 AND $2
     GROUP BY 1 ORDER BY 1`,
    [from, to],
  );
  const byMonth = new Map(rows.map((r) => [r.month, r]));
  return monthRange(from, monthsDiff(from, to) + 1).map((month) => {
    const r = byMonth.get(month);
    const income = Number(r?.income ?? 0);
    const expense = Number(r?.expense ?? 0);
    const fixedExpense = Number(r?.fixed_expense ?? 0);
    return {
      month,
      income,
      expense,
      fixedExpense,
      variableExpense: expense - fixedExpense,
      investOut: Number(r?.invest_out ?? 0),
      investIn: Number(r?.invest_in ?? 0),
      net: income - expense,
      count: Number(r?.count ?? 0),
    };
  });
}

export const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

export interface Baseline {
  income: number;
  expense: number;
  net: number;
  investOut: number;
  months: string[];
}

/** A typical month: the median of the last (up to) six complete months, so one-off transfers don't skew it. */
export const baseline = cache(async (): Promise<Baseline> => {
  const now = currentMonth();
  const all = await monthSummaries(addMonths(now, -6), addMonths(now, -1));
  const full = all.filter((m) => m.count > 0);
  const income = median(full.map((m) => m.income));
  const expense = median(full.map((m) => m.expense));
  return {
    income,
    expense,
    net: income - expense,
    investOut: median(full.map((m) => m.investOut)),
    months: full.map((m) => m.month),
  };
});

export const bankBalance = cache(async (): Promise<{ total: number; updated: string | null; accounts: BankAccount[] }> => {
  const snap = await getSnapshot<{ balances: BankAccount[] }>("balances");
  const accounts = snap?.data.balances ?? [];
  return {
    total: accounts.reduce((s, a) => s + Number(a.balance || 0), 0),
    updated: accounts[0]?.lastUpdated ?? null,
    accounts,
  };
});

export interface BankAccount {
  source: string;
  accountNickname: string | null;
  accountNumberHash: string | null;
  balance: number;
  lastUpdated: string;
}

export interface PlanItem {
  id: number;
  title: string;
  kind: "income" | "expense";
  amount: number;
  month: string;
  repeat_months: number;
  project_id: number | null;
  scenario_id: number | null;
  done: boolean;
  project_name?: string | null;
}

export async function planItems(): Promise<PlanItem[]> {
  const rows = await q<PlanItem & { amount: string }>(
    `SELECT p.*, pr.name AS project_name FROM plan_items p LEFT JOIN projects pr ON pr.id = p.project_id ORDER BY p.month, p.id`,
  );
  return rows.map((r) => ({ ...r, amount: Number(r.amount) }));
}

export interface Spread {
  id: number;
  title: string;
  total: number;
  source_month: string | null;
  start_month: string;
  months: number;
  transaction_id: string | null;
}

export async function spreads(): Promise<Spread[]> {
  const rows = await q<Spread & { total: string }>("SELECT * FROM spreads ORDER BY start_month, id");
  return rows.map((r) => ({ ...r, total: Number(r.total) }));
}

export interface Scenario {
  id: number;
  name: string;
  income_pct: number;
  expense_pct: number;
  notes: string | null;
}

export async function scenarios(): Promise<Scenario[]> {
  const rows = await q<Scenario & { income_pct: string; expense_pct: string }>("SELECT * FROM scenarios ORDER BY id");
  return rows.map((r) => ({ ...r, income_pct: Number(r.income_pct), expense_pct: Number(r.expense_pct) }));
}

export async function plannedDeposits(): Promise<number> {
  const r = await q<{ s: string }>("SELECT coalesce(sum(monthly_deposit),0) AS s FROM investment_accounts WHERE active");
  return Number(r[0].s);
}

export interface ProjectionMonth {
  month: string;
  status: "past" | "current" | "future";
  income: number;
  expense: number;
  planIncome: number;
  planExpense: number;
  deposits: number;
  net: number;
  spreadAdj: number;
  managedNet: number;
  balance: number | null;
  items: PlanItem[];
}

/**
 * Monthly cashflow for a window: actuals for past months, baseline + plan for future ones.
 * `spreadAdj` moves a large income out of the month it landed in and hands it back in equal monthly parts.
 */
export async function projection(start: string, count: number, scenarioId: number | null): Promise<ProjectionMonth[]> {
  const now = currentMonth();
  const months = monthRange(start, count);
  const [actuals, base, items, spreadList, scen, deposits, bank] = await Promise.all([
    monthSummaries(start, months[months.length - 1]),
    baseline(),
    planItems(),
    spreads(),
    scenarios(),
    plannedDeposits(),
    bankBalance(),
  ]);
  const scenario = scen.find((s) => s.id === scenarioId);
  const incomeFactor = 1 + (scenario?.income_pct ?? 0) / 100;
  const expenseFactor = 1 + (scenario?.expense_pct ?? 0) / 100;
  const activeItems = items.filter((i) => i.scenario_id === null || i.scenario_id === scenarioId);

  let balance: number | null = null;
  return months.map((month, idx) => {
    const a = actuals[idx];
    const status = month < now ? "past" : month === now ? "current" : "future";
    const monthItems = activeItems.filter((i) => {
      const d = monthsDiff(i.month, month);
      return d >= 0 && d < i.repeat_months;
    });
    const open = monthItems.filter((i) => !i.done);
    let income = a.income;
    let expense = a.expense;
    let planIncome = 0;
    let planExpense = 0;
    let dep = a.investOut - a.investIn;
    if (status === "future") {
      income = base.income * incomeFactor;
      expense = base.expense * expenseFactor;
      dep = deposits;
    } else if (status === "current") {
      income = Math.max(a.income, base.income * incomeFactor);
      expense = Math.max(a.expense, base.expense * expenseFactor);
      dep = Math.max(dep, deposits);
    }
    if (status !== "past") {
      planIncome = open.filter((i) => i.kind === "income").reduce((s, i) => s + i.amount, 0);
      planExpense = open.filter((i) => i.kind === "expense").reduce((s, i) => s + i.amount, 0);
    }
    const net = income + planIncome - expense - planExpense;
    let spreadAdj = 0;
    for (const s of spreadList) {
      if (s.source_month === month) spreadAdj -= s.total;
      const d = monthsDiff(s.start_month, month);
      if (d >= 0 && d < s.months) spreadAdj += s.total / s.months;
    }
    if (status === "current") {
      const actualSoFar = a.net - (a.investOut - a.investIn);
      balance = bank.total + (net - dep - actualSoFar);
    } else if (status === "future" && balance !== null) {
      balance += net - dep;
    } else if (status === "future") {
      balance = bank.total + net - dep;
    }
    return {
      month,
      status,
      income,
      expense,
      planIncome,
      planExpense,
      deposits: dep,
      net,
      spreadAdj,
      managedNet: net + spreadAdj,
      balance: status === "past" ? null : balance,
      items: monthItems,
    };
  });
}

export interface Mortgage {
  hasMortgageData: boolean;
  monthlyPayment?: number;
  remainingPrincipalAmount?: number;
  totalRemainingAmount?: number;
  remainingInterestAmount?: number;
  parts?: { remainingAmount: number; remainingMonths: number | null; mortgageType: string; interestRates: Record<string, number> | null }[];
}

export interface Loan {
  type: string;
  bankIdentifier: string;
  name?: string;
  currentBalance?: number;
  combinedRate?: number;
  endDate?: string;
}

export interface InvestmentAccount {
  id: number;
  name: string;
  provider: string;
  kind: string;
  owner: string;
  currency: string;
  liquid: boolean;
  monthly_deposit: number;
  yearly_cap: number | null;
  notes: string | null;
  active: boolean;
  value_ils: number;
  value: number;
  as_of: string | null;
  source: string | null;
  opened_on: string | null;
  symbol: string | null;
  shares: number | null;
  shares_estimated: boolean;
  verified_on: string | null;
  unvested_shares: number | null;
  broker_note: string | null;
  external_ref: string | null;
  /** When the value was fetched; as_of is the day it is correct for. */
  pulled_on: string | null;
  details: Record<string, unknown> | null;
  aggregate: boolean;
  counted: boolean;
  /** False for a fund that its provider's newer total already covers, and for money that is only tracked. */
  included: boolean;
}

/** The day a value was last confirmed: the price date when the Hub computes it from a live price; else its pull date, unless the report was already old then (same rule as account_values). */
export const knownOn = (a: Pick<InvestmentAccount, "pulled_on" | "as_of" | "source">): string | null => {
  if (!a.pulled_on || !a.as_of || a.source === "market") return a.as_of;
  const published = new Date(Date.parse(a.as_of) + 45 * 86_400_000).toISOString().slice(0, 10);
  return a.pulled_on < published ? a.pulled_on : published;
};

export const investmentAccounts = cache(async (): Promise<InvestmentAccount[]> => {
  const rows = await q<Record<string, unknown>>(
    `SELECT a.*, to_char(a.opened_on, 'YYYY-MM-DD') AS opened_on, to_char(a.verified_on, 'YYYY-MM-DD') AS verified_on, s.value, s.value_ils,
        to_char(s.as_of, 'YYYY-MM-DD') AS as_of, to_char(s.pulled_on, 'YYYY-MM-DD') AS pulled_on, s.source, s.details, coalesce(s.included, a.counted) AS included
     FROM investment_accounts a LEFT JOIN account_values($1) s ON s.account_id = a.id
     WHERE a.active ORDER BY a.kind, a.name`,
    [today()],
  );
  return rows.map((r) => ({
    ...(r as unknown as InvestmentAccount),
    monthly_deposit: Number(r.monthly_deposit),
    yearly_cap: r.yearly_cap === null ? null : Number(r.yearly_cap),
    shares: r.shares === null ? null : Number(r.shares),
    value: Number(r.value ?? 0),
    value_ils: Number(r.value_ils ?? 0),
  }));
});

export interface NetWorth {
  bank: number;
  bankSavings: number;
  bankSecurities: number;
  /** The accounts that make up the total. */
  accounts: InvestmentAccount[];
  /** Tracked but not added: single funds covered by a newer provider total, closed funds, the children's savings. */
  otherAccounts: InvestmentAccount[];
  /** Everything invested or saved, without the home. */
  investments: number;
  liquidInvestments: number;
  home: number;
  /** The home estimate's range; equal to its value when a single value was entered. */
  homeLow: number;
  homeHigh: number;
  debts: Debt[];
  mortgage: number;
  loans: number;
  /** Card purchases already made that the bank has not charged yet. */
  cards: number;
  assets: number;
  liabilities: number;
  net: number;
  netLow: number;
  netHigh: number;
}

/** The one balance sheet. Every screen, the monthly snapshot and the Trading Agent read it from here. */
export const netWorth = cache(async (): Promise<NetWorth> => {
  const [bank, all, debtRows, savings, securities, card] = await Promise.all([
    bankBalance(),
    investmentAccounts(),
    debts(),
    getSnapshot<{ savings: { balanceAmount?: number }[] }>("savings"),
    getSnapshot<{ investments: { investmentAccount?: { balanceAmount?: number } }[] }>("investments"),
    q<{ s: string }>(
      `SELECT coalesce(sum(CASE WHEN is_income THEN -amount ELSE amount END), 0) AS s FROM transactions
       WHERE source_type = 'creditCard' AND billing_date > $1 AND NOT is_excluded`, [today()]),
  ]);
  const sum = (xs: InvestmentAccount[]) => xs.reduce((s, a) => s + a.value_ils, 0);
  const bankSavings = (savings?.data.savings ?? []).reduce((s, x) => s + Number(x.balanceAmount ?? 0), 0);
  const bankSecurities = (securities?.data.investments ?? []).reduce((s, x) => s + Number(x.investmentAccount?.balanceAmount ?? 0), 0);
  const accounts = all.filter((a) => a.included);
  const homes = accounts.filter((a) => a.kind === "real_estate");
  const invested = accounts.filter((a) => a.kind !== "real_estate");
  const home = sum(homes);
  const bound = (key: "low" | "high") => homes.reduce((s, a) => s + Number(a.details?.[key] ?? a.value_ils), 0);
  const owed = (kinds: (k: string) => boolean) => debtRows.filter((d) => kinds(d.kind)).reduce((s, d) => s + (d.balance ?? 0), 0);
  const mortgage = owed((k) => k === "mortgage");
  const loans = owed((k) => k !== "mortgage");
  const cards = Math.max(0, Number(card[0].s));
  const investments = sum(invested);
  const assets = bank.total + bankSavings + bankSecurities + investments + home;
  const liabilities = mortgage + loans + cards;
  const net = assets - liabilities;
  const [homeLow, homeHigh] = [bound("low"), bound("high")];
  return {
    bank: bank.total, bankSavings, bankSecurities, accounts, otherAccounts: all.filter((a) => !a.included), investments,
    liquidInvestments: sum(invested.filter((a) => a.liquid)), home, homeLow, homeHigh,
    debts: debtRows, mortgage, loans, cards, assets, liabilities, net, netLow: net - home + homeLow, netHigh: net - home + homeHigh,
  };
});

/** Month-end value of everything included, from the same rule as today's net worth. */
export const accountHistory = (months: number, homeToo = false) =>
  q<{ month: string; total: string }>(
    `SELECT to_char(m.d, 'YYYY-MM') AS month, coalesce(sum(v.value_ils), 0) AS total
     FROM generate_series(date_trunc('month', current_date) - make_interval(months => $1::int - 1), date_trunc('month', current_date), interval '1 month') m(d)
     LEFT JOIN LATERAL (SELECT x.value_ils FROM account_values((m.d + interval '1 month - 1 day')::date) x JOIN investment_accounts a ON a.id = x.account_id
                        WHERE x.included AND ($2 OR a.kind <> 'real_estate')) v ON true
     GROUP BY 1 ORDER BY 1`,
    [months, homeToo],
  );

export interface Capacity {
  asOf: string;
  baseline: Baseline;
  monthlySurplus: number;
  currentMonthlyDeposits: number;
  plannedMonthlyDeposits: number;
  /** Deposits already taken off the surplus: the larger of those set up and those really made. */
  committedMonthly: number;
  /** Set aside each month to complete the safety cushion within a year. */
  cushionMonthly: number;
  emergencyMonths: number;
  emergencyTarget: number;
  liquidNow: number;
  emergencyGap: number;
  plannedNetNext12: number;
  reserveMonthly: number;
  additionalMonthly: number;
  lumpSumAvailable: number;
  lowestProjectedBalance: number;
}

/** How much more can go to investments each month without touching the safety cushion or planned spending. */
export const capacity = cache(async (): Promise<Capacity> => {
  const now = currentMonth();
  const [base, bank, nw, proj, emergencyMonths, deposits] = await Promise.all([
    baseline(),
    bankBalance(),
    netWorth(),
    projection(now, 13, null),
    getSetting<number>("emergency_months", 4),
    plannedDeposits(),
  ]);
  const emergencyTarget = base.expense * emergencyMonths;
  const liquidNow = bank.total + nw.bankSavings;
  const emergencyGap = Math.max(0, emergencyTarget - liquidNow);
  const future = proj.slice(1);
  const plannedNetNext12 = future.reduce((s, m) => s + m.planExpense - m.planIncome, 0);
  const reserveMonthly = Math.max(0, plannedNetNext12) / 12;
  // Money already flowing to pension/gemel/investments each month is not free cash, whether or not it was planned.
  const committed = Math.max(deposits, base.investOut, 0);
  const cushionMonthly = emergencyGap / 12;
  const additionalMonthly = Math.max(0, base.net - committed - reserveMonthly - cushionMonthly);
  const lowest = Math.min(...proj.map((m) => m.balance ?? Infinity));
  const lumpSumAvailable = Math.max(0, (Number.isFinite(lowest) ? lowest : liquidNow) - emergencyTarget);
  return {
    asOf: new Date().toISOString(),
    baseline: base,
    monthlySurplus: base.net,
    currentMonthlyDeposits: base.investOut,
    plannedMonthlyDeposits: deposits,
    committedMonthly: committed,
    cushionMonthly,
    emergencyMonths,
    emergencyTarget,
    liquidNow,
    emergencyGap,
    plannedNetNext12,
    reserveMonthly,
    additionalMonthly,
    lumpSumAvailable,
    lowestProjectedBalance: Number.isFinite(lowest) ? lowest : liquidNow,
  };
});

/** Changes whenever a sync finishes or an account gets a new value, so open pages know to refresh. */
export async function dataVersion(): Promise<string> {
  const [r] = await q<{ v: string }>(
    `SELECT coalesce((SELECT max(id) FROM sync_log WHERE finished_at IS NOT NULL), 0) || '-' ||
        coalesce((SELECT max(id) FROM ingest_log), 0) || '-' ||
        coalesce((SELECT md5(string_agg(account_id || ':' || as_of || ':' || value_ils, ',' ORDER BY account_id, as_of)) FROM investment_snapshots), '') AS v`,
  );
  return r.v;
}

/** A pulled value older than this is called stale everywhere. */
export const STALE_DAYS = 35;

export interface Stamps { bank: string; month: string; netWorth: string; investments: string }

/** "Updated …" labels for the key figures. A total is only as current as its oldest part, so that part is named. */
export const stamps = cache(async (): Promise<Stamps> => {
  const [bank, nw, sync] = await Promise.all([bankBalance(), netWorth(), q<{ at: Date | null }>("SELECT max(finished_at) AS at FROM sync_log WHERE ok")]);
  const month = stampLabel(sync[0].at);
  const dated = nw.accounts.filter((a) => a.as_of && a.kind !== "real_estate").sort((a, b) => knownOn(a)!.localeCompare(knownOn(b)!));
  const old = dated.filter((a) => (Date.now() - Date.parse(knownOn(a)!)) / 86_400_000 > STALE_DAYS + 1);
  const behind = old.length ? ` · ${old.length === 1 ? "חשבון אחד" : `${old.length} חשבונות`} מ-${dateLabel(knownOn(old[0]))}` : "";
  const newest = dated.length ? stampLabel(knownOn(dated[dated.length - 1])) : "אין נתון";
  return { bank: stampLabel(bank.updated ?? sync[0].at), month, netWorth: month + behind, investments: newest + behind };
});
