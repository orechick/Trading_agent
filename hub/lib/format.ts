const NUM = new Intl.NumberFormat("he-IL", { maximumFractionDigits: 0 });

/** Shekel amount, always "-₪1,234". Wrapped in a left-to-right isolate so the sign and ₪ stay put inside Hebrew text. */
export const ils = (n: number | string | null | undefined) => {
  const v = Math.round(Number(n ?? 0));
  return `\u2066${v < 0 ? "-" : ""}₪${NUM.format(Math.abs(v))}\u2069`;
};
export const num = (n: number | string | null | undefined) => NUM.format(Number(n ?? 0));
export const pct = (n: number) => `${n.toFixed(1)}%`;

const MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];
const MONTHS_SHORT = ["ינו׳", "פבר׳", "מרץ", "אפר׳", "מאי", "יוני", "יולי", "אוג׳", "ספט׳", "אוק׳", "נוב׳", "דצמ׳"];

export function monthLabel(ym: string, short = false): string {
  const [y, m] = ym.split("-").map(Number);
  return short ? `${MONTHS_SHORT[m - 1]} ${String(y).slice(2)}` : `${MONTHS[m - 1]} ${y}`;
}

export function currentMonth(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit" })
    .format(new Date())
    .slice(0, 7);
}

export function today(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date());
}

export function addMonths(ym: string, n: number): string {
  const [y, m] = ym.split("-").map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

export function monthsDiff(a: string, b: string): number {
  const [ay, am] = a.split("-").map(Number);
  const [by, bm] = b.split("-").map(Number);
  return by * 12 + bm - (ay * 12 + am);
}

export function monthRange(start: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => addMonths(start, i));
}

export const isMonth = (s: unknown): s is string => typeof s === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);

export function dateLabel(d: Date | string | null | undefined): string {
  if (!d) return "";
  const s = typeof d === "string" ? d : d.toISOString();
  const [y, m, day] = s.slice(0, 10).split("-");
  return `${day}/${m}/${y.slice(2)}`;
}

export function agoLabel(d: Date | string | null | undefined): string {
  if (!d) return "אף פעם";
  const ms = Date.now() - new Date(d).getTime();
  const h = Math.floor(ms / 3_600_000);
  if (h < 1) return "לפני פחות משעה";
  if (h < 24) return `לפני ${h} שעות`;
  return `לפני ${Math.floor(h / 24)} ימים`;
}

/** "היום 10:32" for a time today, otherwise the date. A plain date (no time) has no hour to show. */
export function stampLabel(d: Date | string | null | undefined): string {
  if (!d) return "אף פעם";
  if (typeof d === "string" && d.length <= 10) return d === today() ? "היום" : dateLabel(d);
  const at = new Date(d);
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(at);
  const time = new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", hour: "2-digit", minute: "2-digit" }).format(at);
  return day === today() ? `היום ${time}` : dateLabel(day);
}
