import { getSetting, q1 } from "./db";
import { flexConfigured } from "./investments";
import { netWorth } from "./queries";
import { lastSync } from "./sync";

export type Level = "ok" | "late" | "stale" | "missing";
export interface Source {
  key: string;
  name: string;
  how: string;
  /** Date the data is correct for (YYYY-MM-DD), or null when there is none. */
  asOf: string | null;
  level: Level;
  /** What the user should do; empty when nothing is needed. */
  action: string;
}

const DAY = 86_400_000;
export const ageDays = (asOf: string, now = Date.now()) => Math.floor((now - Date.parse(`${asOf}T00:00:00Z`)) / DAY);

/** `late` and `stale` are the ages, in days, after which a source is behind its normal schedule. */
export function levelOf(asOf: string | null, late: number, stale: number, now = Date.now()): Level {
  if (!asOf) return "missing";
  const age = ageDays(asOf, now);
  return age > stale ? "stale" : age > late ? "late" : "ok";
}

const isoDay = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : null);
const oldest = (dates: (string | null)[]) => (dates.some((d) => !d) ? null : ((dates as string[]).sort()[0] ?? null));

/** Every place the Hub's numbers come from, how current it is, and what to do when it falls behind. */
export async function dataSources(): Promise<Source[]> {
  const [nw, sync, synced, mail, lastDoc] = await Promise.all([
    netWorth(),
    lastSync(),
    q1<{ at: Date | null }>("SELECT max(finished_at) AS at FROM sync_log WHERE ok = true"),
    getSetting<string | null>("mail_checked_at", null),
    q1<{ at: Date | null }>("SELECT max(uploaded_at) AS at FROM documents"),
  ]);
  const out: Source[] = [];
  const add = (key: string, name: string, how: string, asOf: string | null, late: number, stale: number, action: string) => {
    const level = levelOf(asOf, late, stale);
    out.push({ key, name, how, asOf, level, action: level === "ok" ? "" : action });
  };

  add("riseup", "בנק ואשראי", "RiseUp · אוטומטי, כל יום", isoDay(synced?.at), 1, 3,
    sync?.ok === false ? `הסנכרון האחרון נכשל: ${sync.message ?? ""}` : "ללחוץ על סנכרון בסקירה. אם זה לא עוזר, לבדוק את החיבור לבנק ב-RiseUp");
  add("mail", "קבלות וחשבוניות", "Gmail · בדיקה יומית", mail ?? isoDay(lastDoc?.at), 2, 7, "הבדיקה היומית של המייל לא רצה. לבדוק את המשימה המתוזמנת ב-Claude");

  const group = (kinds: string[], provider?: RegExp) =>
    nw.accounts.filter((a) => kinds.includes(a.kind) && (!provider || provider.test(`${a.provider} ${a.name}`)));
  const pension = group(["pension", "gemel", "hishtalmut", "gemel_invest", "savings_policy"]);
  // Fund balances are published for the previous month end, so data up to two months old is normal.
  add("pension", "פנסיה, גמל והשתלמות", `${pension.length} חשבונות · חודשי`, pension.length ? oldest(pension.map((a) => a.as_of)) : null, 65, 125,
    "לעדכן מהאזור האישי של קלי או מדוח מסלקה, ב״עדכון כל החשבונות מדוח אחד״ בדף ההשקעות");
  const ibi = group(["brokerage"], /ibi/i);
  if (ibi.length) add("ibi", "תיק IBI", "דוח חודשי במייל", oldest(ibi.map((a) => a.as_of)), 50, 80, "לא הגיע דוח חדש מ-IBI. לבדוק את המייל, כולל ספאם");
  const ibkr = group(["brokerage"], /ibkr|interactive/i);
  if (ibkr.length || !flexConfigured()) {
    add("ibkr", "Interactive Brokers", "דוח Flex · אוטומטי, כל יום", ibkr.length ? oldest(ibkr.map((a) => a.as_of)) : null, 5, 14,
      flexConfigured() ? "המשיכה מ-IBKR נכשלת. הפרטים בהגדרות" : "להוסיף ב-Vercel את IBKR_FLEX_TOKEN ו-IBKR_FLEX_QUERY_ID");
  }
  const rsu = group(["rsu"]);
  if (rsu.length) {
    add("rsu", "מניות מהעבודה (RSU)", "מספר מניות × מחיר חי · כל יום", oldest(rsu.map((a) => a.as_of)), 5, 14,
      rsu.some((a) => !a.shares) ? "להזין מספר מניות בדף ההשקעות, ומשם השווי יתעדכן לבד" : "מחיר המניה לא התקבל מפרויקט המסחר");
    const guessed = rsu.filter((a) => a.shares && a.shares_estimated);
    if (guessed.length && out[out.length - 1].level === "ok") {
      out[out.length - 1].action = `מספר המניות ב-${guessed.map((a) => a.symbol).join(" וב-")} הוא אומדן. להזין את המספר המדויק בדף ההשקעות`;
    }
  }
  if (nw.mortgage > 0) {
    const home = group(["real_estate"]);
    add("home", "שווי הדירה", "הזנה ידנית · פעם בשנה", home.length ? oldest(home.map((a) => a.as_of)) : null, 400, 800, "להוסיף חשבון מסוג נדל״ן עם שווי משוער. בלעדיו השווי הנקי סופר רק את המשכנתא");
  }
  return out;
}
