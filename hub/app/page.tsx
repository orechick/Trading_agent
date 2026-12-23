import Link from "next/link";
import { after } from "next/server";
import { q } from "@/lib/db";
import { addMonths, agoLabel, currentMonth, dateLabel, ils, monthLabel } from "@/lib/format";
import { capacity, monthSummaries, netWorth, projection } from "@/lib/queries";
import { budgetRows, largeExpenses, seasonalSpikes } from "@/lib/insights";
import { dataSources } from "@/lib/freshness";
import { taxKind } from "@/lib/tax";
import { lastSync, riseupConfigured, syncIfStale, syncRunning } from "@/lib/sync";
import { CashflowBars } from "@/components/Charts";
import { Chip, Empty, Money, PageHeader, Stat } from "@/components/ui";
import { Submit } from "@/components/Submit";
import { syncNow } from "@/lib/actions";
import { SyncWatcher } from "@/components/SyncWatcher";

export const maxDuration = 300;

export default async function Overview() {
  // Refresh from RiseUp in the background when the data is stale (also covers the first backfill).
  after(() => syncIfStale(6).catch((e) => console.error("[hub] sync failed:", e)));
  const now = currentMonth();
  const [history, nw, cap, proj, sync, alerts, syncing] = await Promise.all([
    monthSummaries(addMonths(now, -11), now),
    netWorth(),
    capacity(),
    projection(now, 4, null),
    lastSync(),
    loadAlerts(now),
    syncRunning(),
  ]);
  const cur = history[history.length - 1];
  const hasData = history.some((m) => m.count > 0);
  // The mortgage counts as debt, so without the home's own value net worth looks far worse than it is.
  const homeMissing = nw.mortgage > 0 && !nw.accounts.some((a) => a.kind === "real_estate");
  const cushion = cap.baseline.expense > 0 ? cap.liquidNow / cap.baseline.expense : 0;
  const upcoming = proj.flatMap((m) => m.items.filter((i) => !i.done).map((i) => ({ ...i, at: m.month }))).slice(0, 6);

  return (
    <>
      <PageHeader title="סקירה" subtitle={`${monthLabel(now)} · סנכרון אחרון ${agoLabel(sync?.finished_at)}`}>
        {syncing ? <SyncWatcher /> : (
          <form action={syncNow}>
            <input type="hidden" name="months" value="3" />
            <Submit className="btn-ghost" pendingText="מתחיל…">סנכרון מ-RiseUp</Submit>
          </form>
        )}
      </PageHeader>

      {!riseupConfigured() ? (
        <div className="card mb-4 border-amber-200 bg-amber-50 text-sm text-warn">לא הוגדר טוקן RiseUp (RISEUP_PAT) — אין מקור נתונים.</div>
      ) : sync && sync.ok === false ? (
        <div className="card mb-4 border-red-200 bg-red-50 text-sm text-neg">הסנכרון האחרון נכשל: {sync.message}</div>
      ) : null}

      {!hasData ? (
        <Empty>עדיין אין נתונים. לחצו על ״סנכרון מ-RiseUp״ כדי למשוך את העסקאות.</Empty>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="יתרת עו״ש" value={ils(nw.bank)} hint={`צפי לסוף החודש: ${ils(proj[0].balance ?? nw.bank)}`} />
            <Stat label="נטו החודש" value={ils(cur.net)} tone={cur.net >= 0 ? "pos" : "neg"} hint={`הכנסות ${ils(cur.income)} · הוצאות ${ils(cur.expense)}`} />
            <Stat label="פנוי להשקעה בחודש" value={ils(cap.additionalMonthly)} tone={cap.additionalMonthly > 0 ? "pos" : "warn"} hint="אחרי הפקדות קבועות ורזרבה" />
            <Stat label="שווי נקי" value={ils(nw.net)} hint={homeMissing ? "כולל משכנתא, בלי שווי הדירה" : `נכסים ${ils(nw.assets)} · חובות ${ils(nw.liabilities)}`} />
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-3">
            <div className="card lg:col-span-2">
              <div className="card-title">12 חודשים אחרונים</div>
              <CashflowBars data={history.map((m) => ({ label: monthLabel(m.month, true), income: Math.round(m.income), expense: Math.round(m.expense), net: Math.round(m.net) }))} />
            </div>
            <div className="card">
              <div className="card-title">דורש טיפול</div>
              {alerts.length ? (
                <ul className="divide-y divide-line/70 text-sm [&>li]:py-2 [&>li:first-child]:pt-0">
                  {alerts.map((a) => (
                    <li key={a.text} className="flex items-start justify-between gap-2">
                      <Link href={a.href} className="hover:text-brand">{a.text}</Link>
                      <span className="shrink-0"><Chip tone={a.tone}>{a.badge}</Chip></span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted">אין פריטים פתוחים.</p>
              )}
              <div className="card-title mt-5">הוצאות והכנסות מתוכננות קרובות</div>
              {upcoming.length ? (
                <ul className="space-y-1.5 text-sm">
                  {upcoming.map((i) => (
                    <li key={`${i.id}-${i.at}`} className="flex justify-between gap-2">
                      <span>{i.title} <span className="text-muted">· {monthLabel(i.at, true)}</span></span>
                      <Money value={i.kind === "income" ? i.amount : -i.amount} signed />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted">אין תכנון ל-4 החודשים הקרובים. <Link className="text-brand" href="/annual">הוספה</Link></p>
              )}
            </div>
          </div>

          <dl className="card mt-4 grid gap-x-8 gap-y-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
            {[
              ["חודש טיפוסי", `${ils(cap.baseline.income)} נכנס · ${ils(cap.baseline.expense)} יוצא`, "/cashflow"],
              ["כרית ביטחון", `${cushion.toFixed(1)} מתוך ${cap.emergencyMonths} חודשי הוצאות`, "/advisor"],
              ["השקעות וחיסכון", ils(nw.investments + nw.bankSavings + nw.bankSecurities), "/investments"],
              ["הופקד להשקעות החודש", ils(cur.investOut), "/investments"],
            ].map(([label, value, href]) => (
              <div key={label}>
                <dt className="text-xs text-muted">{label}</dt>
                <dd className="mt-0.5 font-semibold"><Link href={href} className="hover:text-brand">{value}</Link></dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </>
  );
}

async function loadAlerts(now: string) {
  const [biz, docs, expiring, budgets, large, spikes, sources] = await Promise.all([
    q<{ business_name: string }>(
      `SELECT t.business_name FROM transactions t JOIN tx_meta m USING (transaction_id)
       WHERE m.is_business AND NOT t.is_excluded AND t.cashflow_month >= $1
         AND NOT EXISTS (SELECT 1 FROM documents d WHERE d.transaction_id IN (t.transaction_id, m.business_group))`,
      [addMonths(now, -2)],
    ),
    q<{ c: string }>("SELECT count(*) AS c FROM documents WHERE transaction_id IS NULL AND doc_type IN ('receipt','invoice')"),
    q<{ filename: string; vendor: string | null; expires_on: Date }>(
      "SELECT filename, vendor, expires_on FROM documents WHERE expires_on IS NOT NULL AND expires_on <= current_date + 45 ORDER BY expires_on LIMIT 4",
    ),
    budgetRows(now),
    largeExpenses(),
    seasonalSpikes(1),
    dataSources(),
  ]);
  const out: { text: string; href: string; badge: string; tone: "warn" | "neg" | "muted" }[] = [];
  const behind = sources.filter((s) => s.level === "stale" || s.level === "missing");
  if (behind.length) out.push({ text: `נתונים לא עדכניים: ${behind.map((s) => s.name).join(", ")}`, href: "/settings#freshness", badge: String(behind.length), tone: "warn" });
  const over = budgets.filter((b) => b.status === "over");
  const pace = budgets.filter((b) => b.status === "pace");
  if (over.length) out.push({ text: `חריגה מתקציב: ${over.slice(0, 3).map((b) => b.category).join(", ")}`, href: "/budgets", badge: String(over.length), tone: "neg" });
  if (pace.length) out.push({ text: `בקצב לחריגה: ${pace.slice(0, 3).map((b) => b.category).join(", ")}`, href: "/budgets", badge: String(pace.length), tone: "warn" });
  for (const l of large.filter((x) => x.bucket && !x.planned).slice(0, 3)) {
    out.push({ text: `${l.name} — צפוי ${ils(l.amount)} סביב ${dateLabel(l.dueDate)} (לא בתכנון)`, href: "/budgets", badge: `${l.bucket} יום`, tone: l.bucket === 30 ? "neg" : "warn" });
  }
  for (const s of spikes.slice(0, 2)) out.push({ text: `עונתי: ${s.category} בחודש הבא — בערך ${ils(s.expected)}`, href: "/budgets", badge: "עונתי", tone: "muted" });
  const noInvoice = biz.filter((t) => !taxKind(t.business_name)).length;
  if (noInvoice) out.push({ text: "עסקאות עסקיות בלי חשבונית (3 חודשים אחרונים)", href: "/business", badge: String(noInvoice), tone: "warn" });
  if (Number(docs[0].c)) out.push({ text: "מסמכים שלא קושרו לעסקה", href: "/documents?filter=unlinked", badge: docs[0].c, tone: "muted" });
  for (const d of expiring) {
    out.push({ text: `${d.vendor || d.filename} — תוקף עד ${dateLabel(d.expires_on)}`, href: "/documents?filter=expiring", badge: "פג בקרוב", tone: "neg" });
  }
  return out;
}
