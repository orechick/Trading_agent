import { getSetting, getSnapshot, q, setSetting } from "./db";
import type { Loan, Mortgage } from "./queries";

export const LOAN_KINDS = {
  mortgage: "משכנתא",
  pension_loan: "הלוואה מול פנסיה, גמל או השתלמות",
  car: "הלוואת רכב",
  bank: "הלוואה בנקאית",
  other: "אחר",
} as const;
export const MORTGAGE_LABEL: Record<string, string> = {
  PRIME_LINKED: "פריים",
  FIXED_UNLINKED: "קבועה לא צמודה",
  FIXED_CPI_LINKED: "קבועה צמודה",
  VARIABLE_CPI_LINKED: "משתנה צמודה",
  VARIABLE_UNLINKED: "משתנה לא צמודה",
};

export interface Debt {
  /** Set only for rows the Hub stores itself; the others come from RiseUp and cannot be edited. */
  id: number | null;
  key: string;
  name: string;
  lender: string;
  kind: string;
  balance: number | null;
  rate_pct: number | null;
  rate_type: string | null;
  monthly_payment: number | null;
  end_on: string | null;
  as_of: string | null;
  source: string;
  note: string | null;
}

const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));

const mortgageRate = (r: Record<string, number> | null) => num(r?.totalRate ?? r?.totalBaseRate ?? r?.fixedRate);

/** Every debt in one list: mortgage parts and bank loans from RiseUp, the rest from the Hub's own table. */
export async function debts(): Promise<Debt[]> {
  const [mortgage, bank, own] = await Promise.all([
    getSnapshot<Mortgage>("mortgage"),
    getSnapshot<{ loans: Loan[] }>("loans"),
    q<Record<string, unknown>>(
      `SELECT id, external_ref, name, lender, kind, balance, rate_pct, rate_type, monthly_payment, to_char(end_on, 'YYYY-MM-DD') AS end_on,
          to_char(as_of, 'YYYY-MM-DD') AS as_of, source, note FROM loans WHERE active ORDER BY balance DESC NULLS LAST, id`,
    ),
  ]);
  const day = (d: Date | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : null);
  const m = mortgage?.data;
  const parts = m?.parts ?? [];
  // RiseUp gives the principal per part; its total is used when the parts are missing.
  const rows: Debt[] = (parts.length ? parts : m?.remainingPrincipalAmount ? [{ remainingAmount: m.remainingPrincipalAmount, remainingMonths: null, mortgageType: "", interestRates: null }] : []).map((p, i) => {
    const end = p.remainingMonths ? new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + p.remainingMonths, 1)).toISOString().slice(0, 10) : null;
    return {
      id: null, key: `mortgage:${i}:${p.mortgageType}`, name: `משכנתא${p.mortgageType ? ` · ${MORTGAGE_LABEL[p.mortgageType] ?? p.mortgageType}` : ""}`, lender: "", kind: "mortgage",
      balance: Number(p.remainingAmount), rate_pct: mortgageRate(p.interestRates), rate_type: MORTGAGE_LABEL[p.mortgageType] ?? null, monthly_payment: null,
      end_on: end, as_of: day(mortgage?.synced_at), source: "riseup", note: null,
    };
  });
  for (const [i, l] of (bank?.data.loans ?? []).filter((x) => x.type === "LOAN").entries()) {
    rows.push({ id: null, key: `bank:${i}:${l.name ?? ""}`, name: l.name ?? "הלוואה", lender: l.bankIdentifier, kind: "bank", balance: num(l.currentBalance), rate_pct: num(l.combinedRate), rate_type: null, monthly_payment: null, end_on: l.endDate?.slice(0, 10) ?? null, as_of: day(bank?.synced_at), source: "riseup", note: null });
  }
  for (const l of own) {
    rows.push({ ...(l as unknown as Debt), key: `loan:${l.id}`, balance: num(l.balance), rate_pct: num(l.rate_pct), monthly_payment: num(l.monthly_payment) });
  }
  return rows;
}

/** What a debt row still lacks, in the user's words. */
export const debtGaps = (d: Debt) =>
  [d.balance === null && "יתרה", d.rate_pct === null && "ריבית", d.kind !== "mortgage" && d.monthly_payment === null && "החזר חודשי", d.end_on === null && "מועד סיום"].filter(Boolean) as string[];

/** Compares every rate with the last one seen and records what moved. Runs with the daily sync. */
export async function trackRates(): Promise<void> {
  const seen = await getSetting<Record<string, number>>("loan_rates", {});
  const next: Record<string, number> = {};
  for (const d of await debts()) {
    if (d.rate_pct === null) continue;
    next[d.key] = d.rate_pct;
    const before = seen[d.key];
    if (before !== undefined && Math.abs(before - d.rate_pct) >= 0.005) {
      await q("INSERT INTO rate_changes (key, label, before_pct, after_pct) VALUES ($1,$2,$3,$4)", [d.key, d.name, before, d.rate_pct]);
    }
  }
  if (JSON.stringify(seen) !== JSON.stringify(next)) await setSetting("loan_rates", next);
}
