import Link from "next/link";
import { q } from "@/lib/db";
import { addMonths, currentMonth, dateLabel, ils, isMonth, monthLabel } from "@/lib/format";
import { INVEST_SQL, monthSummaries } from "@/lib/queries";
import { Donut } from "@/components/Charts";
import { Bar, Chip, Empty, Money, PageHeader, Stat } from "@/components/ui";
import { AutoSelect } from "@/components/AutoSubmit";
import { setBusiness, setTxProject } from "@/lib/actions";

interface Tx {
  transaction_id: string;
  tx_date: Date;
  business_name: string;
  amount: string;
  is_income: boolean;
  category: string;
  actual_type: string | null;
  source: string | null;
  is_excluded: boolean;
  is_installment: boolean;
  is_business: boolean | null;
  project_id: number | null;
  docs: string;
}

const SOURCES: Record<string, string> = { mizrahi: "מזרחי", leumicard: "מקס", isracard: "ישראכרט", cal: "כאל", poalim: "הפועלים", leumi: "לאומי" };

export default async function CashflowPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const now = currentMonth();
  const month = isMonth(sp.month) ? sp.month : now;
  const view = sp.view ?? "all";
  const category = sp.category ?? "";
  const search = (sp.q ?? "").trim();

  const [summary, cats, txs, projects] = await Promise.all([
    monthSummaries(addMonths(month, -3), month),
    q<{ category: string; total: string; avg: string }>(
      `SELECT t.category,
          coalesce(sum(t.amount) FILTER (WHERE t.cashflow_month = $1), 0) AS total,
          coalesce(sum(t.amount) FILTER (WHERE t.cashflow_month < $1), 0) / 3 AS avg
       FROM transactions t
       WHERE NOT t.is_excluded AND NOT t.is_income AND NOT ${INVEST_SQL} AND t.cashflow_month BETWEEN $2 AND $1
       GROUP BY 1 HAVING coalesce(sum(t.amount) FILTER (WHERE t.cashflow_month = $1), 0) > 0 ORDER BY 2 DESC`,
      [month, addMonths(month, -3)],
    ),
    q<Tx>(
      `SELECT t.transaction_id, t.tx_date, t.business_name, t.amount, t.is_income, t.category, t.actual_type, t.source,
          t.is_excluded, t.is_installment, m.is_business, m.project_id,
          (SELECT count(*) FROM documents d WHERE d.transaction_id = t.transaction_id) AS docs
       FROM transactions t LEFT JOIN tx_meta m USING (transaction_id)
       WHERE t.cashflow_month = $1
         AND ($2 = '' OR t.category = $2)
         AND ($3 = '' OR t.business_name ILIKE '%' || $3 || '%')
         AND CASE $4
               WHEN 'income' THEN t.is_income AND NOT t.is_excluded
               WHEN 'expense' THEN NOT t.is_income AND NOT t.is_excluded
               WHEN 'fixed' THEN t.actual_type = 'fixed' AND NOT t.is_excluded
               WHEN 'business' THEN coalesce(m.is_business, false)
               WHEN 'excluded' THEN t.is_excluded
               ELSE NOT t.is_excluded END
       ORDER BY t.tx_date DESC, t.amount DESC`,
      [month, category, search, view],
    ),
    q<{ id: number; name: string }>("SELECT id, name FROM projects WHERE status <> 'done' ORDER BY name"),
  ]);
  const cur = summary[summary.length - 1];
  const prev = summary.slice(0, -1);
  const avg = (k: "income" | "expense") => prev.reduce((s, m) => s + m[k], 0) / Math.max(1, prev.filter((m) => m.count).length);
  const link = (patch: Record<string, string>) => {
    const p = new URLSearchParams({ month, view, category, q: search, ...patch });
    for (const [k, v] of [...p]) if (!v || (k === "view" && v === "all")) p.delete(k);
    return `/cashflow?${p}`;
  };
  const maxCat = Math.max(...cats.map((c) => Math.max(Number(c.total), Number(c.avg))), 1);
  const top = cats.slice(0, 8).map((c) => ({ name: c.category, value: Math.round(Number(c.total)) }));
  const rest = cats.slice(8).reduce((s, c) => s + Number(c.total), 0);
  if (rest > 0) top.push({ name: "שאר הקטגוריות", value: Math.round(rest) });
  const VIEWS = [["all", "הכול"], ["income", "הכנסות"], ["expense", "הוצאות"], ["fixed", "קבועות"], ["business", "עסק"], ["excluded", "מחוץ לתזרים"]];

  return (
    <>
      <PageHeader title="תזרים חודשי" subtitle={monthLabel(month)}>
        <Link className="btn-ghost" href={link({ month: addMonths(month, -1) })}>→ חודש קודם</Link>
        <form action="/cashflow"><input type="month" name="month" defaultValue={month} className="input !w-auto !py-1.5" /><button className="btn-ghost ms-1">הצג</button></form>
        {month < addMonths(now, 1) ? <Link className="btn-ghost" href={link({ month: addMonths(month, 1) })}>חודש הבא ←</Link> : null}
      </PageHeader>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="הכנסות" value={ils(cur.income)} hint={`ממוצע 3 חודשים קודמים: ${ils(avg("income"))}`} />
        <Stat label="הוצאות" value={ils(cur.expense)} hint={`קבועות ${ils(cur.fixedExpense)} · משתנות ${ils(cur.variableExpense)}`} />
        <Stat label="נטו" value={ils(cur.net)} tone={cur.net >= 0 ? "pos" : "neg"} hint={`ממוצע הוצאות קודם: ${ils(avg("expense"))}`} />
        <Stat label="הופקד להשקעות וחיסכון" value={ils(cur.investOut)} hint={cur.investIn ? `נמשך: ${ils(cur.investIn)}` : "לא נספר כהוצאה"} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <div className="card">
          <div className="card-title">חלוקת הוצאות</div>
          {top.length ? <Donut data={top} /> : <Empty>אין הוצאות בחודש זה</Empty>}
        </div>
        <div className="card lg:col-span-2">
          <div className="card-title">קטגוריות מול ממוצע 3 החודשים הקודמים</div>
          <div className="max-h-72 space-y-2 overflow-y-auto pe-1">
            {cats.map((c) => {
              const total = Number(c.total);
              const a = Number(c.avg);
              const over = a > 0 && total > a * 1.15;
              return (
                <Link key={c.category} href={link({ category: c.category === category ? "" : c.category })} className={`block rounded-lg px-2 py-1 hover:bg-paper ${c.category === category ? "bg-brand-soft" : ""}`}>
                  <div className="flex items-center justify-between text-sm">
                    <span>{c.category}</span>
                    <span className="flex items-center gap-2">
                      {over ? <Chip tone="warn">+{ils(total - a)}</Chip> : null}
                      <span className="num font-medium">{ils(total)}</span>
                      <span className="num w-20 text-xs text-muted">ממוצע {ils(a)}</span>
                    </span>
                  </div>
                  <Bar value={total} max={maxCat} tone={over ? "warn" : "brand"} />
                </Link>
              );
            })}
          </div>
        </div>
      </div>

      <div className="card mt-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1">
            {VIEWS.map(([v, label]) => (
              <Link key={v} href={link({ view: v })} className={`rounded-lg px-2.5 py-1 text-xs ${view === v ? "bg-brand text-white" : "bg-paper text-muted hover:text-ink"}`}>{label}</Link>
            ))}
            {category ? <Link href={link({ category: "" })} className="chip bg-brand-soft text-brand-dark">{category} ✕</Link> : null}
          </div>
          <form action="/cashflow" className="flex gap-1">
            <input type="hidden" name="month" value={month} />
            {view !== "all" ? <input type="hidden" name="view" value={view} /> : null}
            <input name="q" defaultValue={search} placeholder="חיפוש בית עסק" className="input !w-48 !py-1.5" />
            <button className="btn-ghost">חפש</button>
          </form>
        </div>
        {txs.length ? (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr><th>תאריך</th><th>בית עסק</th><th className="max-sm:hidden">קטגוריה</th><th className="max-sm:hidden">מקור</th><th className="!text-end">סכום</th><th>עסק</th><th>מסמך</th><th className="max-sm:hidden">פרויקט</th></tr>
              </thead>
              <tbody>
                {txs.map((t) => (
                  <tr key={t.transaction_id} className={t.is_excluded ? "text-muted" : ""}>
                    <td className="num">{dateLabel(t.tx_date)}</td>
                    <td>
                      {t.business_name || "—"}
                      <div className="text-xs text-muted sm:hidden">{t.category}</div>
                      {t.actual_type === "fixed" ? <span className="ms-1 text-xs text-muted">קבוע</span> : null}
                      {t.is_installment ? <span className="ms-1 text-xs text-muted">תשלומים</span> : null}
                    </td>
                    <td className="max-sm:hidden">{t.category}</td>
                    <td className="text-xs text-muted max-sm:hidden">{SOURCES[t.source ?? ""] ?? t.source}</td>
                    <td className="text-end"><Money value={t.is_income ? Number(t.amount) : -Number(t.amount)} signed /></td>
                    <td>
                      <form action={setBusiness}>
                        <input type="hidden" name="transaction_id" value={t.transaction_id} />
                        <input type="hidden" name="value" value={t.is_business ? "0" : "1"} />
                        <button className={`chip ${t.is_business ? "bg-brand text-white" : "bg-slate-100 text-slate-500 hover:bg-brand-soft"}`}>{t.is_business ? "עסקי" : "סמן"}</button>
                      </form>
                    </td>
                    <td>
                      <Link href={`/documents?tx=${t.transaction_id}`} className={`chip ${Number(t.docs) ? "bg-green-50 text-pos" : "bg-slate-100 text-slate-500 hover:bg-brand-soft"}`}>
                        {Number(t.docs) ? `${t.docs} מצורף` : "צרף"}
                      </Link>
                    </td>
                    <td className="max-sm:hidden">
                      {projects.length ? (
                        <form action={setTxProject}>
                          <input type="hidden" name="transaction_id" value={t.transaction_id} />
                          <AutoSelect name="project_id" defaultValue={String(t.project_id ?? "")} className="rounded border border-line bg-white px-1 py-0.5 text-xs">
                            <option value="">—</option>
                            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                          </AutoSelect>
                        </form>
                      ) : <span className="text-xs text-muted">—</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>אין עסקאות להצגה</Empty>}
        <p className="mt-2 text-xs text-muted">{txs.length} עסקאות · סה״כ {ils(txs.reduce((s, t) => s + (t.is_income ? 1 : -1) * Number(t.amount), 0))}</p>
      </div>
    </>
  );
}
