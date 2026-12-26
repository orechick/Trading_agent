import { getSetting, q1 } from "./db";
import { flexConfigured } from "./investments";
import { FUND_KINDS } from "./funds";
import { STALE_DAYS, knownOn, netWorth } from "./queries";
import { recheckDate } from "./rsu";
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
  /** The action is a suggestion: the figure is good without it. */
  optional?: boolean;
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
  const [nw, sync, synced, mail, lastDoc, rateOn] = await Promise.all([
    netWorth(),
    lastSync(),
    q1<{ at: Date | null }>("SELECT max(finished_at) AS at FROM sync_log WHERE ok = true"),
    getSetting<string | null>("mail_checked_at", null),
    q1<{ at: Date | null }>("SELECT max(uploaded_at) AS at FROM documents"),
    getSetting<string | null>("usd_ils_on", null),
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
  const oldestOf = (xs: typeof nw.accounts) => (xs.length ? oldest(xs.map(knownOn)) : null);
  // One line per company, so that it is clear which site to pull again.
  const funds = group(FUND_KINDS);
  for (const provider of [...new Set(funds.map((a) => a.provider))].sort()) {
    const mine = funds.filter((a) => a.provider === provider);
    add(`fund:${provider}`, provider || "קופות", mine.some((a) => a.aggregate) ? "סכום כולל · פירוט הקופות עוד לא התקבל" : `${mine.length === 1 ? "חשבון אחד" : `${mine.length} חשבונות`} · חודשי`, oldestOf(mine), STALE_DAYS, 65,
      "לבקש מ-Muse משיכה חדשה, או לעדכן מדוח בדף ההשקעות");
  }
  const ibi = group(["brokerage"], /ibi/i);
  if (ibi.length) add("ibi", "תיק IBI", "דוח חודשי במייל או משיכה של Muse", oldestOf(ibi), STALE_DAYS, 65, "לא הגיע דוח חדש מ-IBI. לבדוק את המייל, כולל ספאם");
  // Cash next to employer stock, and any other broker that Muse reads.
  for (const a of group(["brokerage"]).filter((x) => !/ibi|ibkr|interactive/i.test(`${x.provider} ${x.name}`))) {
    add(`brokerage:${a.id}`, a.name, a.source === "market" ? "מזומן קבוע × שער הדולר · כל יום" : "משיכה חד-פעמית של Muse", knownOn(a), a.source === "market" ? 5 : STALE_DAYS, a.source === "market" ? 14 : 65,
      a.source === "market" ? "שער הדולר לא התעדכן" : "לבקש מ-Muse משיכה חדשה");
  }
  const ibkr = group(["brokerage"], /ibkr|interactive/i);
  if (ibkr.length || !flexConfigured()) {
    add("ibkr", "Interactive Brokers", "דוח Flex · אוטומטי, כל יום", ibkr.length ? oldest(ibkr.map((a) => a.as_of)) : null, 5, 14,
      flexConfigured() ? "המשיכה מ-IBKR נכשלת. הפרטים בהגדרות" : "להוסיף ב-Vercel את IBKR_FLEX_TOKEN ו-IBKR_FLEX_QUERY_ID");
  }
  if (nw.accounts.some((a) => a.currency === "USD")) add("fx", "שער הדולר", "מחיר שוק · כל יום", rateOn, 5, 14, "השער לא התעדכן, והנכסים הדולריים מחושבים לפי שער ישן");
  for (const a of group(["rsu"])) {
    const name = a.symbol ? `מניות ${a.symbol}` : a.name;
    add(`rsu:${a.id}`, name, "מניות × מחיר × שער הדולר · כל יום, בלי כניסה לברוקר", a.as_of, 5, 14, "מחיר המניה לא התקבל מפרויקט המסחר");
    const last = out[out.length - 1];
    if (last.level !== "ok") continue;
    if (!a.verified_on) last.action = `מספר המניות לא מאומת. מחכה למשיכה חד-פעמית של Muse מ-${a.provider || "הברוקר"}`;
    else if (ageDays(recheckDate(a.verified_on)) >= 0) {
      last.optional = true;
      last.action = `רשות: עברה חצי שנה מהבדיקה ב-${a.provider || "ברוקר"}. אפשר לוודא מזומן מדיבידנדים, מענקים חדשים ומספר מניות`;
    }
  }
  if (nw.mortgage > 0) {
    const home = group(["real_estate"]);
    add("home", "שווי הדירה", "אומדן מעסקאות דומות · פעם בשנה", home.length ? oldest(home.map((a) => a.as_of)) : null, 400, 800, "למלא את שאלון הדירה. בלעדיו השווי הנקי סופר רק את המשכנתא");
  }
  return out;
}
