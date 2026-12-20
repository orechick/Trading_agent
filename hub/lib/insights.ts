import { q } from "./db";
import { addMonths, currentMonth } from "./format";
import { INVEST_SQL } from "./queries";

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

export interface BudgetRow {
  category: string;
  spent: number;
  prev: number;
  typical: number;
  budget: number | null;
  /** Share of the budget used so far; null without a budget. */
  used: number | null;
  /** Spending pace this month projected to month end. */
  projected: number;
  status: "over" | "pace" | "ok" | "none";
  trendPct: number | null;
}

/** Spending per category for one month, against its budget, last month and a typical (median) month. */
export async function budgetRows(month: string): Promise<BudgetRow[]> {
  const from = addMonths(month, -6);
  const [rows, budgets] = await Promise.all([
    q<{ category: string; month: string; total: string }>(
      `SELECT coalesce(t.category, 'ללא קטגוריה') AS category, t.cashflow_month AS month, sum(t.amount) AS total
       FROM transactions t
       WHERE NOT t.is_income AND NOT t.is_excluded AND NOT ${INVEST_SQL} AND t.cashflow_month BETWEEN $1 AND $2
       GROUP BY 1, 2`,
      [from, month],
    ),
    q<{ category: string; monthly: string }>("SELECT category, monthly FROM category_budgets"),
  ]);
  const budget = new Map(budgets.map((b) => [b.category, Number(b.monthly)]));
  const cats = new Set([...rows.map((r) => r.category), ...budget.keys()]);
  const pastMonths = Array.from({ length: 6 }, (_, i) => addMonths(month, -6 + i));
  const isCurrent = month === currentMonth();
  const now = new Date();
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const elapsed = isCurrent ? Math.max(1, now.getDate()) / daysInMonth : 1;

  return [...cats]
    .map((category) => {
      const of = (m: string) => Number(rows.find((r) => r.category === category && r.month === m)?.total ?? 0);
      const spent = of(month);
      const prev = of(addMonths(month, -1));
      const typical = median(pastMonths.map(of));
      const b = budget.get(category) ?? null;
      // Fixed bills land at once; only extrapolate when the month is young and spending already runs ahead of typical.
      const projected = isCurrent && spent < typical ? Math.max(spent, typical) : isCurrent ? spent / Math.max(elapsed, 0.5) : spent;
      const status: BudgetRow["status"] = b == null ? "none" : spent > b ? "over" : projected > b * 1.05 ? "pace" : "ok";
      return {
        category,
        spent,
        prev,
        typical,
        budget: b,
        used: b ? spent / b : null,
        projected,
        status,
        trendPct: prev > 0 ? ((spent - prev) / prev) * 100 : null,
      };
    })
    .filter((r) => r.spent > 0 || r.typical > 0 || r.budget != null)
    .sort((a, b) => b.spent - a.spent || b.typical - a.typical);
}

export interface SeasonalSpike {
  category: string;
  month: string; // the upcoming YYYY-MM it is expected in
  expected: number;
  typical: number;
  extra: number;
  years: number;
}

/**
 * Categories that jump in the same calendar month every year (school fees in September, insurance in January…).
 * Looks at the last 24 months and reports the spikes expected in the next `ahead` months.
 */
export async function seasonalSpikes(ahead = 4): Promise<SeasonalSpike[]> {
  const now = currentMonth();
  const rows = await q<{ category: string; month: string; total: string }>(
    `SELECT coalesce(t.category, 'ללא קטגוריה') AS category, t.cashflow_month AS month, sum(t.amount) AS total
     FROM transactions t
     WHERE NOT t.is_income AND NOT t.is_excluded AND NOT ${INVEST_SQL} AND t.cashflow_month BETWEEN $1 AND $2
     GROUP BY 1, 2`,
    [addMonths(now, -24), addMonths(now, -1)],
  );
  const byCat = new Map<string, Map<string, number>>();
  for (const r of rows) {
    if (!byCat.has(r.category)) byCat.set(r.category, new Map());
    byCat.get(r.category)!.set(r.month, Number(r.total));
  }
  const out: SeasonalSpike[] = [];
  for (const [category, months] of byCat) {
    const all = Array.from({ length: 24 }, (_, i) => months.get(addMonths(now, -24 + i)) ?? 0);
    const typical = median(all);
    for (let k = 1; k <= ahead; k++) {
      const target = addMonths(now, k);
      const sameMonth = [months.get(addMonths(target, -12)), months.get(addMonths(target, -24))].filter((v): v is number => v != null);
      const spikes = sameMonth.filter((v) => v > Math.max(typical * 1.6, typical + 800));
      if (!spikes.length) continue;
      const expected = spikes.reduce((s, v) => s + v, 0) / spikes.length;
      out.push({ category, month: target, expected, typical, extra: expected - typical, years: spikes.length });
    }
  }
  return out.sort((a, b) => a.month.localeCompare(b.month) || b.extra - a.extra);
}

export interface LargeExpense {
  name: string;
  category: string | null;
  lastDate: string;
  amount: number;
  dueDate: string;
  daysLeft: number;
  bucket: 30 | 60 | 90 | null;
  planned: boolean;
  installments: boolean;
}

/**
 * One-off large payments from the last year (annual insurance, licence, arnona discount, camp…) that are likely to
 * come back around the same date. Monthly bills are left out: a payee seen in three or more months is not "large".
 */
export async function largeExpenses(threshold = 2000): Promise<LargeExpense[]> {
  const rows = await q<{ name: string; category: string | null; d: string; amount: string; months: string; inst: boolean; planned: boolean }>(
    `WITH big AS (
       SELECT DISTINCT ON (t.business_name) t.business_name AS name, t.category, t.tx_date, t.amount, t.is_installment
       FROM transactions t
       WHERE NOT t.is_income AND NOT t.is_excluded AND NOT ${INVEST_SQL} AND t.amount >= $1
         AND t.tx_date BETWEEN (current_date - interval '13 months') AND (current_date - interval '2 months') AND t.business_name <> ''
       ORDER BY t.business_name, t.amount DESC)
     SELECT b.name, b.category, to_char(b.tx_date, 'YYYY-MM-DD') AS d, b.amount, b.is_installment AS inst,
       (SELECT count(DISTINCT x.cashflow_month) FROM transactions x WHERE x.business_name = b.name AND x.tx_date >= current_date - interval '13 months') AS months,
       EXISTS (SELECT 1 FROM plan_items p WHERE p.kind = 'expense' AND p.title ILIKE '%' || left(b.name, 12) || '%'
               AND p.month >= to_char(current_date, 'YYYY-MM')) AS planned
     FROM big b`,
    [threshold],
  );
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return rows
    .filter((r) => Number(r.months) < 3)
    .map((r) => {
      const due = new Date(r.d);
      due.setFullYear(due.getFullYear() + 1);
      const daysLeft = Math.round((due.getTime() - today.getTime()) / 86_400_000);
      const bucket = daysLeft <= 30 ? 30 : daysLeft <= 60 ? 60 : daysLeft <= 90 ? 90 : null;
      return {
        name: r.name,
        category: r.category,
        lastDate: r.d,
        amount: Number(r.amount),
        dueDate: due.toISOString().slice(0, 10),
        daysLeft,
        bucket: daysLeft < -15 ? null : bucket,
        planned: r.planned,
        installments: r.inst,
      } as LargeExpense;
    })
    .filter((r) => r.daysLeft >= -15)
    .sort((a, b) => a.daysLeft - b.daysLeft);
}
