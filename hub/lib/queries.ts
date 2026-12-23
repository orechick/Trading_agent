import { cache } from "react";
import { getSetting, getSnapshot, q } from "./db";
import { addMonths, currentMonth, dateLabel, monthRange, monthsDiff, stampLabel } from "./format";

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
}

export async function investmentAccounts(): Promise<InvestmentAccount[]> {
  const rows = await q<Record<string, unknown>>(
    `SELECT a.*, to_char(a.opened_on, 'YYYY-MM-DD') AS opened_on, s.value, s.value_ils, to_char(s.as_of, 'YYYY-MM-DD') AS as_of, s.source
     FROM investment_accounts a
     LEFT JOIN LATERAL (
       SELECT value, value_ils, as_of, source FROM investment_snapshots WHERE account_id = a.id ORDER BY as_of DESC LIMIT 1
     ) s ON true
     WHERE a.active ORDER BY a.kind, a.name`,
  );
  return rows.map((r) => ({
    ...(r as unknown as InvestmentAccount),
    monthly_deposit: Number(r.monthly_deposit),
    yearly_cap: r.yearly_cap === null ? null : Number(r.yearly_cap),
    shares: r.shares === null ? null : Number(r.shares),
    value: Number(r.value ?? 0),
    value_ils: Number(r.value_ils ?? 0),
  }));
}

export interface NetWorth {
  bank: number;
  bankSavings: number;
  bankSecurities: number;
  accounts: InvestmentAccount[];
  investments: number;
  liquidInvestments: number;
  mortgage: number;
  loans: number;
  assets: number;
  liabilities: number;
  net: number;
}

export const netWorth = cache(async (): Promise<NetWorth> => {
  const [bank, accounts, mortgage, loans, savings, securities] = await Promise.all([
    bankBalance(),
    investmentAccounts(),
    getSnapshot<Mortgage>("mortgage"),
    getSnapshot<{ loans: Loan[] }>("loans"),
    getSnapshot<{ savings: { balanceAmount?: number }[] }>("savings"),
    getSnapshot<{ investments: { investmentAccount?: { balanceAmount?: number } }[] }>("investments"),
  ]);
  const bankSavings = (savings?.data.savings ?? []).reduce((s, x) => s + Number(x.balanceAmount ?? 0), 0);
  const bankSecurities = (securities?.data.investments ?? []).reduce(
    (s, x) => s + Number(x.investmentAccount?.balanceAmount ?? 0),
    0,
  );
  const investments = accounts.reduce((s, a) => s + a.value_ils, 0);
  const liquidInvestments = accounts.filter((a) => a.liquid).reduce((s, a) => s + a.value_ils, 0);
  const mortgageDebt = Number(mortgage?.data.remainingPrincipalAmount ?? 0);
  const loanDebt = (loans?.data.loans ?? [])
    .filter((l) => l.type === "LOAN")
    .reduce((s, l) => s + Number(l.currentBalance ?? 0), 0);
  const assets = bank.total + bankSavings + bankSecurities + investments;
  const liabilities = mortgageDebt + loanDebt;
  return {
    bank: bank.total,
    bankSavings,
    bankSecurities,
    accounts,
    investments,
    liquidInvestments,
    mortgage: mortgageDebt,
    loans: loanDebt,
    assets,
    liabilities,
    net: assets - liabilities,
  };
});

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
        coalesce((SELECT md5(string_agg(account_id || ':' || as_of || ':' || value_ils, ',' ORDER BY account_id, as_of)) FROM investment_snapshots), '') AS v`,
  );
  return r.v;
}

export interface Stamps { bank: string; month: string; netWorth: string; investments: string }

/** "Updated …" labels for the key figures. A total is only as current as its oldest part, so that part is named. */
export const stamps = cache(async (): Promise<Stamps> => {
  const [bank, nw, sync] = await Promise.all([bankBalance(), netWorth(), q<{ at: Date | null }>("SELECT max(finished_at) AS at FROM sync_log WHERE ok")]);
  const month = stampLabel(sync[0].at);
  const dated = nw.accounts.filter((a) => a.as_of).sort((a, b) => a.as_of!.localeCompare(b.as_of!));
  const old = dated.filter((a) => monthsDiff(a.as_of!.slice(0, 7), currentMonth()) >= 2);
  const behind = old.length ? ` · ${old.length} חשבונות מ-${dateLabel(old[0].as_of)}` : "";
  const newest = dated.length ? stampLabel(dated[dated.length - 1].as_of) : "אין נתון";
  return { bank: stampLabel(bank.updated ?? sync[0].at), month, netWorth: month + behind, investments: newest + behind };
});
