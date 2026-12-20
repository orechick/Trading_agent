import Link from "next/link";
import { q } from "@/lib/db";
import { currentMonth, dateLabel, ils, monthLabel } from "@/lib/format";
import { CashflowBars } from "@/components/Charts";
import { Chip, Empty, Money, PageHeader, Stat } from "@/components/ui";
import { Submit } from "@/components/Submit";
import { addRule, deleteRule, setBusiness } from "@/lib/actions";

/** Tax payments are not business expenses: they are shown apart so the P&L is profit before tax. */
function taxKind(name: string): "vat" | "income" | "bl" | null {
  if (/מ\. ?ע\. ?מ|מע"?מ|מע״מ/.test(name)) return "vat";
  if (/מס הכנסה/.test(name)) return "income";
  if (/ביטוח לאומי/.test(name)) return "bl";
  return null;
}
const TAX_LABEL = { vat: "מע״מ", income: "מקדמות מס הכנסה", bl: "ביטוח לאומי" } as const;

export default async function BusinessPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const thisYear = Number(currentMonth().slice(0, 4));
  const year = /^\d{4}$/.test(sp.year ?? "") ? Number(sp.year) : thisYear;
  const onlyMissing = sp.missing === "1";

  const [txs, rules, suggestions, categories] = await Promise.all([
    q<{ transaction_id: string; tx_date: Date; cashflow_month: string; business_name: string; amount: string; is_income: boolean; category: string; business_source: string | null; doc_id: number | null; doc_number: string | null }>(
      `SELECT t.transaction_id, t.tx_date, t.cashflow_month, t.business_name, t.amount, t.is_income, t.category, m.business_source,
          d.id AS doc_id, d.doc_number
       FROM transactions t JOIN tx_meta m USING (transaction_id)
       LEFT JOIN LATERAL (SELECT id, doc_number FROM documents WHERE transaction_id = t.transaction_id ORDER BY id LIMIT 1) d ON true
       WHERE m.is_business AND t.cashflow_month LIKE $1 ORDER BY t.tx_date DESC`,
      [`${year}-%`],
    ),
    q<{ id: number; field: string; pattern: string; hits: string }>(
      `SELECT r.*, (SELECT count(*) FROM transactions t WHERE (r.field = 'category' AND t.category = r.pattern)
          OR (r.field = 'business_name' AND t.business_name ILIKE '%' || r.pattern || '%')) AS hits
       FROM business_rules r ORDER BY r.id`,
    ),
    q<{ business_name: string; n: string; total: string }>(
      `SELECT t.business_name, count(*) AS n, sum(t.amount) AS total
       FROM transactions t JOIN tx_meta m USING (transaction_id)
       WHERE m.is_business AND m.business_source = 'manual' AND t.business_name <> ''
         AND NOT EXISTS (SELECT 1 FROM business_rules r WHERE r.field = 'business_name' AND t.business_name ILIKE '%' || r.pattern || '%')
       GROUP BY 1 ORDER BY 2 DESC LIMIT 6`,
    ),
    q<{ category: string }>("SELECT DISTINCT category FROM transactions WHERE category IS NOT NULL ORDER BY 1"),
  ]);

  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`);
  const byMonth = months.map((month) => {
    const rows = txs.filter((t) => t.cashflow_month === month);
    const income = rows.filter((t) => t.is_income).reduce((s, t) => s + Number(t.amount), 0);
    const expense = rows.filter((t) => !t.is_income && !taxKind(t.business_name)).reduce((s, t) => s + Number(t.amount), 0);
    return { month, income, expense, net: income - expense, missing: rows.filter((t) => !t.doc_id).length, count: rows.length };
  });
  const income = byMonth.reduce((s, m) => s + m.income, 0);
  const expense = byMonth.reduce((s, m) => s + m.expense, 0);
  const missing = txs.filter((t) => !t.doc_id);
  const taxes = { vat: 0, income: 0, bl: 0 };
  for (const t of txs) {
    const k = taxKind(t.business_name);
    if (k) taxes[k] += (t.is_income ? -1 : 1) * Number(t.amount);
  }
  const taxTotal = taxes.vat + taxes.income + taxes.bl;
  const byCategory = new Map<string, number>();
  for (const t of txs.filter((t) => !t.is_income && !taxKind(t.business_name))) byCategory.set(t.category, (byCategory.get(t.category) ?? 0) + Number(t.amount));
  const shown = onlyMissing ? missing : txs;

  return (
    <>
      <PageHeader title="העסק של איילת" subtitle={`שנת ${year} · עסקאות מתויגות אוטומטית לפי כללים, מקושרות לחשבוניות לפי מזהה העסקה ב-RiseUp`}>
        <Link className="btn-ghost" href={`/business?year=${year - 1}`}>→ {year - 1}</Link>
        {year < thisYear ? <Link className="btn-ghost" href={`/business?year=${year + 1}`}>{year + 1} ←</Link> : null}
        <a className="btn" href={`/api/business/export?year=${year}`}>ייצוא לרו״ח (CSV)</a>
      </PageHeader>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="הכנסות העסק" value={ils(income)} />
        <Stat label="הוצאות העסק" value={ils(expense)} />
        <Stat label="רווח לפני מס" value={ils(income - expense)} tone={income - expense >= 0 ? "pos" : "neg"} />
        <Stat label="מסים ששולמו" value={ils(taxTotal)} hint={`מע״מ ${ils(taxes.vat)} · מס הכנסה ${ils(taxes.income)} · ב״ל ${ils(taxes.bl)}`} />
        <Stat label="עסקאות בלי חשבונית" value={String(missing.length)} tone={missing.length ? "warn" : "pos"} hint={`מתוך ${txs.length} עסקאות`} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <div className="card lg:col-span-2">
          <div className="card-title">רווח והפסד חודשי</div>
          <CashflowBars data={byMonth.map((m) => ({ label: monthLabel(m.month, true), income: Math.round(m.income), expense: Math.round(m.expense), net: Math.round(m.net) }))} />
        </div>
        <div className="card">
          <div className="card-title">הוצאות לפי קטגוריה (הכנה לדוח שנתי)</div>
          {byCategory.size ? (
            <table className="tbl"><tbody>
              {[...byCategory].sort((a, b) => b[1] - a[1]).map(([c, v]) => <tr key={c}><td>{c}</td><td className="text-end"><Money value={v} /></td></tr>)}
              <tr className="font-semibold"><td>סה״כ</td><td className="text-end"><Money value={expense} /></td></tr>
            </tbody></table>
          ) : <Empty>אין הוצאות מתויגות</Empty>}
          {taxTotal ? (
            <>
              <div className="card-title mt-4">תשלומי מסים (לא נכללים ברווח)</div>
              <table className="tbl"><tbody>
                {(Object.keys(taxes) as (keyof typeof taxes)[]).filter((k) => taxes[k]).map((k) => <tr key={k}><td>{TAX_LABEL[k]}</td><td className="text-end"><Money value={taxes[k]} /></td></tr>)}
              </tbody></table>
            </>
          ) : null}
        </div>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <div className="card lg:col-span-2">
          <div className="mb-3 flex items-center justify-between">
            <div className="card-title !mb-0">עסקאות העסק</div>
            <div className="flex gap-1">
              <Link href={`/business?year=${year}`} className={`rounded-lg px-2.5 py-1 text-xs ${!onlyMissing ? "bg-brand text-white" : "bg-paper text-muted"}`}>הכול</Link>
              <Link href={`/business?year=${year}&missing=1`} className={`rounded-lg px-2.5 py-1 text-xs ${onlyMissing ? "bg-brand text-white" : "bg-paper text-muted"}`}>חסרה חשבונית ({missing.length})</Link>
            </div>
          </div>
          {shown.length ? (
            <div className="max-h-[32rem] overflow-y-auto">
              <table className="tbl">
                <thead><tr><th>תאריך</th><th>בית עסק</th><th>קטגוריה</th><th className="!text-end">סכום</th><th>חשבונית</th><th>תיוג</th></tr></thead>
                <tbody>
                  {shown.map((t) => (
                    <tr key={t.transaction_id}>
                      <td className="num">{dateLabel(t.tx_date)}</td>
                      <td>{t.business_name}</td>
                      <td>{t.category}</td>
                      <td className="text-end"><Money value={(t.is_income ? 1 : -1) * Number(t.amount)} signed /></td>
                      <td>
                        {t.doc_id
                          ? <a href={`/api/documents/${t.doc_id}`} target="_blank" className="chip bg-green-50 text-pos">{t.doc_number ? `מס׳ ${t.doc_number}` : "מצורף"}</a>
                          : <Link href={`/documents?tx=${t.transaction_id}`} className="chip bg-amber-50 text-warn">צרף חשבונית</Link>}
                      </td>
                      <td>
                        <form action={setBusiness} className="flex items-center gap-1">
                          <input type="hidden" name="transaction_id" value={t.transaction_id} />
                          <input type="hidden" name="value" value="0" />
                          <span className="text-xs text-muted">{t.business_source === "rule" ? "כלל" : "ידני"}</span>
                          <button className="btn-danger">הסר</button>
                        </form>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <Empty>{onlyMissing ? "לכל העסקאות יש חשבונית" : "אין עסקאות מתויגות בשנה זו. הוסיפו כלל תיוג או סמנו עסקאות במסך התזרים החודשי."}</Empty>}
        </div>

        <div className="card">
          <div className="card-title">כללי תיוג אוטומטי</div>
          <ul className="space-y-1.5 text-sm">
            {rules.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-2">
                <span><Chip>{r.field === "category" ? "קטגוריה" : "שם בית עסק מכיל"}</Chip> {r.pattern} <span className="text-xs text-muted">({r.hits})</span></span>
                <form action={deleteRule}><input type="hidden" name="id" value={r.id} /><button className="btn-danger">מחק</button></form>
              </li>
            ))}
          </ul>
          <form action={addRule} className="mt-3 space-y-2 border-t border-line pt-3">
            <div className="flex gap-2">
              <select name="field" className="input !w-40"><option value="business_name">שם בית עסק מכיל</option><option value="category">קטגוריה שווה</option></select>
              <input name="pattern" className="input" list="cats" placeholder="למשל: WIX" required minLength={2} />
              <datalist id="cats">{categories.map((c) => <option key={c.category} value={c.category} />)}</datalist>
            </div>
            <Submit className="btn w-full">הוסף כלל</Submit>
          </form>
          {suggestions.length ? (
            <>
              <div className="mt-4 text-xs font-medium text-muted">הצעות לכללים (סומנו ידנית)</div>
              <ul className="mt-1 space-y-1 text-sm">
                {suggestions.map((s) => (
                  <li key={s.business_name} className="flex items-center justify-between gap-2">
                    <span>{s.business_name} <span className="text-xs text-muted">×{s.n}</span></span>
                    <form action={addRule}><input type="hidden" name="field" value="business_name" /><input type="hidden" name="pattern" value={s.business_name} /><button className="btn-ghost">הפוך לכלל</button></form>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          <p className="mt-3 text-xs text-muted">תיוג ידני (במסך התזרים החודשי) גובר תמיד על כלל.</p>
        </div>
      </div>
    </>
  );
}
