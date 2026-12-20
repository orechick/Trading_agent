import Link from "next/link";
import { addMonths, currentMonth, dateLabel, ils, isMonth, monthLabel } from "@/lib/format";
import { budgetRows, largeExpenses, seasonalSpikes } from "@/lib/insights";
import { Bar, Chip, Empty, Money, PageHeader, Stat } from "@/components/ui";
import { addPlanItem, budgetsFromTypical, setBudget } from "@/lib/actions";

const STATUS: Record<string, { label: string; tone: "neg" | "warn" | "pos" | "muted" }> = {
  over: { label: "חריגה", tone: "neg" },
  pace: { label: "בקצב לחריגה", tone: "warn" },
  ok: { label: "בתקציב", tone: "pos" },
  none: { label: "ללא תקציב", tone: "muted" },
};

export default async function BudgetsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const now = currentMonth();
  const month = isMonth(sp.month) ? sp.month : now;
  const [rows, spikes, large] = await Promise.all([budgetRows(month), seasonalSpikes(4), largeExpenses()]);

  const budgeted = rows.filter((r) => r.budget != null);
  const totalBudget = budgeted.reduce((s, r) => s + r.budget!, 0);
  const spentBudgeted = budgeted.reduce((s, r) => s + r.spent, 0);
  const over = rows.filter((r) => r.status === "over");
  const pace = rows.filter((r) => r.status === "pace");
  const unbudgeted = rows.filter((r) => r.budget == null && r.typical > 0);
  const soon = large.filter((l) => l.bucket);

  return (
    <>
      <PageHeader title="תקציב והתראות" subtitle={`${monthLabel(month)} · תקציב לכל קטגוריה, מגמה מול החודש הקודם, עונתיות והוצאות שנתיות גדולות`}>
        <Link className="btn-ghost" href={`/budgets?month=${addMonths(month, -1)}`}>→ {monthLabel(addMonths(month, -1), true)}</Link>
        {month < now ? <Link className="btn-ghost" href={`/budgets?month=${addMonths(month, 1)}`}>{monthLabel(addMonths(month, 1), true)} ←</Link> : null}
      </PageHeader>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="תקציב חודשי (קטגוריות עם תקציב)" value={ils(totalBudget)} hint={`${budgeted.length} קטגוריות`} />
        <Stat label="הוצאה בפועל בהן" value={ils(spentBudgeted)} tone={spentBudgeted > totalBudget && totalBudget > 0 ? "neg" : undefined} hint={totalBudget ? `${Math.round((spentBudgeted / totalBudget) * 100)}% מהתקציב` : ""} />
        <Stat label="קטגוריות בחריגה" value={String(over.length)} tone={over.length ? "neg" : "pos"} hint={pace.length ? `${pace.length} נוספות בקצב לחריגה` : ""} />
        <Stat label="הוצאות גדולות ב-90 יום הקרובים" value={String(soon.length)} tone={soon.some((s) => !s.planned) ? "warn" : undefined} hint={soon.length ? ils(soon.reduce((s, l) => s + l.amount, 0)) : ""} />
      </div>

      {over.length || pace.length ? (
        <div className="card mt-4 border-red-200 bg-red-50/40">
          <div className="card-title">התראות חריגה</div>
          <ul className="space-y-1 text-sm">
            {[...over, ...pace].map((r) => (
              <li key={r.category}>
                <Chip tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Chip> <b>{r.category}</b>: {ils(r.spent)} מתוך {ils(r.budget!)}
                {r.status === "pace" ? <span className="text-muted"> · צפי לסוף החודש {ils(r.projected)}</span> : <span className="text-neg"> · חריגה של {ils(r.spent - r.budget!)}</span>}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <div className="card lg:col-span-2">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="card-title !mb-0">קטגוריות</div>
            {unbudgeted.length ? (
              <form action={budgetsFromTypical}>
                {unbudgeted.map((r) => <input key={r.category} type="hidden" name="pair" value={`${r.category}\u0001${Math.round(r.typical)}`} />)}
                <button className="btn-ghost">קבע תקציב לפי חודש טיפוסי ({unbudgeted.length})</button>
              </form>
            ) : null}
          </div>
          {rows.length ? (
            <div className="overflow-x-auto">
              <table className="tbl min-w-[640px]">
                <thead><tr><th>קטגוריה</th><th className="!text-end">החודש</th><th className="!text-end">חודש קודם</th><th className="!text-end">מגמה</th><th className="!text-end">טיפוסי</th><th>תקציב</th><th className="w-32">ניצול</th></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.category}>
                      <td><Link className="hover:text-brand" href={`/cashflow?month=${month}`}>{r.category}</Link></td>
                      <td className="text-end"><Money value={r.spent} /></td>
                      <td className="text-end text-muted"><Money value={r.prev} /></td>
                      <td className={`num text-end text-xs ${r.trendPct == null ? "text-muted" : r.trendPct > 15 ? "text-neg" : r.trendPct < -15 ? "text-pos" : "text-muted"}`}>
                        {r.trendPct == null ? "—" : Math.abs(r.trendPct) < 1 ? "=" : `${r.trendPct > 0 ? "▲" : "▼"} ${Math.abs(r.trendPct).toFixed(0)}%`}
                      </td>
                      <td className="text-end text-muted"><Money value={r.typical} /></td>
                      <td>
                        <form action={setBudget} className="flex items-center gap-1">
                          <input type="hidden" name="category" value={r.category} />
                          <input name="monthly" type="number" min="0" step="50" defaultValue={r.budget ?? ""} placeholder={String(Math.ceil(r.typical / 50) * 50)} className="input !w-24 !py-1 text-xs" />
                          <button className="btn-ghost !px-2 !py-1 text-xs">שמור</button>
                        </form>
                      </td>
                      <td>{r.budget ? <><Bar value={r.spent} max={r.budget} tone={r.status === "over" ? "neg" : r.status === "pace" ? "warn" : "brand"} /><div className="mt-0.5 text-[11px] text-muted">{Math.round((r.used ?? 0) * 100)}%</div></> : <Chip>{STATUS.none.label}</Chip>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <Empty>אין הוצאות בחודש זה</Empty>}
          <p className="mt-2 text-xs text-muted">״טיפוסי״ = חציון 6 החודשים שלפני. ״בקצב לחריגה״ = לפי קצב ההוצאה עד היום. מחיקת הסכום ושמירה מסירה את התקציב.</p>
        </div>

        <div className="space-y-4">
          <div className="card">
            <div className="card-title">הוצאות עונתיות צפויות</div>
            {spikes.length ? (
              <ul className="space-y-2 text-sm">
                {spikes.map((s) => (
                  <li key={s.category + s.month}>
                    <div className="flex items-center justify-between gap-2"><span><b>{s.category}</b> · {monthLabel(s.month)}</span><Money value={s.expected} /></div>
                    <div className="text-xs text-muted">בדרך כלל {ils(s.typical)} בחודש · תוספת צפויה {ils(s.extra)}{s.years > 1 ? " · חזר בשתי השנים האחרונות" : ""}</div>
                  </li>
                ))}
              </ul>
            ) : <Empty>לא זוהו קפיצות עונתיות ב-4 החודשים הקרובים</Empty>}
          </div>
        </div>
      </div>

      <div className="card mt-4">
        <div className="card-title">הוצאות שנתיות גדולות — תזכורות 30/60/90 יום</div>
        <p className="mb-2 text-xs text-muted">תשלומים חד-פעמיים מעל ₪2,000 מ-13 החודשים האחרונים שצפויים לחזור באותו מועד בשנה הבאה (ביטוחים, רישוי, מחנות, ארנונה שנתית…). ״הוסף לתכנון״ מכניס אותם לתזרים השנתי.</p>
        {large.length ? (
          <div className="overflow-x-auto">
            <table className="tbl min-w-[640px]">
              <thead><tr><th>בית עסק</th><th>קטגוריה</th><th>שולם לאחרונה</th><th className="!text-end">סכום</th><th>צפוי</th><th>תזכורת</th><th /></tr></thead>
              <tbody>
                {large.map((l) => (
                  <tr key={l.name}>
                    <td>{l.name} {l.installments ? <Chip>תשלומים</Chip> : null}</td>
                    <td className="text-muted">{l.category}</td>
                    <td className="num">{dateLabel(l.lastDate)}</td>
                    <td className="text-end"><Money value={l.amount} /></td>
                    <td className="num">{dateLabel(l.dueDate)} <span className="text-xs text-muted">({l.daysLeft >= 0 ? `בעוד ${l.daysLeft} ימים` : "עבר המועד"})</span></td>
                    <td>{l.bucket ? <Chip tone={l.bucket === 30 ? "neg" : l.bucket === 60 ? "warn" : "brand"}>{l.bucket} יום</Chip> : <span className="text-xs text-muted">—</span>}</td>
                    <td className="text-end">
                      {l.planned ? <Chip tone="pos">בתכנון</Chip> : (
                        <form action={addPlanItem}>
                          <input type="hidden" name="title" value={l.name} />
                          <input type="hidden" name="kind" value="expense" />
                          <input type="hidden" name="amount" value={Math.round(l.amount)} />
                          <input type="hidden" name="month" value={l.dueDate.slice(0, 7)} />
                          <button className="btn-ghost">הוסף לתכנון</button>
                        </form>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>לא נמצאו הוצאות שנתיות גדולות</Empty>}
      </div>
    </>
  );
}
