import { getSetting, q } from "@/lib/db";
import { agoLabel, dateLabel } from "@/lib/format";
import { riseupConfigured, syncRunning } from "@/lib/sync";
import { dataSources, type Level } from "@/lib/freshness";
import { flexConfigured } from "@/lib/investments";
import { sourceAction } from "@/lib/alerts";
import { AlertButton } from "@/components/Alerts";
import { ActionForm } from "@/components/ActionForm";
import { SyncWatcher } from "@/components/SyncWatcher";
import { ocrConfigured } from "@/lib/ocr";
import { tradingAlive, tradingConfigured } from "@/lib/backend";
import { Chip, PageHeader } from "@/components/ui";
import { Submit } from "@/components/Submit";
import { logout, pullFlex, saveSettings, syncNow } from "@/lib/actions";

const LEVEL: Record<Level, [string, "pos" | "warn" | "neg"]> = {
  ok: ["מעודכן", "pos"],
  late: ["מאחר", "warn"],
  stale: ["ישן", "neg"],
  missing: ["חסר", "neg"],
};

export default async function SettingsPage() {
  const [sources, logs, counts, emergency, usd, trading, syncing, ibkr, storage] = await Promise.all([
    dataSources(),
    q<{ id: number; started_at: Date; finished_at: Date | null; ok: boolean | null; tx_count: number | null; message: string | null }>("SELECT * FROM sync_log ORDER BY id DESC LIMIT 8"),
    q<{ tx: string; first: string | null; last: string | null; docs: string }>("SELECT (SELECT count(*) FROM transactions) AS tx, (SELECT min(cashflow_month) FROM transactions) AS first, (SELECT max(cashflow_month) FROM transactions) AS last, (SELECT count(*) FROM documents) AS docs"),
    getSetting<number>("emergency_months", 4),
    getSetting<number | null>("usd_ils", null),
    tradingAlive(),
    syncRunning(),
    getSetting<{ ok: boolean; message: string; at: string } | null>("ibkr_status", null),
    q<{ hub: string; db: string }>(
      `SELECT pg_database_size(current_database()) AS db,
          coalesce((SELECT sum(pg_total_relation_size(c.oid)) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'hub' AND c.relkind = 'r'), 0) AS hub`),
  ]);
  const c = counts[0];
  const mb = (bytes: string) => `${(Number(bytes) / 1_048_576).toFixed(1)}MB`;
  const CONNECTIONS: [string, boolean, string][] = [
    ["RiseUp", riseupConfigured(), riseupConfigured() ? "טוקן מוגדר · קריאה בלבד" : "חסר RISEUP_PAT"],
    ["Trading Agent", trading, tradingConfigured() ? (trading ? "מחובר" : "מוגדר אך לא עונה") : "חסר BACKEND_URL"],
    ["Interactive Brokers", flexConfigured() && ibkr?.ok !== false, flexConfigured() ? (ibkr?.message ?? "מוגדר · עדיין לא נמשך") : "חסר IBKR_FLEX_TOKEN או IBKR_FLEX_QUERY_ID"],
    ["זיהוי מסמכים (OCR)", ocrConfigured(), ocrConfigured() ? "Gemini" : "חסר GOOGLE_AI_API_KEY"],
    ["גישת מכונה (Bridge)", Boolean(process.env.BRIDGE_TOKEN), process.env.BRIDGE_TOKEN ? "BRIDGE_TOKEN מוגדר" : "חסר BRIDGE_TOKEN"],
  ];

  return (
    <>
      <PageHeader title="הגדרות" subtitle={`${c.tx} עסקאות (${c.first ?? "—"} עד ${c.last ?? "—"}) · ${c.docs} מסמכים`} />
      <div className="card mb-4" id="freshness">
        <div className="card-title">עדכניות הנתונים</div>
        <ul className="divide-y divide-line text-sm">
          {sources.map((s) => (
            <li key={s.key} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
              <div className="min-w-0"><div className="font-medium">{s.name}</div><div className="text-xs text-muted">{s.how}</div>{s.action ? <div className="mt-0.5 text-xs text-warn">{s.action}</div> : null}</div>
              <div className="flex items-center gap-2">{(() => { const a = sourceAction(s); return a && !(a.kind === "link" && a.href.startsWith("/settings")) ? <AlertButton action={a} /> : null; })()}<span className="num text-xs text-muted">{s.asOf ? dateLabel(s.asOf) : "אין נתון"}</span><Chip tone={LEVEL[s.level][1]}>{LEVEL[s.level][0]}</Chip></div>
            </li>
          ))}
        </ul>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card">
          <div className="card-title">חיבורים</div>
          <ul className="space-y-2 text-sm">
            {CONNECTIONS.map(([name, ok, detail]) => (
              <li key={name} className="flex items-center justify-between"><span>{name}</span><span className="flex items-center gap-2"><span className="text-xs text-muted">{detail}</span><Chip tone={ok ? "pos" : "warn"}>{ok ? "פעיל" : "לא פעיל"}</Chip></span></li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted">פנסיה, גמל והשתלמות מתעדכנים מדוח המסלקה הפנסיונית, ו-IBI מהדוח החודשי. אפשר גם לעדכן ידנית במסך ההשקעות.</p>
          {flexConfigured() ? <ActionForm action={pullFlex} className="mt-3"><Submit className="btn-ghost" pendingText="מושך… עד חצי דקה">משוך עכשיו מ-IBKR</Submit></ActionForm> : null}
        </div>
        <div className="card">
          <div className="card-title">פרמטרים</div>
          <form action={saveSettings} className="flex flex-wrap items-end gap-2">
            <div><label className="label">כרית ביטחון (חודשי הוצאות)</label><input name="emergency_months" type="number" min="0" max="36" step="0.5" defaultValue={emergency} className="input !w-36" /></div>
            <div><label className="label">שער דולר–שקל (לגיבוי)</label><input name="usd_ils" type="number" min="1" max="10" step="0.001" defaultValue={usd ?? ""} className="input !w-36" /></div>
            <Submit>שמור</Submit>
          </form>
          <p className="mt-2 text-xs text-muted">שער הדולר נמשך מה-Trading Agent כשהוא זמין; הערך כאן משמש רק כשאין שער חי.</p>
        </div>
        <div className="card lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="card-title !mb-1">גיבוי הנתונים</div>
              <p className="text-xs text-muted">קובץ אחד עם כל העסקאות, התיוגים, המסמכים וההשקעות. למסד הנתונים אין גיבוי אוטומטי, לכן כדאי להוריד פעם בחודש. בשימוש: {mb(storage[0].hub)} מתוך {mb(storage[0].db)} במסד המשותף.</p>
            </div>
            <a className="btn" href="/api/bridge/backup" download>הורדת גיבוי</a>
          </div>
        </div>
        <div className="card lg:col-span-2">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="card-title !mb-0">סנכרון RiseUp</div>
            {syncing ? <SyncWatcher /> : <div className="flex gap-2">
              <form action={syncNow}><input type="hidden" name="months" value="3" /><Submit className="btn" pendingText="מסנכרן…">סנכרן 3 חודשים</Submit></form>
              <form action={syncNow}><input type="hidden" name="months" value="24" /><Submit className="btn-ghost !py-2" pendingText="מסנכרן…">טעינה מלאה (24 חודשים)</Submit></form>
            </div>}
          </div>
          <p className="mb-2 text-xs text-muted">סנכרון אוטומטי רץ ברקע כל כמה שעות. RiseUp הוא מקור לקריאה בלבד — תיוגים, קישורי מסמכים ותכנון נשמרים כאן לפי מזהה העסקה.</p>
          <div className="overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>מתי</th><th>סטטוס</th><th>עסקאות</th><th>פרטים</th></tr></thead>
            <tbody>
              {logs.map((l) => (
                <tr key={l.id}><td>{agoLabel(l.started_at)}</td><td>{l.ok === null ? <Chip>רץ</Chip> : l.ok ? <Chip tone="pos">הצליח</Chip> : <Chip tone="neg">נכשל</Chip>}</td><td>{l.tx_count ?? "—"}</td><td className="text-xs text-muted">{l.message}</td></tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      </div>
      <form action={logout} className="mt-10 border-t border-line pt-4 text-center"><button className="btn-ghost">התנתקות מהמערכת</button></form>
    </>
  );
}
