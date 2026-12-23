import Link from "next/link";
import { q } from "@/lib/db";
import { currentMonth, dateLabel, ils, monthLabel } from "@/lib/format";
import { CashflowBars } from "@/components/Charts";
import { Chip, Empty, Fold, Money, PageHeader, Stat } from "@/components/ui";
import { Submit } from "@/components/Submit";
import { addCommonRules, addRule, confirmMatch, deleteRule, saveTaxSettings, setBusiness, updateRule } from "@/lib/actions";
import { findMatches } from "@/lib/matches";
import { COMMON, RULE_MATCH } from "@/lib/rules";
import { TAX_LABEL, businessTransactions, inputVat, recognised, taxKind, taxProjection, taxRates, vatReport } from "@/lib/tax";

const TAG: Record<string, string> = { rule: "כלל", vat_split: "לקוח, עם מע״מ", poalim: "מזדמן מהפועלים" };

export default async function BusinessPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const thisYear = Number(currentMonth().slice(0, 4));
  const year = /^\d{4}$/.test(sp.year ?? "") ? Number(sp.year) : thisYear;
  const onlyMissing = sp.missing === "1";

  const [bizTx, rules, suggestions, categories] = await Promise.all([
    businessTransactions(year),
    q<{ id: number; field: string; pattern: string; label: string | null; income_pct: string; vat_pct: string; hits: string }>(
      `SELECT r.*, (SELECT count(*) FROM transactions t WHERE ${RULE_MATCH}) AS hits FROM business_rules r ORDER BY (r.field = 'category'), r.label NULLS LAST, r.id`,
    ),
    q<{ business_name: string; n: string; total: string }>(
      `SELECT t.business_name, count(*) AS n, sum(t.amount) AS total
       FROM transactions t JOIN tx_meta m USING (transaction_id)
       WHERE m.is_business AND m.business_source = 'manual' AND t.business_name <> ''
         AND NOT EXISTS (SELECT 1 FROM business_rules r WHERE ${RULE_MATCH})
       GROUP BY 1 ORDER BY 2 DESC LIMIT 6`,
    ),
    q<{ category: string }>("SELECT DISTINCT category FROM transactions WHERE category IS NOT NULL ORDER BY 1"),
  ]);
  const [rates, matches, unmatchedDocs, candidates] = await Promise.all([
    taxRates(),
    findMatches(),
    q<{ id: number; filename: string; vendor: string | null; amount: string | null; doc_date: string | null }>(
      `SELECT id, filename, vendor, amount, to_char(doc_date, 'YYYY-MM-DD') AS doc_date FROM documents
       WHERE is_business AND transaction_id IS NULL ORDER BY doc_date DESC NULLS LAST LIMIT 20`,
    ),
    // Payees that often serve a home business but are not tagged: the user decides, nothing is added by itself.
    q<{ grp: string; n: string; total: string }>(
      `SELECT g.grp, count(*) AS n, sum(t.amount) AS total
       FROM (VALUES ${COMMON.map((c, i) => `('${i}', '${c.match}')`).join(",")}) AS g(grp, re) JOIN transactions t ON t.business_name ~* g.re
       LEFT JOIN tx_meta m USING (transaction_id)
       WHERE NOT t.is_income AND NOT coalesce(m.is_business, false) AND m.business_source IS DISTINCT FROM 'manual' AND t.cashflow_month LIKE $1 GROUP BY 1`,
      [`${year}-%`],
    ),
  ]);
  const txs = bizTx;
  const offered = new Map(matches.map((m) => [m.txId, m]));
  const vat = vatReport(year, bizTx, rates.vat);
  const proj = taxProjection(year, bizTx, rates);

  // Bank amounts include VAT, which is collected for the state: income, expenses and profit are shown without it.
  const beforeVat = (x: number) => (x * 100) / (100 + rates.vat);
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`);
  const byMonth = months.map((month) => {
    const rows = txs.filter((t) => t.month === month);
    const income = beforeVat(rows.filter((t) => t.is_income && !taxKind(t.name)).reduce((s, t) => s + t.amount, 0));
    const expense = rows.filter((t) => !t.is_income && !taxKind(t.name)).reduce((s, t) => s + recognised(t, rates.vat), 0);
    return { month, income, expense, net: income - expense, count: rows.length };
  });
  const income = byMonth.reduce((s, m) => s + m.income, 0);
  const expense = byMonth.reduce((s, m) => s + m.expense, 0);
  // One client payment can be several bank credits; it needs one invoice, so only its first credit is counted.
  const receipts = new Set<string>();
  const needInvoice = txs.filter((t) => {
    if (taxKind(t.name)) return false;
    if (!t.business_group) return true;
    if (receipts.has(t.business_group)) return false;
    receipts.add(t.business_group);
    return true;
  });
  const missing = needInvoice.filter((t) => !t.doc_id);
  const taxes = { vat: 0, income: 0, bl: 0 };
  for (const t of txs) {
    const k = taxKind(t.name);
    if (k) taxes[k] += (t.is_income ? -1 : 1) * t.amount;
  }
  const taxTotal = taxes.vat + taxes.income + taxes.bl;
  const headings = new Map<string, { paid: number; cost: number; vat: number; n: number; docs: number; pct: Set<number> }>();
  for (const t of txs.filter((t) => !t.is_income && !taxKind(t.name))) {
    const h = headings.get(t.label) ?? { paid: 0, cost: 0, vat: 0, n: 0, docs: 0, pct: new Set<number>() };
    h.paid += t.amount;
    h.cost += recognised(t, rates.vat);
    h.vat += inputVat(t, rates.vat);
    h.n++;
    if (t.doc_id) h.docs++;
    h.pct.add(t.income_pct);
    headings.set(t.label, h);
  }
  const shown = onlyMissing ? missing : txs;

  return (
    <>
      <PageHeader title="העסק של איילת" subtitle={`שנת ${year}`}>
        <Link scroll={false} className="btn-ghost" href={`/business?year=${year - 1}`}>→ {year - 1}</Link>
        {year < thisYear ? <Link scroll={false} className="btn-ghost" href={`/business?year=${year + 1}`}>{year + 1} ←</Link> : null}
        <a className="btn-ghost" href={`/api/business/export?year=${year}`}>CSV</a>
        <a className="btn" href={`/api/business/export-zip?year=${year}`}>חבילה לרו״ח (ZIP + PDF מאוחד)</a>
      </PageHeader>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="הכנסות לפני מע״מ" value={ils(income)} hint={`נכנסו לבנק ${ils(income * (1 + rates.vat / 100))}`} />
        <Stat label="הוצאות מוכרות" value={ils(expense)} hint="החלק המוכר בלבד, בלי מע״מ לקיזוז" />
        <Stat label="רווח לפני מס" value={ils(income - expense)} tone={income - expense >= 0 ? "pos" : "neg"} />
        <Stat label="מסים ששולמו" value={ils(taxTotal)} hint={`מע״מ ${ils(taxes.vat)} · מס הכנסה ${ils(taxes.income)} · ב״ל ${ils(taxes.bl)}`} />
        <Stat label="עסקאות בלי חשבונית" value={String(missing.length)} tone={missing.length ? "warn" : "pos"} hint={`מתוך ${needInvoice.length} עסקאות, בלי תשלומי מסים`} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <div className="card lg:col-span-2">
          <div className="card-title">רווח והפסד חודשי</div>
          <CashflowBars data={byMonth.map((m) => ({ label: monthLabel(m.month, true), income: Math.round(m.income), expense: Math.round(m.expense), net: Math.round(m.net) }))} />
        </div>
        <div className="card">
          <div className="card-title">תשלומי מסים (לא נכללים ברווח)</div>
          {taxTotal ? (
            <>
              <div className="overflow-x-auto">
              <table className="tbl"><tbody>
                {(Object.keys(taxes) as (keyof typeof taxes)[]).filter((k) => taxes[k]).map((k) => <tr key={k}><td>{TAX_LABEL[k]}</td><td className="text-end"><Money value={taxes[k]} /></td></tr>)}
              </tbody></table>
              </div>
            </>
          ) : <p className="text-sm text-muted">אין תשלומי מסים בשנה זו.</p>}
        </div>
      </div>

      <div className="card mt-4">
        <div className="card-title">הוצאות מוכרות ומסמכים</div>
        {headings.size ? (
          <div className="overflow-x-auto">
            <table className="tbl min-w-[640px]">
              <thead><tr><th>סעיף</th><th className="!text-end">שולם</th><th className="!text-end">מוכר</th><th className="!text-end">הוצאה מוכרת</th><th className="!text-end">מע״מ לקיזוז</th><th>קבלות</th></tr></thead>
              <tbody>
                {[...headings].sort((a, b) => b[1].cost - a[1].cost).map(([label, h]) => (
                  <tr key={label}>
                    <td>{label}</td>
                    <td className="text-end"><Money value={h.paid} /></td>
                    <td className="text-end num">{h.pct.size === 1 ? `${[...h.pct][0]}%` : "משתנה"}</td>
                    <td className="text-end"><Money value={h.cost} /></td>
                    <td className="text-end"><Money value={h.vat} /></td>
                    <td><Chip tone={h.docs === h.n ? "pos" : "warn"}>{h.docs} מתוך {h.n}</Chip></td>
                  </tr>
                ))}
                <tr className="font-semibold"><td>סה״כ</td><td className="text-end"><Money value={[...headings.values()].reduce((x, h) => x + h.paid, 0)} /></td><td /><td className="text-end"><Money value={expense} /></td><td className="text-end"><Money value={[...headings.values()].reduce((x, h) => x + h.vat, 0)} /></td><td /></tr>
              </tbody>
            </table>
          </div>
        ) : <Empty>אין הוצאות מתויגות</Empty>}
        <p className="mt-2 text-xs text-muted">האחוזים הם ברירת מחדל זהירה לעסק מהבית ואינם קביעה של רואה החשבון. אשרו אותם מולו ועדכנו למטה, ב״כללי תיוג והכרה״.</p>
        {candidates.length ? (
          <div className="mt-4 border-t border-line pt-3">
            <div className="text-sm font-medium">אולי שייך גם לעסק?</div>
            <ul className="mt-1 divide-y divide-line/70 text-sm">
              {candidates.map((c) => {
                const g = COMMON[Number(c.grp)];
                return (
                  <li key={c.grp} className="flex items-center justify-between gap-2 py-1.5">
                    <span>{g.label} <span className="text-xs text-muted">· {c.n} חיובים · {ils(c.total)} · יוכר {g.income}%</span></span>
                    <form action={addCommonRules}><input type="hidden" name="group" value={g.label} /><Submit className="btn-ghost">הוסף לעסק</Submit></form>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Fold title={<>דוח מע״מ דו-חודשי (עסקאות מול תשומות) · שיעור {rates.vat}%</>} open className="lg:col-span-2">
          <div className="overflow-x-auto">
            <table className="tbl min-w-[720px]">
              <thead><tr><th>תקופה</th><th className="!text-end">מחזור (כולל מע״מ)</th><th className="!text-end">מע״מ עסקאות</th><th className="!text-end">תשומות (כל ההוצאות)</th><th className="!text-end">מע״מ תשומות עם חשבונית</th><th className="!text-end">לתשלום (משוער)</th><th className="!text-end">שולם בפועל</th></tr></thead>
              <tbody>
                {vat.map((p) => (
                  <tr key={p.label} className={p.turnover || p.expenses || p.paid ? "" : "text-slate-400"}>
                    <td className="num">{p.label}</td>
                    <td className="text-end"><Money value={p.turnover} /></td>
                    <td className="text-end"><Money value={p.outputVat} /></td>
                    <td className="text-end"><Money value={p.inputVat} /></td>
                    <td className="text-end"><Money value={p.inputVatDocumented} /></td>
                    <td className="text-end font-semibold"><Money value={p.due} signed /></td>
                    <td className="text-end"><Money value={p.paid - p.refunds} />{p.paid && Math.abs(p.paid - p.refunds - p.due) > 200 ? <span className="mr-1 text-[11px] text-warn">פער {ils(p.paid - p.refunds - p.due)}</span> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-muted">מע״מ מחושב מתוך הסכומים בבנק (כוללי מע״מ). רק הוצאות עם חשבונית מצורפת מקוזזות. התשלום לתקופה נבדק בחודשיים שאחריה. זהו כלי בקרה, לא דיווח רשמי.</p>
        </Fold>
        <div className="card">
          <div className="card-title">תחזית מסים לשנה</div>
          <div className="overflow-x-auto">
          <table className="tbl"><tbody>
            <tr><td>מחזור לפני מע״מ עד היום</td><td className="text-end"><Money value={proj.turnoverYtd} /></td></tr>
            <tr><td>מחזור צפוי לשנה</td><td className="text-end"><Money value={proj.turnoverForecast} /></td></tr>
            <tr><td>רווח עד היום (לפני מס)</td><td className="text-end"><Money value={proj.profitYtd} /></td></tr>
            <tr><td>רווח צפוי לשנה</td><td className="text-end"><Money value={proj.profitForecast} /></td></tr>
            <tr className="bg-paper"><td>מקדמות מס הכנסה ({rates.advance}% מהמחזור)</td><td className="text-end"><Money value={proj.advancesExpected} /></td></tr>
            <tr><td>שולמו בפועל</td><td className="text-end"><Money value={proj.advancesPaid} /></td></tr>
            <tr><td>פער</td><td className={`text-end ${proj.advancesGap > 100 ? "text-warn" : ""}`}><Money value={proj.advancesGap} /></td></tr>
            <tr className="bg-paper"><td>ביטוח לאומי ({rates.bl}% מהרווח)</td><td className="text-end"><Money value={proj.blExpected} /></td></tr>
            <tr><td>שולם בפועל</td><td className="text-end"><Money value={proj.blPaid} /></td></tr>
            <tr><td>פער</td><td className={`text-end ${proj.blGap > 100 ? "text-warn" : ""}`}><Money value={proj.blGap} /></td></tr>
          </tbody></table>
          </div>
          {rates.advance ? <p className="mt-2 text-xs text-muted">מקדמה חודשית משוערת: {ils(proj.monthlyAdvance)} · התשלום הבא עד 15 ב{monthLabel(proj.nextAdvanceMonth)}.</p> : null}
          <form action={saveTaxSettings} className="mt-3 grid grid-cols-3 gap-2 border-t border-line pt-3">
            <div><label className="label">מע״מ %</label><input name="vat_rate" type="number" step="0.1" defaultValue={rates.vat} className="input" /></div>
            <div><label className="label">מקדמות %</label><input name="advance_rate" type="number" step="0.1" defaultValue={rates.advance} className="input" /></div>
            <div><label className="label">ב״ל %</label><input name="bl_rate" type="number" step="0.1" defaultValue={rates.bl} className="input" /></div>
            <Submit className="btn col-span-3">שמור שיעורים</Submit>
          </form>
          <p className="mt-1 text-[11px] text-muted">שיעור המקדמות מופיע בפנקס המקדמות ממס הכנסה; ב״ל — לפי מכתב הקביעה.</p>
        </div>
      </div>

      {unmatchedDocs.length ? (
        <div className="card mt-4">
          <div className="card-title">חשבוניות עסקיות בלי עסקה מקושרת ({unmatchedDocs.length})</div>
          <ul className="space-y-1 text-sm">
            {unmatchedDocs.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-2">
                <span>{d.vendor || d.filename} {d.doc_date ? <span className="text-muted">· {dateLabel(d.doc_date)}</span> : null}</span>
                <span className="flex items-center gap-2">{d.amount ? <Money value={Number(d.amount)} /> : null}<Link href={`/documents?edit=${d.id}`} className="btn-ghost">קשר לעסקה</Link></span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="mt-4 grid items-start gap-4 lg:grid-cols-3">
        <div className="card lg:col-span-2">
          <div className="mb-3 flex items-center justify-between">
            <div className="card-title !mb-0">עסקאות העסק</div>
            <div className="flex gap-1">
              <Link scroll={false} href={`/business?year=${year}`} className={`rounded-lg px-2.5 py-1 text-xs ${!onlyMissing ? "bg-brand text-white" : "bg-paper text-muted"}`}>הכול</Link>
              <Link scroll={false} href={`/business?year=${year}&missing=1`} className={`rounded-lg px-2.5 py-1 text-xs ${onlyMissing ? "bg-brand text-white" : "bg-paper text-muted"}`}>חסרה חשבונית ({missing.length})</Link>
            </div>
          </div>
          {shown.length ? (
            <div className="max-h-[32rem] overflow-y-auto">
              <table className="tbl">
                <thead><tr><th>תאריך</th><th>בית עסק</th><th className="max-sm:hidden">קטגוריה</th><th className="!text-end">סכום</th><th>חשבונית</th><th className="max-sm:hidden">תיוג</th></tr></thead>
                <tbody>
                  {shown.map((t) => (
                    <tr key={t.transaction_id}>
                      <td className="num">{dateLabel(t.tx_date)}</td>
                      <td>{t.name}</td>
                      <td className="max-sm:hidden">{t.is_income ? "הכנסה" : t.label}{!t.is_income && !taxKind(t.name) && t.income_pct < 100 ? <span className="text-xs text-muted"> · {t.income_pct}%</span> : null}</td>
                      <td className="text-end"><Money value={(t.is_income ? 1 : -1) * t.amount} signed /></td>
                      <td>
                        {t.doc_id
                          ? <a href={`/api/documents/${t.doc_id}`} target="_blank" className="chip bg-green-50 text-pos">{t.doc_number ? `מס׳ ${t.doc_number}` : "מצורף"}</a>
                          : offered.has(t.transaction_id) ? <form action={confirmMatch} className="flex items-center gap-1.5"><input type="hidden" name="id" value={offered.get(t.transaction_id)!.docId} /><input type="hidden" name="transaction_id" value={t.transaction_id} /><a href={`/api/documents/${offered.get(t.transaction_id)!.docId}`} target="_blank" className="text-xs text-muted hover:text-brand"><bdi>{offered.get(t.transaction_id)!.vendor}</bdi>?</a><Submit className="btn-ghost" pendingText="…">קשר</Submit></form>
                          : <Link href={`/documents?tx=${t.transaction_id}`} className="chip bg-amber-50 text-warn">צרף חשבונית</Link>}
                      </td>
                      <td className="max-sm:hidden">
                        <form action={setBusiness} className="flex items-center gap-1">
                          <input type="hidden" name="transaction_id" value={t.transaction_id} />
                          <input type="hidden" name="value" value="0" />
                          <span className="text-xs text-muted">{TAG[t.business_source ?? ""] ?? "ידני"}</span>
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

        <Fold title="כללי תיוג והכרה">
          <ul className="divide-y divide-line/70 text-sm">
            {rules.map((x) => (
              <li key={x.id} className="py-2">
                <div className="flex items-center justify-between gap-2">
                  <span>{x.field === "category" ? <Chip>קטגוריה</Chip> : null} {x.pattern} <span className="text-xs text-muted">({x.hits})</span></span>
                  <form action={deleteRule}><input type="hidden" name="id" value={x.id} /><button className="btn-danger">מחק</button></form>
                </div>
                {taxKind(x.pattern) ? null : (
                  <form action={updateRule} className="mt-1 flex items-end gap-1.5">
                    <input type="hidden" name="id" value={x.id} />
                    <label className="flex-1"><span className="label">סעיף</span><input name="label" defaultValue={x.label ?? ""} className="input !py-1 text-xs" /></label>
                    <label className="w-16"><span className="label">הוצאה %</span><input name="income_pct" type="number" min="0" max="100" step="any" defaultValue={Number(x.income_pct)} className="input !px-2 !py-1 text-xs" /></label>
                    <label className="w-16"><span className="label">מע״מ %</span><input name="vat_pct" type="number" min="0" max="100" step="any" defaultValue={Number(x.vat_pct)} className="input !px-2 !py-1 text-xs" /></label>
                    <Submit className="btn-ghost">שמור</Submit>
                  </form>
                )}
              </li>
            ))}
          </ul>
          <form action={addRule} className="mt-3 space-y-2 border-t border-line pt-3">
            <div className="flex gap-2">
              <select name="field" aria-label="סוג הכלל" className="input !w-40"><option value="business_name">שם בית עסק מכיל</option><option value="business_prefix">שם בית עסק מתחיל ב</option><option value="category">קטגוריה שווה</option></select>
              <input name="pattern" aria-label="טקסט לזיהוי" className="input" list="cats" placeholder="למשל: WIX" required minLength={2} />
              <datalist id="cats">{categories.map((c) => <option key={c.category} value={c.category} />)}</datalist>
            </div>
            <div className="flex gap-2">
              <input name="label" aria-label="סעיף" className="input" placeholder="סעיף: תוכנה" />
              <input name="income_pct" type="number" min="0" max="100" step="any" aria-label="אחוז הוצאה מוכרת" className="input !w-24" placeholder="הוצאה %" />
              <input name="vat_pct" type="number" min="0" max="100" step="any" aria-label="אחוז מע״מ לקיזוז" className="input !w-24" placeholder="מע״מ %" />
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
        </Fold>
      </div>
    </>
  );
}
