import { getSetting, q } from "./db";
import { currentMonth } from "./format";
import { RULE_JOIN } from "./rules";

/** Tax payments are not business expenses: they are reported apart so the P&L is profit before tax. */
export function taxKind(name: string): "vat" | "income" | "bl" | null {
  if (/מ\. ?ע\. ?מ|מע"?מ|מע״מ/.test(name)) return "vat";
  if (/מס הכנסה/.test(name)) return "income";
  if (/ביטוח לאומי/.test(name)) return "bl";
  return null;
}
export const TAX_LABEL = { vat: "מע״מ", income: "מקדמות מס הכנסה", bl: "ביטוח לאומי" } as const;

export interface TaxRates { vat: number; advance: number; bl: number }

export async function taxRates(): Promise<TaxRates> {
  const [vat, advance, bl] = await Promise.all([getSetting("vat_rate", 18), getSetting("advance_rate", 0), getSetting("bl_rate", 0)]);
  return { vat: Number(vat), advance: Number(advance), bl: Number(bl) };
}

export interface BizTx {
  transaction_id: string;
  tx_date: Date;
  month: string;
  name: string;
  amount: number;
  is_income: boolean;
  category: string;
  business_source: string | null;
  business_group: string | null;
  doc_id: number | null;
  doc_number: string | null;
  has_doc: boolean;
  /** The heading an expense is reported under, and the share of it the tax authority recognises. */
  label: string;
  income_pct: number;
  vat_pct: number;
}

export async function businessTransactions(year: number): Promise<BizTx[]> {
  const rows = await q<Omit<BizTx, "amount" | "income_pct" | "vat_pct"> & { amount: string; income_pct: string; vat_pct: string }>(
    `SELECT t.transaction_id, t.tx_date, t.cashflow_month AS month, t.business_name AS name, t.amount, t.is_income, t.category,
        m.business_source, m.business_group, d.id AS doc_id, d.doc_number, d.id IS NOT NULL AS has_doc,
        coalesce(br.label, t.category) AS label, coalesce(br.income_pct, 100) AS income_pct, coalesce(br.vat_pct, 100) AS vat_pct
     FROM transactions t JOIN tx_meta m USING (transaction_id)
     LEFT JOIN LATERAL (SELECT id, doc_number FROM documents WHERE transaction_id IN (t.transaction_id, m.business_group) ORDER BY id LIMIT 1) d ON true
     ${RULE_JOIN}
     WHERE m.is_business AND t.cashflow_month LIKE $1 ORDER BY t.tx_date DESC, t.transaction_id`,
    [`${year}-%`],
  );
  return rows.map((r) => ({ ...r, amount: Number(r.amount), income_pct: Number(r.income_pct), vat_pct: Number(r.vat_pct) }));
}

/** Input VAT that may be claimed on an expense, out of the VAT-inclusive amount paid. */
export const inputVat = (t: BizTx, rate: number) => ((t.amount * rate) / (100 + rate)) * (t.vat_pct / 100);
/** What the expense takes off the profit: its recognised share, less the VAT that is claimed back. */
export const recognised = (t: BizTx, rate: number) => Math.max(0, (t.amount * t.income_pct) / 100 - inputVat(t, rate));

export interface VatPeriod {
  label: string;
  months: string[];
  turnover: number;
  outputVat: number;
  expenses: number;
  inputVat: number;
  /** Input VAT only from expenses that have an invoice attached — what can actually be claimed. */
  inputVatDocumented: number;
  due: number;
  paid: number;
  refunds: number;
}

/**
 * Two-monthly VAT report (the usual cycle for a small osek murshe). Amounts are VAT-inclusive bank amounts, so
 * VAT = amount × rate / (100 + rate). Payments for a period are made by the 15th of the month after it ends,
 * so "paid" looks at VAT transfers in the two months after the period.
 */
export function vatReport(year: number, txs: BizTx[], rate: number): VatPeriod[] {
  const part = (x: number) => (x * rate) / (100 + rate);
  return Array.from({ length: 6 }, (_, i) => {
    const m1 = `${year}-${String(i * 2 + 1).padStart(2, "0")}`;
    const m2 = `${year}-${String(i * 2 + 2).padStart(2, "0")}`;
    const nextMonths = [`${year}-${String(i * 2 + 3).padStart(2, "0")}`, `${year}-${String(i * 2 + 4).padStart(2, "0")}`].map((m) =>
      Number(m.slice(5)) > 12 ? `${year + 1}-${String(Number(m.slice(5)) - 12).padStart(2, "0")}` : m,
    );
    const inP = txs.filter((t) => t.month === m1 || t.month === m2);
    const turnover = inP.filter((t) => t.is_income && !taxKind(t.name)).reduce((s, t) => s + t.amount, 0);
    const exp = inP.filter((t) => !t.is_income && !taxKind(t.name));
    const expenses = exp.reduce((s, t) => s + t.amount, 0);
    const claim = (xs: BizTx[]) => xs.reduce((s, t) => s + inputVat(t, rate), 0);
    const vatTx = txs.filter((t) => taxKind(t.name) === "vat" && nextMonths.includes(t.month));
    const paid = vatTx.filter((t) => !t.is_income).reduce((s, t) => s + t.amount, 0);
    const refunds = vatTx.filter((t) => t.is_income).reduce((s, t) => s + t.amount, 0);
    const outputVat = part(turnover);
    const inputVatDocumented = claim(exp.filter((t) => t.has_doc));
    return {
      label: `${m1.slice(5)}-${m2.slice(5)}/${year}`,
      months: [m1, m2],
      turnover,
      outputVat,
      expenses,
      inputVat: claim(exp),
      inputVatDocumented,
      due: outputVat - inputVatDocumented,
      paid,
      refunds,
    };
  });
}

export interface TaxProjection {
  monthsElapsed: number;
  turnoverYtd: number;
  turnoverForecast: number;
  profitYtd: number;
  profitForecast: number;
  advancesExpected: number;
  advancesPaid: number;
  advancesGap: number;
  blExpected: number;
  blPaid: number;
  blGap: number;
  nextAdvanceMonth: string;
  monthlyAdvance: number;
}

/** Year-to-date and full-year view of income-tax advances (% of turnover) and National Insurance (% of profit). */
export function taxProjection(year: number, txs: BizTx[], rates: TaxRates): TaxProjection {
  const now = currentMonth();
  const monthsElapsed = Number(now.slice(0, 4)) > year ? 12 : Number(now.slice(0, 4)) < year ? 0 : Number(now.slice(5));
  const ops = txs.filter((t) => !taxKind(t.name));
  const turnoverYtd = ops.filter((t) => t.is_income).reduce((s, t) => s + t.amount, 0);
  const expensesYtd = ops.filter((t) => !t.is_income).reduce((s, t) => s + recognised(t, rates.vat), 0);
  const vatPart = (x: number) => (x * rates.vat) / (100 + rates.vat);
  // Turnover for advances is before VAT.
  const netTurnover = turnoverYtd - vatPart(turnoverYtd);
  const profitYtd = netTurnover - expensesYtd;
  const scale = monthsElapsed ? 12 / monthsElapsed : 0;
  const paid = (k: "income" | "bl") => txs.filter((t) => taxKind(t.name) === k).reduce((s, t) => s + (t.is_income ? -t.amount : t.amount), 0);
  const advancesExpected = (netTurnover * rates.advance) / 100;
  const blExpected = (Math.max(profitYtd, 0) * rates.bl) / 100;
  const advancesPaid = paid("income");
  const blPaid = paid("bl");
  const monthsSoFar = Math.max(monthsElapsed, 1);
  const nm = Number(now.slice(5)) + 1;
  return {
    monthsElapsed,
    turnoverYtd: netTurnover,
    turnoverForecast: netTurnover * scale,
    profitYtd,
    profitForecast: profitYtd * scale,
    advancesExpected,
    advancesPaid,
    advancesGap: advancesExpected - advancesPaid,
    blExpected,
    blPaid,
    blGap: blExpected - blPaid,
    nextAdvanceMonth: nm > 12 ? `${Number(now.slice(0, 4)) + 1}-01` : `${now.slice(0, 4)}-${String(nm).padStart(2, "0")}`,
    monthlyAdvance: ((netTurnover / monthsSoFar) * rates.advance) / 100,
  };
}
