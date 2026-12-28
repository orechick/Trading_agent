import { getSetting, q } from "./db";
import { currentMonth } from "./format";

export interface TaxReport {
  account_id: number; account: string; year: number; currency: string; realised_gain: number | null; realised_loss: number | null; tax_withheld: number | null;
  dividends: number | null; dividend_tax: number | null; interest: number | null; loss_carried: number | null; form_867: boolean | null; as_of: string; source: string; note: string | null;
}
const NUMS = ["realised_gain", "realised_loss", "tax_withheld", "dividends", "dividend_tax", "interest", "loss_carried"] as const;
export const TAX_FIELDS: Record<(typeof NUMS)[number], string> = {
  realised_gain: "רווח ממומש", realised_loss: "הפסד ממומש", tax_withheld: "מס שנוכה", dividends: "דיבידנדים", dividend_tax: "מס על דיבידנדים", interest: "ריבית", loss_carried: "הפסד מועבר",
};

export async function taxReports(): Promise<TaxReport[]> {
  const rows = await q<Record<string, unknown>>(
    `SELECT t.*, to_char(t.as_of, 'YYYY-MM-DD') AS as_of, a.name AS account FROM tax_reports t JOIN investment_accounts a ON a.id = t.account_id WHERE a.active ORDER BY t.year DESC, a.name`);
  return rows.map((r) => {
    const out = { ...r } as unknown as TaxReport;
    for (const k of NUMS) out[k] = r[k] === null ? null : Number(r[k]);
    return out;
  });
}

export interface Position { account_id: number; account: string; symbol: string; name: string | null; quantity: number | null; value: number; currency: string; cost: number | null; gain: number | null; as_of: string }
export async function positions(): Promise<Position[]> {
  const rows = await q<Record<string, unknown>>(
    `SELECT p.*, to_char(p.as_of, 'YYYY-MM-DD') AS as_of, a.name AS account FROM positions p JOIN investment_accounts a ON a.id = p.account_id WHERE a.active ORDER BY p.value DESC`);
  const n = (v: unknown) => (v === null ? null : Number(v));
  return rows.map((r) => ({ ...(r as unknown as Position), quantity: n(r.quantity), value: Number(r.value), cost: n(r.cost), gain: n(r.gain) }));
}

export interface BrokerSale { id: number; account_id: number; account: string; sold_on: string; symbol: string; quantity: number | null; proceeds: number | null; gain: number; currency: string; note: string | null }
export async function brokerSales(): Promise<BrokerSale[]> {
  const rows = await q<Record<string, unknown>>(
    `SELECT s.*, to_char(s.sold_on, 'YYYY-MM-DD') AS sold_on, a.name AS account FROM broker_sales s JOIN investment_accounts a ON a.id = s.account_id WHERE a.active ORDER BY s.sold_on DESC, s.id`);
  const n = (v: unknown) => (v === null ? null : Number(v));
  return rows.map((r) => ({ ...(r as unknown as BrokerSale), quantity: n(r.quantity), proceeds: n(r.proceeds), gain: Number(r.gain) }));
}

/** The year being prepared for: this one, or last year's until its return is usually filed. */
export const filingYear = () => (Number(currentMonth().slice(5)) <= 6 ? Number(currentMonth().slice(0, 4)) - 1 : Number(currentMonth().slice(0, 4)));

const CHECKLIST: { key: string; title: string; from: string; category?: string }[] = [
  { key: "106-or", title: "טופס 106 של אור", from: "המעסיק, עד סוף מרץ", category: "tax_form" },
  { key: "106-ayelet", title: "טופס 106 של איילת, אם הייתה שכירה", from: "המעסיק" },
  { key: "867-ibi", title: "טופס 867 מ-IBI", from: "רווחים, הפסדים ומס שנוכה בתיק", category: "broker_statement" },
  { key: "rsu-sales", title: "דוח מכירות RSU ואישור הנאמן", from: "מ-IBI Capital, הנאמן: כולל חלוקה להוני ולפירותי ומס שנוכה", category: "rsu_statement" },
  { key: "1042s", title: "טופס 1042-S", from: "מס אמריקאי על דיבידנדים, מ-UBS ומ-E*TRADE (שם עד 15 במרץ)", category: "rsu_statement" },
  { key: "pension-spouse", title: "אישורי הפקדה של איילת כעצמאית", from: "פנסיה וקרן השתלמות", category: "pension_report" },
  { key: "pension-or", title: "אישורים שנתיים מקופות הגמל והפנסיה", from: "מור, מיטב, אנליסט ומגדל", category: "pension_report" },
  { key: "business", title: "דוח רווח והפסד של העסק", from: "מוכן להורדה בדף העסק" },
  { key: "foreign", title: "בדיקת חובת דיווח על נכסים בחו״ל", from: "עם רואה החשבון" },
  { key: "losses", title: "הפסדים להעברה משנים קודמות", from: "מהשומה האחרונה" },
];

export interface CheckItem { key: string; title: string; from: string; done: boolean; files: number }
/** What the annual return needs. "files" counts vault documents of that kind and year, as a hint and not as proof. */
export async function checklist(year: number): Promise<CheckItem[]> {
  const [done, files] = await Promise.all([
    getSetting<string[]>(`tax_checklist_${year}`, []),
    q<{ vault_category: string; n: string }>("SELECT vault_category, count(*) AS n FROM documents WHERE vault_category IS NOT NULL AND tax_year = $1 GROUP BY 1", [year]),
  ]);
  const by = new Map(files.map((f) => [f.vault_category, Number(f.n)]));
  return CHECKLIST.map(({ category, ...c }) => ({ ...c, done: done.includes(c.key), files: category ? (by.get(category) ?? 0) : 0 }));
}

export interface Deadline { key: string; title: string; due_on: string; note: string | null; done: boolean }
export const deadlines = () =>
  q<Deadline>("SELECT key, title, to_char(due_on, 'YYYY-MM-DD') AS due_on, note, done_at IS NOT NULL AS done FROM deadlines ORDER BY done_at IS NOT NULL, due_on");
