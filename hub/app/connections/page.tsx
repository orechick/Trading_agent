import { headers } from "next/headers";
import { ActionForm } from "@/components/ActionForm";
import { ConnectorCode, CopyButton } from "@/components/ConnectorCode";
import { Submit } from "@/components/Submit";
import { Chip, PageHeader } from "@/components/ui";
import { acceptReading, rejectReading, revokeConnectorToken } from "@/lib/actions";
import { SCOPES, readingLabel, readings, type Scope } from "@/lib/connector";
import { q } from "@/lib/db";
import { dateLabel, stampLabel } from "@/lib/format";

const STATUS = { saved: ["נשמר", "pos"], held: ["ממתין לאישור", "warn"], rejected: ["נדחה", "muted"] } as const;

const agentPrompt = (hub: string) => `Send each pull of my financial data to my Financial Hub.

1. GET ${hub}/api/ingest with the header "Authorization: Bearer <Muse code>". It lists my accounts and loans: ids and names, no amounts.
2. POST ${hub}/api/ingest with the same header and a JSON body in the agreed format (schemaVersion 1). Send it first with "dryRun": true, read "missing", "warnings" and "error" in the reply, then send it for real.
3. POST each source document to ${hub}/api/ingest/documents.
Exact numbers only. Leave a field out when the site does not show it; never estimate. Never send a password, a one-time code or a full ID number: a payload with a credential field is refused.
Pension, savings, loans and IBI are monthly. E*TRADE and UBS are read once, in full, with every future vest date; the Hub then computes the value itself every day.
"held" in the reply means that the change is unusual and I have to approve it in the Hub.`;

export default async function ConnectionsPage() {
  const [tokens, list, head, pulls] = await Promise.all([
    q<{ id: number; name: string; scope: Scope; created_at: Date; last_used_at: Date | null }>("SELECT id, name, scope, created_at, last_used_at FROM connector_tokens ORDER BY id DESC"),
    readings("all"),
    headers(),
    q<{ id: number; at: Date; source: string; site: string; pulled_on: string; summary: { status: string; missing: number }[] }>("SELECT id, at, source, site, to_char(pulled_on, 'YYYY-MM-DD') AS pulled_on, summary FROM ingest_log ORDER BY id DESC LIMIT 10"),
  ]);
  const prompt = agentPrompt(`${head.get("x-forwarded-proto") ?? "http"}://${head.get("host")}`);
  return (
    <>
      <PageHeader title="חיבור חשבונות" subtitle="עדכון יתרות מאתרים שדורשים כניסה: פנסיה, גמל, השקעות ומניות מהעבודה" />
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card">
          <div className="card-title">איך הנתונים מגיעים</div>
          <ol className="list-decimal space-y-1.5 ps-5 text-sm">
            <li>יוצרים כאן קוד מסוג Muse, ושומרים אותו בכספת של Muse.</li>
            <li>Muse נכנס לאתרים ושולח ל-Hub מספרים עם תאריך ומסמכי מקור.</li>
            <li>שינוי חריג לא נשמר לבד. הוא מחכה לאישור שלכם בדף הזה.</li>
          </ol>
          <p className="mt-3 text-xs text-muted">סיסמאות וקודים חד-פעמיים נשארים רק אצל Muse. ה-Hub דוחה כל משלוח שיש בו שדה של סיסמה.</p>
          <details className="mt-3"><summary className="cursor-pointer text-sm font-medium text-brand">ההנחיה ל-Muse</summary>
            <pre dir="ltr" className="my-3 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line bg-paper p-3 text-xs">{prompt}</pre>
            <CopyButton text={prompt} label="העתק הנחיה" />
          </details>
        </div>
        <div className="card">
          <div className="card-title">קודי חיבור</div>
          <ConnectorCode scopes={(Object.keys(SCOPES) as Scope[]).map((k) => [k, SCOPES[k]])} />
          {tokens.length ? (
            <ul className="mt-4 divide-y divide-line text-sm">
              {tokens.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-2 py-2"><div className="min-w-0"><div className="truncate font-medium">{t.name}</div><div className="text-xs text-muted">{SCOPES[t.scope]} · {t.last_used_at ? `שימוש אחרון: ${stampLabel(t.last_used_at)}` : "עוד לא היה בשימוש"}</div></div>
                  <form action={revokeConnectorToken}><input type="hidden" name="id" value={t.id} /><Submit className="btn-danger" pendingText="…">בטל</Submit></form></li>
              ))}
            </ul>
          ) : null}
          <p className="mt-3 text-xs text-muted">קוד של Muse יכול לראות את שמות החשבונות ולשלוח נתונים ומסמכים, אבל לא לקרוא סכומים או קבצים. קוד של סוכן ההשקעות יכול רק לקרוא את התמונה הכוללת.</p>
        </div>
        <div className="card lg:col-span-2">
          <div className="card-title">מחכים לאישור</div>
          {list.length ? (
            <ul className="divide-y divide-line text-sm">
              {list.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 py-2">
                  <div className="min-w-0"><div className="font-medium">{r.account}: {readingLabel(r, r.value)}</div><div className="text-xs text-muted">{r.previous !== null ? `לפני כן ${readingLabel(r, r.previous)} · ` : ""}נכון ל-{dateLabel(r.as_of)} · {r.site} · נקרא {stampLabel(r.read_at)}</div></div>
                  <div className="flex items-center gap-2">
                    {r.status === "held" ? <><ActionForm action={acceptReading}><input type="hidden" name="id" value={r.id} /><Submit className="btn-ghost" pendingText="…">נכון, שמור</Submit></ActionForm><form action={rejectReading}><input type="hidden" name="id" value={r.id} /><Submit className="btn-danger" pendingText="…">דחה</Submit></form></> : null}
                    <Chip tone={STATUS[r.status as keyof typeof STATUS][1]}>{STATUS[r.status as keyof typeof STATUS][0]}</Chip>
                  </div>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted">אין. שינוי של יותר מ-40% למטה או 67% למעלה יחכה כאן לאישור שלכם.</p>}
        </div>
        <div className="card lg:col-span-2">
          <div className="card-title">משיכות אחרונות</div>
          {pulls.length ? (
            <ul className="divide-y divide-line text-sm">
              {pulls.map((p) => {
                const failed = p.summary.filter((x) => x.status === "failed");
                const gaps = p.summary.reduce((n, x) => n + x.missing, 0);
                return (
                  <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
                    <div className="min-w-0"><div className="font-medium"><bdi>{p.site || p.source}</bdi> · נכון ל-{dateLabel(p.pulled_on)}</div><div className="text-xs text-muted">{p.summary.length === 1 ? "פריט אחד" : `${p.summary.length} פריטים`}{gaps ? ` · ${gaps} שדות חסרים` : ""} · התקבל {stampLabel(p.at)}</div></div>
                    <Chip tone={failed.length ? "neg" : "pos"}>{failed.length ? `${failed.length} נכשלו` : "נשמר"}</Chip>
                  </li>
                );
              })}
            </ul>
          ) : <p className="text-sm text-muted">עוד לא התקבלו נתונים מ-Muse.</p>}
        </div>
      </div>
    </>
  );
}
