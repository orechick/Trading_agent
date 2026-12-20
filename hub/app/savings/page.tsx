import Link from "next/link";
import { getSnapshot, q } from "@/lib/db";
import { addMonths, currentMonth, ils, monthLabel } from "@/lib/format";
import { INVEST_SQL } from "@/lib/queries";
import { Bar, Chip, Empty, Money, PageHeader, Stat } from "@/components/ui";
import { Submit } from "@/components/Submit";
import { deleteTarget, setTarget } from "@/lib/actions";

interface Benchmark { category: string; customerSpend: number; customerSpendPercentile: number; similarCustomersMean: number }

const TIPS: [RegExp, string][] = [
  [/תקשורת|סלולר|אינטרנט|פרטנר|סלקום|הוט|בזק|פלאפון|גולן/, "מחירי תקשורת יורדים כל הזמן — בקשו הצעה ממתחרה ואז התקשרו למחלקת שימור."],
  [/ביטוח|הראל|מגדל|כלל|הפניקס|מנורה|איילון|ליברה|AIG/i, "בדקו כפל ביטוחים ב״הר הביטוח״ והשוו מחיר לפני החידוש השנתי."],
  [/דיגיטל|NETFLIX|SPOTIFY|APPLE|GOOGLE|DISNEY|YES|CELLCOM TV|HBO|AMAZON/i, "מנוי דיגיטלי — בדקו אם עדיין בשימוש, ואם יש חבילה משפחתית או שנתית זולה יותר."],
  [/חשמל|גז/, "ספקי חשמל פרטיים מציעים 5%–20% הנחה קבועה בלי החלפת תשתית."],
  [/כושר|חדר|סטודיו|חוג/, "מנוי שנתי או הקפאה בתקופות היעדרות יכולים לחסוך חודש-חודשיים בשנה."],
  [/עמלות|דמי כרטיס|דמי ניהול/, "עמלות ודמי כרטיס כמעט תמיד ניתנות לביטול בשיחה אחת עם הבנק / חברת האשראי."],
  [/משכנתא/, "בדקו מיחזור משכנתא — במיוחד במסלולי הפריים והמשתנה."],
];
const tipFor = (text: string) => TIPS.find(([re]) => re.test(text))?.[1];

export default async function SavingsPage() {
  const now = currentMonth();
  const from = addMonths(now, -6);
  const last = addMonths(now, -1);
  const [merchants, recurring, categories, targets, bench] = await Promise.all([
    q<{ business_name: string; category: string; total: string; n: string; months: string }>(
      `SELECT t.business_name, mode() WITHIN GROUP (ORDER BY t.category) AS category, sum(t.amount) AS total, count(*) AS n, count(DISTINCT t.cashflow_month) AS months
       FROM transactions t WHERE NOT t.is_excluded AND NOT t.is_income AND NOT ${INVEST_SQL} AND t.business_name <> ''
         AND t.cashflow_month BETWEEN $1 AND $2 AND t.category NOT IN ('משכנתא')
       GROUP BY 1 ORDER BY 3 DESC LIMIT 25`,
      [from, last],
    ),
    q<{ business_name: string; category: string; months: string; avg: string; first_avg: string; last_amount: string }>(
      `WITH m AS (
         SELECT t.business_name, t.cashflow_month, sum(t.amount) AS amount, mode() WITHIN GROUP (ORDER BY t.category) AS category
         FROM transactions t WHERE NOT t.is_excluded AND NOT t.is_income AND NOT ${INVEST_SQL} AND t.business_name <> ''
           AND t.cashflow_month BETWEEN $1 AND $2 GROUP BY 1, 2)
       SELECT business_name, mode() WITHIN GROUP (ORDER BY category) AS category, count(*) AS months, avg(amount) AS avg,
          avg(amount) FILTER (WHERE cashflow_month < $3) AS first_avg,
          (array_agg(amount ORDER BY cashflow_month DESC))[1] AS last_amount
       FROM m GROUP BY 1
       HAVING count(*) >= 5 AND stddev_pop(amount) <= greatest(avg(amount) * 0.25, 15)
       ORDER BY avg(amount) DESC LIMIT 40`,
      [from, last, addMonths(now, -3)],
    ),
    q<{ category: string; avg: string; cur: string }>(
      `SELECT t.category, coalesce(sum(t.amount) FILTER (WHERE t.cashflow_month < $2), 0) / 3 AS avg,
          coalesce(sum(t.amount) FILTER (WHERE t.cashflow_month = $2), 0) AS cur
       FROM transactions t WHERE NOT t.is_excluded AND NOT t.is_income AND NOT ${INVEST_SQL} AND t.cashflow_month BETWEEN $1 AND $2
       GROUP BY 1 ORDER BY 2 DESC`,
      [addMonths(now, -3), now],
    ),
    q<{ id: number; scope: string; key: string; target_monthly: string; note: string | null }>("SELECT * FROM savings_targets ORDER BY scope, key"),
    getSnapshot<{ benchmarks: Benchmark[] }>("benchmarks"),
  ]);

  const benchmarks = (bench?.data.benchmarks ?? []).filter((b) => b.similarCustomersMean > 0);
  const aboveBench = benchmarks.filter((b) => b.customerSpend > b.similarCustomersMean * 1.1 && b.category !== "משכנתא");
  const benchPotential = aboveBench.reduce((s, b) => s + (b.customerSpend - b.similarCustomersMean), 0);
  const catAvg = new Map(categories.map((c) => [c.category, Number(c.avg)]));
  const catCur = new Map(categories.map((c) => [c.category, Number(c.cur)]));
  const merchantAvg = new Map(merchants.map((m) => [m.business_name, Number(m.total) / 6]));
  const targetRows = targets.map((t) => {
    const avg = t.scope === "category" ? (catAvg.get(t.key) ?? 0) : (merchantAvg.get(t.key) ?? 0);
    return { ...t, target: Number(t.target_monthly), avg, cur: t.scope === "category" ? (catCur.get(t.key) ?? 0) : null };
  });
  const targetPotential = targetRows.reduce((s, t) => s + Math.max(0, t.avg - t.target), 0);
  const recurringTotal = recurring.reduce((s, r) => s + Number(r.avg), 0);
  const pricier = recurring.filter((r) => r.first_avg && Number(r.last_amount) > Number(r.first_avg) * 1.05 && Number(r.last_amount) - Number(r.first_avg) >= 5);
  const targetKeys = new Set(targets.map((t) => `${t.scope}:${t.key}`));

  return (
    <>
      <PageHeader title="אופטימיזציית חיסכון" subtitle={`איפה אפשר לחסוך — לפי בתי עסק, חיובים קבועים והשוואה למשפחות דומות · ${monthLabel(from, true)}–${monthLabel(last, true)}`} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="חיובים חוזרים בחודש" value={ils(recurringTotal)} hint={`${recurring.length} חיובים · ${ils(recurringTotal * 12)} בשנה`} />
        <Stat label="פוטנציאל מול משפחות דומות" value={ils(benchPotential)} tone={benchPotential > 0 ? "warn" : "pos"} hint="לחודש, בקטגוריות שמעל הממוצע" />
        <Stat label="חיסכון חודשי לפי היעדים שלך" value={ils(targetPotential)} tone="pos" hint={`${targets.length} יעדים · ${ils(targetPotential * 12)} בשנה`} />
        <Stat label="חיובים שהתייקרו" value={String(pricier.length)} tone={pricier.length ? "warn" : "pos"} hint="ב-3 החודשים האחרונים" />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <div className="card">
          <div className="card-title">השוואה למשפחות דומות (RiseUp)</div>
          {benchmarks.length ? (
            <table className="tbl">
              <thead><tr><th>תחום</th><th className="!text-end">אתם</th><th className="!text-end">ממוצע דומים</th><th className="!text-end">פער חודשי</th><th>אחוזון</th><th /></tr></thead>
              <tbody>
                {[...benchmarks].sort((a, b) => (b.customerSpend - b.similarCustomersMean) - (a.customerSpend - a.similarCustomersMean)).map((b) => {
                  const gap = b.customerSpend - b.similarCustomersMean;
                  return (
                    <tr key={b.category}>
                      <td>{b.category}</td>
                      <td className="text-end"><Money value={b.customerSpend} /></td>
                      <td className="text-end"><Money value={b.similarCustomersMean} /></td>
                      <td className="text-end"><Money value={-gap} signed /></td>
                      <td><Chip tone={b.customerSpendPercentile >= 75 ? "neg" : b.customerSpendPercentile >= 60 ? "warn" : "pos"}>{b.customerSpendPercentile}</Chip></td>
                      <td className="text-end">
                        {gap > 0 && !targetKeys.has(`category:${b.category}`) ? (
                          <form action={setTarget}><input type="hidden" name="scope" value="category" /><input type="hidden" name="key" value={b.category} /><input type="hidden" name="target_monthly" value={Math.round(b.similarCustomersMean)} /><button className="btn-ghost">קבע כיעד</button></form>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : <Empty>אין נתוני השוואה מ-RiseUp</Empty>}
          <p className="mt-2 text-xs text-muted">אחוזון גבוה = מוציאים יותר ממשפחות דומות (אותו גודל משפחה ורמת הכנסה).</p>
        </div>

        <div className="card">
          <div className="card-title">יעדי חיסכון</div>
          {targetRows.length ? (
            <div className="space-y-3">
              {targetRows.map((t) => (
                <div key={t.id}>
                  <div className="flex items-center justify-between text-sm">
                    <span><Chip>{t.scope === "category" ? "קטגוריה" : "בית עסק"}</Chip> {t.key}</span>
                    <span className="flex items-center gap-2">
                      <span className="text-xs text-muted">ממוצע {ils(t.avg)} → יעד {ils(t.target)}</span>
                      {t.avg > t.target ? <Chip tone="pos">חיסכון {ils(t.avg - t.target)}</Chip> : <Chip tone="pos">ביעד</Chip>}
                      <form action={deleteTarget}><input type="hidden" name="id" value={t.id} /><button className="btn-danger">מחק</button></form>
                    </span>
                  </div>
                  {t.cur !== null ? (
                    <>
                      <Bar value={t.cur} max={Math.max(t.target, t.cur)} tone={t.cur > t.target ? "neg" : "brand"} />
                      <div className="mt-0.5 text-xs text-muted">החודש עד כה: {ils(t.cur)} {t.cur > t.target ? `· חריגה של ${ils(t.cur - t.target)}` : `· נותרו ${ils(t.target - t.cur)}`}</div>
                    </>
                  ) : null}
                </div>
              ))}
            </div>
          ) : <p className="text-sm text-muted">קבעו יעד חודשי לקטגוריה או לבית עסק — מהטבלאות בעמוד או בטופס למטה.</p>}
          <form action={setTarget} className="mt-4 flex flex-wrap items-end gap-2 border-t border-line pt-3">
            <input type="hidden" name="scope" value="category" />
            <div className="min-w-40 flex-1"><label className="label">קטגוריה</label><select name="key" className="input">{categories.map((c) => <option key={c.category} value={c.category}>{c.category} (ממוצע {ils(c.avg)})</option>)}</select></div>
            <div className="w-32"><label className="label">יעד חודשי</label><input name="target_monthly" type="number" min="0" step="any" className="input" required /></div>
            <Submit>קבע יעד</Submit>
          </form>
        </div>
      </div>

      <div className="card mt-4">
        <div className="card-title">חיובים קבועים וחוזרים — מועמדים למשא ומתן</div>
        {recurring.length ? (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>בית עסק</th><th>קטגוריה</th><th className="!text-end">לחודש</th><th className="!text-end">לשנה</th><th>מגמה</th><th>מה אפשר לעשות</th></tr></thead>
              <tbody>
                {recurring.map((r) => {
                  const up = pricier.includes(r);
                  return (
                    <tr key={r.business_name}>
                      <td><Link href={`/cashflow?month=${last}&q=${encodeURIComponent(r.business_name)}`} className="hover:text-brand">{r.business_name}</Link></td>
                      <td>{r.category}</td>
                      <td className="text-end"><Money value={Number(r.avg)} /></td>
                      <td className="text-end"><Money value={Number(r.avg) * 12} /></td>
                      <td>{up ? <Chip tone="warn">התייקר ב-{ils(Number(r.last_amount) - Number(r.first_avg))}</Chip> : <span className="text-xs text-muted">יציב</span>}</td>
                      <td className="text-xs text-muted">{tipFor(`${r.category} ${r.business_name}`) ?? ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <Empty>לא זוהו חיובים חוזרים</Empty>}
      </div>

      <div className="card mt-4">
        <div className="card-title">בתי העסק שבהם מוציאים הכי הרבה (6 חודשים)</div>
        {merchants.length ? (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>בית עסק</th><th>קטגוריה</th><th>קניות</th><th className="!text-end">סה״כ</th><th className="!text-end">ממוצע לחודש</th><th className="!text-end">ממוצע לקנייה</th><th>יעד חודשי</th></tr></thead>
              <tbody>
                {merchants.map((m) => {
                  const perMonth = Number(m.total) / 6;
                  return (
                    <tr key={m.business_name}>
                      <td><Link href={`/cashflow?month=${last}&q=${encodeURIComponent(m.business_name)}`} className="hover:text-brand">{m.business_name}</Link></td>
                      <td>{m.category}</td>
                      <td>{m.n} <span className="text-xs text-muted">ב-{m.months} חודשים</span></td>
                      <td className="text-end"><Money value={Number(m.total)} /></td>
                      <td className="text-end"><Money value={perMonth} /></td>
                      <td className="text-end"><Money value={Number(m.total) / Number(m.n)} /></td>
                      <td>
                        {targetKeys.has(`merchant:${m.business_name}`) ? <Chip tone="brand">יש יעד</Chip> : (
                          <form action={setTarget} className="flex items-center gap-1">
                            <input type="hidden" name="scope" value="merchant" /><input type="hidden" name="key" value={m.business_name} />
                            <input name="target_monthly" type="number" min="0" step="any" placeholder={String(Math.round(perMonth * 0.85))} className="input !w-24 !px-2 !py-1 text-xs" required />
                            <button className="btn-ghost">קבע</button>
                          </form>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <Empty>אין נתונים</Empty>}
      </div>
    </>
  );
}
