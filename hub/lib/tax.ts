import { getSetting, q } from "./db";
import { currentMonth } from "./format";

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

export interface BizTx { transaction_id: string; month: string; name: string; amount: number; is_income: boolean; has_doc: boolean }

export async function businessTransactions(year: number): Promise<BizTx[]> {
  const rows = await q<{ transaction_id: string; month: string; name: string; amount: string; is_income: boolean; has_doc: boolean }>(
    `SELECT t.transaction_id, t.cashflow_month AS month, t.business_name AS name, t.amount, t.is_income,
        EXISTS (SELECT 1 FROM documents d WHERE d.transaction_id IN (t.transaction_id, m.business_group)) AS has_doc
     FROM transactions t JOIN tx_meta m USING (transaction_id)
     WHERE m.is_business AND t.cashflow_month LIKE $1`,
    [`${year}-%`],
  );
  return rows.map((r) => ({ ...r, amount: Number(r.amount) }));
}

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
    const documented = exp.filter((t) => t.has_doc).reduce((s, t) => s + t.amount, 0);
    const vatTx = txs.filter((t) => taxKind(t.name) === "vat" && nextMonths.includes(t.month));
    const paid = vatTx.filter((t) => !t.is_income).reduce((s, t) => s + t.amount, 0);
    const refunds = vatTx.filter((t) => t.is_income).reduce((s, t) => s + t.amount, 0);
    const outputVat = part(turnover);
    const inputVatDocumented = part(documented);
    return {
      label: `${m1.slice(5)}-${m2.slice(5)}/${year}`,
      months: [m1, m2],
      turnover,
      outputVat,
      expenses,
      inputVat: part(expenses),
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
  const expensesYtd = ops.filter((t) => !t.is_income).reduce((s, t) => s + t.amount, 0);
  const vatPart = (x: number) => (x * rates.vat) / (100 + rates.vat);
  // Turnover for advances is before VAT.
  const netTurnover = turnoverYtd - vatPart(turnoverYtd);
  const profitYtd = netTurnover - (expensesYtd - vatPart(expensesYtd));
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
