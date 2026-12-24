import Link from "next/link";
import { PrintButton } from "@/components/PrintButton";
import { Money, PageHeader, Stat } from "@/components/ui";
import { q } from "@/lib/db";
import { addMonths, currentMonth, dateLabel, ils, isMonth, monthLabel, pct } from "@/lib/format";
import { wealthNow, type WealthSnapshot } from "@/lib/wealth";

export default async function SnapshotPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const now = currentMonth();
  const wanted = (await searchParams).month;
  const month = isMonth(wanted) && wanted < now ? wanted : now;
  const saved = await q<{ month: string; data: WealthSnapshot }>("SELECT month, data FROM wealth_snapshots ORDER BY month DESC LIMIT 36");
  const s = month === now ? await wealthNow() : saved.find((x) => x.month === month)?.data;
  const before = saved.find((x) => x.month === addMonths(month, -1))?.data;
  const diff = s && before ? s.net - before.net : null;
  return (
    <>
      <PageHeader title={`תמונה חודשית · ${monthLabel(month)}`} subtitle={s ? `נכון ל-${dateLabel(s.day)}` : undefined}><PrintButton /></PageHeader>
      {s ? (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="שווי נקי" value={ils(s.net)} hint={s.netLow < s.netHigh ? `טווח ${ils(s.netLow)} עד ${ils(s.netHigh)}, לפי שווי הדירה` : undefined} />
            <Stat label="מול החודש הקודם" value={diff === null ? "—" : ils(diff)} tone={diff === null ? undefined : diff >= 0 ? "pos" : "neg"} hint={diff === null ? "אין תמונה שמורה מהחודש הקודם" : undefined} />
            <Stat label="חודש טיפוסי" value={ils(s.income - s.expense)} hint={`${ils(s.income)} נכנס, ${ils(s.expense)} יוצא`} />
            <Stat label="פנוי להשקעה בחודש" value={ils(s.toInvest)} />
          </div>
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            {([["נכסים", s.lines, s.assets], ["חובות", s.debts, s.liabilities]] as const).map(([title, lines, total]) => (
              <div key={title} className="card"><div className="card-title">{title}</div>
                <table className="tbl"><tbody>{lines.map((l) => <tr key={l.label}><td>{l.label}</td><td className="text-end">{l.value === null ? <span className="text-warn">יתרה חסרה</span> : <Money value={l.value} />}</td></tr>)}</tbody>
                  <tfoot><tr><td className="font-semibold">סה״כ</td><td className="text-end font-semibold"><Money value={total} /></td></tr></tfoot></table></div>
            ))}
          </div>
          <div className="card mt-4 text-sm"><div className="card-title">סיכונים ונתונים</div>
            <ul className="list-disc space-y-1.5 ps-5">
              <li>מניות מהעבודה: {pct(s.stockShare)} מההשקעות והחיסכון.</li>
              <li>נכסים דולריים ישירים: {pct(s.usdShare)}.</li>
              {s.yearAhead === null ? null : <li>עו״ש צפוי בעוד שנה, לפי התכנון: {ils(s.yearAhead)}.</li>}
              <li>{s.stale.length ? <>נתונים ישנים מ-35 ימים: {s.stale.join(", ")}.</> : "כל היתרות מהחודש האחרון."}</li>
            </ul></div>
        </>
      ) : <p className="card text-sm text-muted">אין תמונה שמורה לחודש הזה.</p>}
      {saved.length ? <nav className="mt-4 flex flex-wrap gap-2 print:hidden" aria-label="חודשים קודמים">{saved.map((x) => <Link key={x.month} href={`/snapshot?month=${x.month}`} className={x.month === month ? "btn" : "btn-ghost"}>{monthLabel(x.month, true)}</Link>)}</nav> : null}
    </>
  );
}
