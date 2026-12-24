import type { InvestmentAccount } from "./queries";

export const FUND_KINDS = ["pension", "gemel", "hishtalmut", "gemel_invest", "savings_policy", "other", "mixed"];
export const KIND_LABEL: Record<string, string> = {
  brokerage: "תיק מסחר",
  pension: "פנסיה",
  gemel: "קופת גמל",
  hishtalmut: "קרן השתלמות",
  gemel_invest: "גמל להשקעה",
  savings_policy: "פוליסת חיסכון",
  deposit: "פיקדון",
  real_estate: "נדל״ן",
  rsu: "מניות מהעבודה (RSU)",
  other: "אחר",
  mixed: "סך הכול אצל הגוף",
};

/** What an agent may report about a fund besides its balance. */
export interface FundDetails {
  track?: string | null;
  feeFromBalancePct?: number | null;
  feeFromDepositsPct?: number | null;
  depositsYtd?: number | null;
  monthlyDeposit?: number | null;
  lastDepositOn?: string | null;
  expectedPensionMonthly?: number | null;
  expectedPensionAge?: number | null;
  liquidFrom?: string | null;
  closed?: boolean;
}

const pctBefore = (text: string, after: RegExp) => {
  const m = new RegExp(`(\\d+(?:\\.\\d+)?)%\\s*${after.source}`).exec(text);
  return m ? Number(m[1]) : null;
};

/** A fund's facts: as reported, else read from the older clearing-house note ("דמי ניהול 0.22% מצבירה, 1% מהפקדה"). */
export function fundFacts(a: Pick<InvestmentAccount, "details" | "notes">): FundDetails {
  const d = (a.details ?? {}) as FundDetails;
  const note = a.notes ?? "";
  return {
    ...d,
    feeFromBalancePct: d.feeFromBalancePct ?? pctBefore(note, /מצבירה/) ?? (/דמי ניהול (\d+(?:\.\d+)?)%/.exec(note) ? Number(/דמי ניהול (\d+(?:\.\d+)?)%/.exec(note)![1]) : null),
    feeFromDepositsPct: d.feeFromDepositsPct ?? pctBefore(note, /מהפקדה/),
  };
}

const PROVIDERS: [RegExp, string][] = [
  [/meitav|מיטב/i, "מיטב"], [/analyst|אנליסט/i, "אנליסט"], [/migdal|מגדל/i, "מגדל"], [/harel|הראל/i, "הראל"], [/phoenix|הפניקס/i, "הפניקס"],
  [/altshuler|אלטשולר/i, "אלטשולר שחם"], [/clal|כלל/i, "כלל"], [/menora|מנורה/i, "מנורה"], [/^(mor|more|מור)\b|^מור/i, "מור"],
  [/\bibi\b/i, "IBI"], [/ibkr|interactive brokers/i, "IBKR"], [/e\s*\*?\s*trade/i, "E*TRADE"], [/\bubs\b/i, "UBS"],
];
/** One spelling per company, so that "Meitav" and "מיטב" meet. */
export const providerName = (s: string) => PROVIDERS.find(([re]) => re.test(s.trim()))?.[1] ?? s.trim();
