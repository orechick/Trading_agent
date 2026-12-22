import { addMonths } from "./format";

export interface Draft { title: string; kind: "income" | "expense"; amount: number; month: string; repeat: number }

/** Balance at the end of each month once `drafts` are added on top of the plan the balances already include. */
export function withDrafts(months: string[], balances: number[], drafts: Draft[]): number[] {
  let shift = 0;
  return balances.map((b, i) => {
    for (const d of drafts) {
      if (months[i] >= d.month && months[i] < addMonths(d.month, d.repeat)) shift += d.kind === "income" ? d.amount : -d.amount;
    }
    return b + shift;
  });
}

/** Fixed monthly payment of a loan. */
export function loanPayment(principal: number, yearlyRate: number, months: number): number {
  const r = yearlyRate / 1200;
  return r === 0 ? principal / months : (principal * r) / (1 - (1 + r) ** -months);
}

/** Stages of a typical project: share of the budget, and how many months after the start it is paid. */
export const TEMPLATES: { key: string; label: string; stages: [title: string, pct: number, offset: number][] }[] = [
  { key: "renovation", label: "שיפוץ", stages: [["מקדמה", 30, 0], ["ביצוע", 50, 1], ["גמר ותשלום אחרון", 20, 2]] },
  { key: "car", label: "רכב", stages: [["רכישה", 93, 0], ["ביטוח ורישוי", 7, 0]] },
  { key: "vacation", label: "חופשה", stages: [["טיסות ומלונות", 65, -3], ["הוצאות בחופשה", 35, 0]] },
  { key: "event", label: "אירוע משפחתי", stages: [["מקדמות", 25, -6], ["ספקים", 25, -1], ["יתרה ביום האירוע", 50, 0]] },
  { key: "studies", label: "לימודים", stages: [["הרשמה", 10, -1], ["שכר לימוד", 90, 0]] },
  { key: "single", label: "תשלום אחד", stages: [["תשלום", 100, 0]] },
];

export interface FundingOption { key: string; title: string; how: string; drafts: Draft[]; lowest: number; lowestMonth: string; extraCost: number; fits: boolean }

export interface PlannerInput {
  template: string;
  budget: number;
  month: string;
  payments: number;
  loanMonths: number;
  loanRate: number;
}

/** The ways to pay for a project, each checked against the projected balance and the safety cushion. */
export function fundingOptions(input: PlannerInput, months: string[], balances: number[], floor: number, rsu: number): FundingOption[] {
  const { budget, month } = input;
  const now = months[0];
  const stages = (TEMPLATES.find((t) => t.key === input.template) ?? TEMPLATES[5]).stages;
  const at = (start: string): Draft[] =>
    stages.map(([title, pct, offset]) => {
      const m = addMonths(start, offset);
      return { title, kind: "expense" as const, amount: Math.round((budget * pct) / 100), month: m < now ? now : m, repeat: 1 };
    });
  // Every option is judged over the same months, or a later first payment would look better than it is.
  const from = Math.max(0, months.indexOf(at(month).reduce((a, d) => (d.month < a ? d.month : a), month)));
  const judge = (key: string, title: string, how: string, drafts: Draft[], extraCost = 0): FundingOption => {
    const line = withDrafts(months, balances, drafts);
    let low = from;
    for (let i = low; i < line.length; i++) if (line[i] < line[low]) low = i;
    return { key, title, how, drafts, lowest: line[low], lowestMonth: months[low], extraCost, fits: line[low] >= floor };
  };

  const out = [judge("cash", "מהעו״ש, לפי שלבים", "משלמים בכל שלב מהיתרה, בלי עלות מימון.", at(month))];
  if (!out[0].fits) {
    for (let k = 1; k <= 24 && addMonths(month, k) <= months[months.length - 1]; k++) {
      const later = judge("later", `דחייה ב-${k} חודשים`, "המועד המוקדם ביותר שבו היתרה נשארת מעל כרית הביטחון.", at(addMonths(month, k)));
      if (later.fits) {
        out.push(later);
        break;
      }
    }
  }
  out.push(judge("payments", `${input.payments} תשלומים`, "חלוקה שווה בלי ריבית, אם הספק מאפשר.", [{ title: "תשלום", kind: "expense", amount: Math.round(budget / input.payments), month, repeat: input.payments }]));
  const pay = loanPayment(budget, input.loanRate, input.loanMonths);
  out.push(judge("loan", `הלוואה ל-${input.loanMonths} חודשים`, `ריבית ${input.loanRate}% לשנה, החזר חודשי קבוע.`, [
    { title: "קבלת הלוואה", kind: "income", amount: budget, month: at(month).reduce((a, d) => (d.month < a ? d.month : a), month), repeat: 1 },
    ...at(month),
    { title: "החזר הלוואה", kind: "expense", amount: Math.round(pay), month: addMonths(month, 1), repeat: input.loanMonths },
  ], pay * input.loanMonths - budget));
  if (rsu >= budget) {
    const first = at(month).reduce((a, d) => (d.month < a ? d.month : a), month);
    out.push(judge("rsu", "מכירת חלק מה-RSU", "הסכום הוא נטו אחרי מס, ולכן צריך למכור יותר מהתקציב.", [{ title: "מכירת RSU (נטו)", kind: "income", amount: budget, month: first, repeat: 1 }, ...at(month)]));
  }
  return out;
}

/** Cheapest option that keeps the cushion; when none does, the one that leaves the most money in the account. */
export function recommended(options: FundingOption[]): string {
  const ok = options.filter((o) => o.fits && o.key !== "later");
  if (ok.length) return ok.reduce((a, b) => (b.extraCost < a.extraCost ? b : a)).key;
  return (options.find((o) => o.key === "later") ?? options.reduce((a, b) => (b.lowest > a.lowest ? b : a))).key;
}
