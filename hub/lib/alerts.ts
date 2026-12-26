import { q } from "./db";
import { addMonths, dateLabel, ils } from "./format";
import { ageDays, dataSources, type Source } from "./freshness";
import { budgetRows, largeExpenses, seasonalSpikes } from "./insights";
import { findMatches } from "./matches";
import { flexConfigured } from "./investments";
import { heldReadings, readingLabel } from "./connector";
import { taxKind } from "./tax";
import { debtGaps, debts } from "./loans";
import { daysTo, holdings } from "./rsu";
import { deadlines } from "./taxcentre";

export type AlertAction =
  | { kind: "link"; label: string; href: string }
  | { kind: "sync"; label: string }
  | { kind: "flex"; label: string }
  | { kind: "match"; label: string; docId: number; txId: string }
  | { kind: "plan"; label: string; items: string }
  | { kind: "reading"; label: string; id: number }
  | { kind: "renew"; label: string; docId: number }
  | { kind: "deadline"; label: string; key: string }
  | { kind: "budget"; label: string; category: string; monthly: number };

export interface Alert {
  /** Stable while the problem is the same, so that postponing it lasts. */
  key: string;
  group: "נתונים" | "מסמכים" | "כסף" | "תוקף";
  text: string;
  detail: string;
  href: string;
  tone: "neg" | "warn" | "muted";
  /** Too close to its date to be postponed. */
  firm?: boolean;
  action: AlertAction;
}

const SOURCE_ACTION: Record<string, () => AlertAction> = {
  riseup: () => ({ kind: "sync", label: "סנכרן עכשיו" }),
  mail: () => ({ kind: "link", label: "פרטים", href: "/settings#freshness" }),
  fund: () => ({ kind: "link", label: "עדכן יתרות", href: "/investments?update=1#bulk" }),
  ibi: () => ({ kind: "link", label: "עדכן שווי", href: "/investments?update=1#bulk" }),
  ibkr: () => (flexConfigured() ? { kind: "flex", label: "משוך עכשיו" } : { kind: "link", label: "איך מחברים", href: "/settings#freshness" }),
  rsu: () => ({ kind: "link", label: "פתח מניות", href: "/shares" }),
  fx: () => ({ kind: "link", label: "פרטים", href: "/settings#freshness" }),
  home: () => ({ kind: "link", label: "מלא שאלון", href: "/home" }),
};
/** Keys may name one item of a group, as in "fund:<company>". */
export const sourceAction = (s: Source): AlertAction | null => (s.action ? (SOURCE_ACTION[s.key.split(":")[0]]?.() ?? null) : null);

const planItem = (title: string, amount: number, month: string) => JSON.stringify([{ title, kind: "expense", amount: Math.round(amount), month, repeat: 1 }]);

/** Keeps an English name in its place inside a Hebrew sentence. */
const iso = (s: string) => `\u2068${s}\u2069`;

/** Everything that needs the user, most urgent first, without what they postponed. */
export async function loadAlerts(now: string): Promise<Alert[]> {
  const [biz, matches, unlinked, expiring, budgets, large, spikes, sources, snoozed, held, dates, stock, rates, owed, unrecorded] = await Promise.all([
    q<{ business_name: string }>(
      `SELECT t.business_name FROM transactions t JOIN tx_meta m USING (transaction_id)
       WHERE m.is_business AND NOT t.is_excluded AND t.cashflow_month >= $1
         AND NOT EXISTS (SELECT 1 FROM documents d WHERE d.transaction_id IN (t.transaction_id, m.business_group))`,
      [addMonths(now, -2)],
    ),
    findMatches(),
    q<{ id: number }>("SELECT id FROM documents WHERE transaction_id IS NULL AND doc_type IN ('receipt','invoice')"),
    q<{ id: number; filename: string; vendor: string | null; expires_on: string }>(
      "SELECT id, filename, vendor, to_char(expires_on, 'YYYY-MM-DD') AS expires_on FROM documents WHERE expires_on <= current_date + 45 ORDER BY expires_on LIMIT 8",
    ),
    budgetRows(now),
    largeExpenses(),
    seasonalSpikes(1),
    dataSources(),
    q<{ key: string }>("SELECT key FROM alert_snoozes WHERE until > current_date"),
    heldReadings(),
    deadlines(),
    holdings(),
    q<{ id: number; label: string; before_pct: string; after_pct: string; noticed_on: string }>("SELECT id, label, before_pct, after_pct, to_char(noticed_on, 'YYYY-MM-DD') AS noticed_on FROM rate_changes WHERE noticed_on > current_date - 30 ORDER BY id DESC LIMIT 4"),
    debts(),
    // Money from a share sale after the broker pull, with no sale recorded in the three weeks before it.
    q<{ transaction_id: string; amount: string; on_day: string }>(
      `SELECT t.transaction_id, t.amount, to_char(t.tx_date, 'YYYY-MM-DD') AS on_day FROM cash_tx t
       WHERE t.is_income AND t.income_kind = 'rsu' AND t.tx_date > (SELECT min(verified_on) FROM investment_accounts WHERE active AND kind = 'rsu')
         AND NOT EXISTS (SELECT 1 FROM rsu_sales s WHERE s.sold_on BETWEEN t.tx_date - 21 AND t.tx_date) ORDER BY t.tx_date DESC LIMIT 3`),
  ]);
  const out: Alert[] = [];
  // Legal deadlines come first: among equally urgent alerts the order here is kept.
  for (const d of dates.filter((x) => !x.done && daysTo(x.due_on) <= 60)) {
    const days = daysTo(d.due_on);
    out.push({
      key: `deadline:${d.key}:${d.due_on}`, group: "תוקף", text: `${d.title}: ${days < 0 ? `המועד עבר ב-${dateLabel(d.due_on)}` : days === 0 ? "היום" : `עד ${dateLabel(d.due_on)}`}`,
      detail: d.note ?? "", href: "/tax", tone: days <= 14 ? "neg" : "warn", firm: days <= 31, action: { kind: "deadline", label: "בוצע", key: d.key },
    });
  }
  for (const s of sources) {
    const action = sourceAction(s);
    if (!action) continue;
    const text = s.level === "missing" ? `${iso(s.name)}: אין נתון` : s.optional ? `${iso(s.name)}: אפשר לבדוק שוב אצל הברוקר` : s.level === "ok" ? `${iso(s.name)}: הנתון לא מאומת` : `${iso(s.name)}: לא עודכן כבר ${ageDays(s.asOf!)} ימים`;
    out.push({ key: `source:${s.key}:${s.level}`, group: "נתונים", text, detail: s.action, href: "/settings#freshness", tone: s.level === "stale" ? "neg" : s.level === "ok" ? "muted" : "warn", action });
  }
  for (const h of stock) {
    const next = h.coming.filter((v) => daysTo(v.vest_on) >= 0 && daysTo(v.vest_on) <= 30);
    if (!next.length) continue;
    const shares = next.reduce((s, v) => s + v.shares, 0);
    out.push({
      key: `vest:${h.account.id}:${next[0].vest_on}`, group: "כסף", text: `הבשלה ב-${dateLabel(next[0].vest_on)}: ${shares.toLocaleString("he-IL", { maximumFractionDigits: 1 })} מניות ${iso(h.account.symbol ?? "")}`,
      detail: `בערך ${ils(shares * h.price * h.rate)} לפני מס`, href: "/shares", tone: "warn", action: { kind: "link", label: "פרטים", href: "/shares" },
    });
  }
  for (const s of unrecorded) {
    out.push({
      key: `rsu-sale:${s.transaction_id}`, group: "כסף", text: `נכנסו ${ils(Number(s.amount))} ממכירת מניות ב-${dateLabel(s.on_day)}`, detail: "המכירה לא רשומה, ולכן מספר המניות וה-RSU בשווי הנקי גבוהים מדי",
      href: "/shares", tone: "warn", action: { kind: "link", label: "רשום מכירה", href: "/shares" },
    });
  }
  for (const c of rates) {
    out.push({
      key: `rate:${c.id}`, group: "כסף", text: `${c.label}: הריבית ${Number(c.after_pct) > Number(c.before_pct) ? "עלתה" : "ירדה"} ל-${Number(c.after_pct)}%`, detail: `לפני כן ${Number(c.before_pct)}% · זוהה ${dateLabel(c.noticed_on)}`,
      href: "/debts", tone: Number(c.after_pct) > Number(c.before_pct) ? "warn" : "muted", action: { kind: "link", label: "פרטים", href: "/debts" },
    });
  }
  for (const d of owed) {
    const gaps = debtGaps(d);
    if (!gaps.length || d.kind === "mortgage") continue;
    out.push({
      key: `debt:${d.key}:${gaps.length}`, group: "נתונים", text: `${iso(d.name)}: ${gaps.length > 1 ? "חסרים" : "חסר"} ${gaps.join(", ")}`, detail: d.balance === null ? "בלי היתרה, החוב לא נספר בשווי הנקי" : "נחוץ כדי לבדוק אם כדאי לפרוע",
      href: "/debts", tone: d.balance === null ? "warn" : "muted", action: { kind: "link", label: "השלם", href: "/debts" },
    });
  }
  for (const r of held) {
    out.push({
      key: `reading:${r.id}`, group: "נתונים", text: `${iso(r.account)}: נקרא ${readingLabel(r, r.value)} במקום ${readingLabel(r, r.previous ?? 0)}`,
      detail: `השינוי חריג, לכן המספר לא נשמר. נקרא מ-${r.site || "חיבור חשבונות"}`, href: "/connections", tone: "neg", action: { kind: "reading", label: "המספר נכון, שמור", id: r.id },
    });
  }
  for (const d of expiring) {
    const past = ageDays(d.expires_on) > 0;
    out.push({
      key: `expiry:${d.id}:${d.expires_on}`, group: "תוקף", text: `${iso(d.vendor || d.filename)}: ${past ? "פג" : "בתוקף עד"} ${dateLabel(d.expires_on)}`,
      detail: "אחרי שחידשתם, הלחיצה מעדכנת את התוקף בשנה", href: `/documents?filter=expiring&edit=${d.id}`, tone: "neg", action: { kind: "renew", label: "חודש לשנה", docId: d.id },
    });
  }
  for (const b of budgets.filter((x) => x.status === "over" || x.status === "pace").slice(0, 6)) {
    const over = b.status === "over";
    const monthly = Math.ceil(Math.max(b.spent, b.projected) / 50) * 50;
    out.push({
      key: `budget:${now}:${b.category}:${b.status}`, group: "כסף", text: `${b.category}: ${over ? "חריגה מהתקציב" : "בקצב לחריגה"}`,
      detail: `${ils(b.spent)} מתוך ${ils(b.budget)}`, href: `/cashflow?category=${encodeURIComponent(b.category)}`, tone: over ? "neg" : "warn",
      action: { kind: "budget", label: `תקציב ${ils(monthly)}`, category: b.category, monthly },
    });
  }
  for (const l of large.filter((x) => x.bucket && !x.planned).slice(0, 6)) {
    const month = l.dueDate.slice(0, 7) < now ? now : l.dueDate.slice(0, 7);
    out.push({
      key: `large:${l.name}:${l.dueDate}`, group: "כסף", text: `${iso(l.name)}: ${ils(l.amount)} סביב ${dateLabel(l.dueDate)}`, detail: "שולם לפני שנה ועדיין לא בתכנית",
      href: "/budgets", tone: l.bucket === 30 ? "warn" : "muted", action: { kind: "plan", label: "הוסף לתכנית", items: planItem(l.name, l.amount, month) },
    });
  }
  const planned = new Set((await q<{ title: string }>("SELECT title FROM plan_items")).map((p) => p.title));
  for (const s of spikes.slice(0, 3)) {
    const title = `${s.category} (עונתי)`;
    if (planned.has(title)) continue;
    out.push({
      key: `season:${s.category}:${s.month}`, group: "כסף", text: `${s.category}: בחודש הבא בערך ${ils(s.expected)}`, detail: `חודש רגיל: ${ils(s.typical)}`,
      href: "/budgets", tone: "muted", action: { kind: "plan", label: "הוסף לתכנית", items: planItem(title, s.extra, s.month) },
    });
  }
  for (const m of matches.slice(0, 5)) {
    out.push({
      key: `match:${m.docId}:${m.txId}`, group: "מסמכים", text: `${iso(m.vendor)} ← ${iso(m.txName)}, ${ils(m.txAmount)}`, detail: `${dateLabel(m.txDate)} · ${m.reasons.join(" · ")}`,
      href: "/documents#matches", tone: "muted", action: { kind: "match", label: "קשר", docId: m.docId, txId: m.txId },
    });
  }
  const offered = new Set(matches.map((m) => m.docId));
  const rest = unlinked.filter((d) => !offered.has(d.id)).length;
  if (rest > 0) {
    out.push({ key: "docs:unlinked", group: "מסמכים", text: `${rest} מסמכים בלי עסקה מתאימה`, detail: "לא נמצא להם חיוב דומה", href: "/documents?filter=unlinked", tone: "muted", action: { kind: "link", label: "פתח", href: "/documents?filter=unlinked" } });
  }
  const noInvoice = biz.filter((t) => !taxKind(t.business_name)).length;
  if (noInvoice) {
    out.push({ key: `invoices:${now}`, group: "מסמכים", text: `${noInvoice} עסקאות של העסק בלי חשבונית`, detail: "בשלושת החודשים האחרונים", href: "/business?missing=1", tone: "warn", action: { kind: "link", label: "צרף", href: "/business?missing=1" } });
  }
  const hidden = new Set(snoozed.map((s) => s.key));
  const rank = { neg: 0, warn: 1, muted: 2 };
  return out.filter((a) => a.firm || !hidden.has(a.key)).sort((a, b) => rank[a.tone] - rank[b.tone]);
}
