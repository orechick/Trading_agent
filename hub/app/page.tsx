import Link from "next/link";
import { after } from "next/server";
import { addMonths, agoLabel, currentMonth, ils, monthLabel } from "@/lib/format";
import { monthSummaries, netWorth, projection, stamps } from "@/lib/queries";
import { decision } from "@/lib/goals";
import { loadAlerts } from "@/lib/alerts";
import { AlertList } from "@/components/Alerts";
import { lastSync, riseupConfigured, syncIfStale, syncRunning } from "@/lib/sync";
import { CashflowBars } from "@/components/Charts";
import { Empty, Money, PageHeader, Stat } from "@/components/ui";
import { Submit } from "@/components/Submit";
import { syncNow } from "@/lib/actions";
import { SyncWatcher } from "@/components/SyncWatcher";

export const maxDuration = 300;

export default async function Overview() {
  // Refresh from RiseUp in the background when the data is stale (also covers the first backfill).
  after(() => syncIfStale(6).catch((e) => console.error("[hub] sync failed:", e)));
  const now = currentMonth();
  const [history, nw, plan, proj, sync, alerts, syncing, at] = await Promise.all([
    monthSummaries(addMonths(now, -11), now),
    netWorth(),
    decision(),
    projection(now, 4, null),
    lastSync(),
    loadAlerts(now),
    syncRunning(),
    stamps(),
  ]);
  const cap = plan.cap;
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
            <Stat label="יתרת עו״ש" value={ils(nw.bank)} hint={`צפי לסוף החודש: ${ils(proj[0].balance ?? nw.bank)}`} updated={at.bank} />
            <Stat label="נטו החודש" value={ils(cur.net)} tone={cur.net >= 0 ? "pos" : "neg"} hint={`הכנסות ${ils(cur.income)} · הוצאות ${ils(cur.expense)}`} updated={at.month} />
            <Stat label="פנוי להשקעה בחודש" value={ils(plan.toInvest)} tone={plan.toInvest > 0 ? "pos" : "warn"} hint={plan.goals.length ? "אחרי כרית ביטחון ויעדים" : "אחרי הפקדות, רזרבה וכרית ביטחון"} updated={at.month} />
            <Stat label="שווי נקי" value={ils(nw.net)} hint={homeMissing ? "כולל משכנתא, בלי שווי הדירה" : `ברוטו ${ils(nw.assets)} · חובות ${ils(nw.liabilities)}${nw.homeLow < nw.homeHigh ? ` · טווח לפי הדירה ${ils(nw.netLow)} עד ${ils(nw.netHigh)}` : ""}`} updated={at.netWorth} />
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-3">
            <div className="card lg:col-span-2">
              <div className="card-title">12 חודשים אחרונים</div>
              <CashflowBars data={history.map((m) => ({ label: monthLabel(m.month, true), income: Math.round(m.income), expense: Math.round(m.expense), net: Math.round(m.net) }))} />
            </div>
            <div className="card">
              <div className="mb-3 flex items-center justify-between"><div className="card-title !mb-0">דורש טיפול</div>{alerts.length > 4 ? <Link href="/alerts" className="text-xs font-medium text-brand">כל ה-{alerts.length}</Link> : null}</div>
              {alerts.length ? <AlertList alerts={alerts.slice(0, 4)} /> : <p className="text-sm text-muted">הכול מטופל.</p>}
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
              ...(nw.home ? [["הדירה", nw.homeLow < nw.homeHigh ? `אומדן ${ils(nw.homeLow)} עד ${ils(nw.homeHigh)}` : ils(nw.home), "/home"]] : []),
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
