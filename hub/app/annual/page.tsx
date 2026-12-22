import Link from "next/link";
import { q } from "@/lib/db";
import { currentMonth, ils, monthLabel, monthRange } from "@/lib/format";
import { capacity, planItems, projection, scenarios, spreads } from "@/lib/queries";
import { BalanceArea, CashflowBars } from "@/components/Charts";
import { Chip, Empty, Fold, Money, PageHeader, Stat } from "@/components/ui";
import { Submit } from "@/components/Submit";
import { PlanBoard } from "@/components/PlanBoard";
import { addPlanItem, addScenario, addSpread, deletePlanItem, deleteScenario, deleteSpread, togglePlanItem } from "@/lib/actions";

export default async function AnnualPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const now = currentMonth();
  const thisYear = Number(now.slice(0, 4));
  const year = /^\d{4}$/.test(sp.year ?? "") ? Number(sp.year) : thisYear;
  const scenarioId = sp.scenario ? Number(sp.scenario) || null : null;
  const start = `${year}-01`;

  const [rows, ahead, scen, items, spreadList, cap, bigIncomes, projects] = await Promise.all([
    projection(start, 12, scenarioId),
    projection(now, 13, scenarioId),
    scenarios(),
    planItems(),
    spreads(),
    capacity(),
    q<{ transaction_id: string; business_name: string; amount: string; cashflow_month: string; is_excluded: boolean }>(
      `SELECT transaction_id, business_name, amount, cashflow_month, is_excluded FROM transactions
       WHERE is_income AND amount >= 10000 AND actual_type IS DISTINCT FROM 'fixed' AND cashflow_month >= $1
         AND transaction_id NOT IN (SELECT transaction_id FROM spreads WHERE transaction_id IS NOT NULL)
         AND amount > 1.8 * coalesce((SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY x.amount) FROM transactions x
               WHERE x.is_income AND x.business_name = transactions.business_name
               HAVING count(DISTINCT x.cashflow_month) >= 4), 0)
       ORDER BY cashflow_month DESC, amount DESC LIMIT 12`,
      [`${thisYear - 1}-01`],
    ),
    q<{ id: number; name: string }>("SELECT id, name FROM projects ORDER BY name"),
  ]);
  // Side-by-side: the same year under the base plan and under every scenario.
  const compare = await Promise.all(
    [null, ...scen.map((x) => x.id)].map(async (id) => {
      const r = id === scenarioId ? rows : await projection(start, 12, id);
      const income = r.reduce((s, m) => s + m.income + m.planIncome, 0);
      const expense = r.reduce((s, m) => s + m.expense + m.planExpense, 0);
      const bal = r.filter((m) => m.balance !== null);
      return {
        id,
        name: id ? scen.find((x) => x.id === id)!.name : "בסיס",
        income,
        expense,
        net: r.reduce((s, m) => s + m.net, 0),
        deposits: r.reduce((s, m) => s + m.deposits, 0),
        endBalance: bal.length ? bal[bal.length - 1].balance! : null,
        lowest: bal.length ? Math.min(...bal.map((m) => m.balance!)) : null,
      };
    }),
  );
  const scenario = scen.find((s) => s.id === scenarioId);
  const total = (f: (r: (typeof rows)[number]) => number) => rows.reduce((s, r) => s + f(r), 0);
  const withBalance = ahead.filter((r) => r.balance !== null);
  const lowest = withBalance.length ? withBalance.reduce((a, b) => (b.balance! < a.balance! ? b : a)) : null;
  const href = (patch: Record<string, string | number | null>) => {
    const p = new URLSearchParams();
    const merged = { year, scenario: scenarioId, ...patch };
    for (const [k, v] of Object.entries(merged)) if (v && !(k === "year" && v === thisYear)) p.set(k, String(v));
    const s = p.toString();
    return s ? `/annual?${s}` : "/annual";
  };
  const ROWS: [string, (r: (typeof rows)[number]) => number, boolean][] = [
    ["הכנסות", (r) => r.income, false],
    ["הכנסות מתוכננות", (r) => r.planIncome, false],
    ["הוצאות", (r) => -r.expense, false],
    ["הוצאות מתוכננות", (r) => -r.planExpense, false],
    ["נטו", (r) => r.net, true],
    ["פריסת הכנסות", (r) => r.spreadAdj, false],
    ["תזרים מנוהל", (r) => r.managedNet, true],
    ["הפקדות להשקעות", (r) => -r.deposits, false],
  ];
  const visibleItems = items.filter((i) => i.month.startsWith(String(year)) || (i.repeat_months > 1 && i.month < `${year + 1}-01`));

  return (
    <>
      <PageHeader title="תזרים שנתי ותכנון" subtitle={`${year}${scenario ? ` · תרחיש: ${scenario.name}` : ""} · חודשים עתידיים לפי חודש טיפוסי + תכנון`}>
        <Link className="btn-ghost" href={href({ year: year - 1 })}>→ {year - 1}</Link>
        <Link className="btn-ghost" href={href({ year: year + 1 })}>{year + 1} ←</Link>
        <a className="btn-ghost" href={`/api/annual/export?year=${year}${scenarioId ? `&scenario=${scenarioId}` : ""}`}>ייצוא CSV</a>
        <Link className={`btn-ghost ${!scenarioId ? "!border-brand !text-brand" : ""}`} href={href({ scenario: null })}>בסיס</Link>
        {scen.map((s) => (
          <Link key={s.id} className={`btn-ghost ${scenarioId === s.id ? "!border-brand !text-brand" : ""}`} href={href({ scenario: s.id })}>{s.name}</Link>
        ))}
      </PageHeader>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="הכנסות בשנה" value={ils(total((r) => r.income + r.planIncome))} />
        <Stat label="הוצאות בשנה" value={ils(total((r) => r.expense + r.planExpense))} />
        <Stat label="נטו שנתי" value={ils(total((r) => r.net))} tone={total((r) => r.net) >= 0 ? "pos" : "neg"} />
        <Stat
          label="יתרה חזויה נמוכה ביותר (12 חודשים קדימה)"
          value={lowest ? ils(lowest.balance!) : "—"}
          tone={lowest && lowest.balance! < cap.emergencyTarget ? "warn" : undefined}
          hint={lowest ? `${monthLabel(lowest.month)} · כרית ביטחון ${ils(cap.emergencyTarget)}` : ""}
        />
      </div>

      <div className="card mt-4 overflow-x-auto">
        <table className="tbl min-w-[980px]">
          <thead>
            <tr>
              <th className="sticky right-0 bg-white">₪</th>
              {rows.map((r) => (
                <th key={r.month} className="!text-end">
                  <Link href={`/cashflow?month=${r.month}`} className="hover:text-brand">{monthLabel(r.month, true)}</Link>
                  {r.status === "current" ? <div className="font-normal text-brand">נוכחי</div> : r.status === "future" ? <div className="font-normal">תחזית</div> : <div className="font-normal">בפועל</div>}
                </th>
              ))}
              <th className="!text-end">סה״כ</th>
            </tr>
          </thead>
          <tbody>
            {ROWS.map(([label, f, strong]) => (
              <tr key={label} className={strong ? "bg-paper font-semibold" : ""}>
                <td className={`sticky right-0 whitespace-nowrap ${strong ? "bg-paper" : "bg-white"}`}>{label}</td>
                {rows.map((r) => {
                  const v = f(r);
                  return <td key={r.month} className={`text-end ${r.status === "future" ? "text-slate-500" : ""}`}>{Math.abs(v) < 0.5 ? <span className="text-slate-300">—</span> : <Money value={v} signed={strong || label === "פריסת הכנסות"} className="text-xs" />}</td>;
                })}
                <td className="text-end"><Money value={total(f)} signed={strong} className="text-xs" /></td>
              </tr>
            ))}
            <tr>
              <td className="sticky right-0 whitespace-nowrap bg-white">יתרת עו״ש חזויה</td>
              {rows.map((r) => (
                <td key={r.month} className="text-end">{r.balance === null ? <span className="text-slate-300">—</span> : <Money value={r.balance} className={`text-xs ${r.balance < 0 ? "text-neg" : r.balance < cap.emergencyTarget ? "text-warn" : ""}`} />}</td>
              ))}
              <td />
            </tr>
          </tbody>
        </table>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <div className="card">
          <div className="card-title">הכנסות מול הוצאות</div>
          <CashflowBars data={rows.map((r) => ({ label: monthLabel(r.month, true), income: Math.round(r.income + r.planIncome), expense: Math.round(r.expense + r.planExpense), net: Math.round(r.managedNet) }))} />
          <p className="text-xs text-muted">הקו מציג את התזרים המנוהל (אחרי פריסת הכנסות).</p>
        </div>
        <div className="card">
          <div className="card-title">יתרת עו״ש חזויה — 12 החודשים הקרובים</div>
          {withBalance.length ? <BalanceArea data={withBalance.map((r) => ({ label: monthLabel(r.month, true), balance: Math.round(r.balance!) }))} floor={Math.round(cap.emergencyTarget)} /> : <Empty>אין נתונים</Empty>}
        </div>
      </div>

      <div className="card mt-4">
        <div className="card-title">לוח תכנון — גררו פריט לחודש אחר</div>
        {visibleItems.length ? (
          <PlanBoard
            months={monthRange(start, 12)}
            labels={monthRange(start, 12).map((m) => monthLabel(m, true))}
            items={visibleItems.filter((i) => i.month.startsWith(String(year))).map((i) => ({ id: i.id, title: i.title, kind: i.kind, amount: i.amount, month: i.month, repeat_months: i.repeat_months, done: i.done }))}
          />
        ) : <p className="text-sm text-muted">אין פריטים מתוכננים לשנה זו — הוסיפו למטה.</p>}
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <div className="card">
          <div className="card-title">פריסת הכנסה גדולה לכסף תזרימי</div>
          <p className="mb-3 text-xs text-muted">הכנסה חד-פעמית (בונוס, מענק, מכירה) יוצאת מהחודש שבו התקבלה ומתחלקת שווה על פני החודשים שתבחרו — כך רואים כמה ״מותר״ להוציא בכל חודש.</p>
          {spreadList.length ? (
            <ul className="mb-3 space-y-1.5 text-sm">
              {spreadList.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-2">
                  <span>{s.title} · <Money value={s.total} /> ← {s.months} חודשים מ-{monthLabel(s.start_month, true)} <span className="text-muted">({ils(s.total / s.months)} לחודש)</span></span>
                  <form action={deleteSpread}><input type="hidden" name="id" value={s.id} /><button className="btn-danger">מחק</button></form>
                </li>
              ))}
            </ul>
          ) : null}
          <form action={addSpread} className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            <div className="col-span-2"><label className="label">תיאור</label><input name="title" className="input" placeholder="בונוס שנתי" required /></div>
            <div><label className="label">סכום</label><input name="total" type="number" min="1" step="any" className="input" required /></div>
            <div><label className="label">התקבל בחודש</label><input name="source_month" type="month" className="input" /></div>
            <div><label className="label">פריסה מחודש</label><input name="start_month" type="month" defaultValue={now} className="input" required /></div>
            <div><label className="label">מס׳ חודשים</label><input name="months" type="number" min="1" max="120" defaultValue={12} className="input" required /></div>
            <div className="flex items-end"><Submit>פרוס</Submit></div>
          </form>
          {bigIncomes.length ? (
            <>
              <div className="mt-4 text-xs font-medium text-muted">הכנסות גדולות שזוהו (לחיצה פורסת על 12 חודשים)</div>
              <ul className="mt-1 space-y-1 text-sm">
                {bigIncomes.map((t) => (
                  <li key={t.transaction_id} className="flex items-center justify-between gap-2">
                    <span>{t.business_name} · {monthLabel(t.cashflow_month, true)} {t.is_excluded ? <Chip>מחוץ לתזרים</Chip> : null}</span>
                    <form action={addSpread} className="flex items-center gap-2">
                      <Money value={Number(t.amount)} />
                      <input type="hidden" name="title" value={t.business_name} />
                      <input type="hidden" name="total" value={t.amount} />
                      {t.is_excluded ? null : <input type="hidden" name="source_month" value={t.cashflow_month} />}
                      <input type="hidden" name="start_month" value={t.cashflow_month} />
                      <input type="hidden" name="months" value="12" />
                      <input type="hidden" name="transaction_id" value={t.transaction_id} />
                      <button className="btn-ghost">פרוס</button>
                    </form>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>

        <div className="card">
          <div className="card-title">הוצאות והכנסות מתוכננות</div>
          <form action={addPlanItem} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="col-span-2"><label className="label">תיאור</label><input name="title" className="input" placeholder="חופשה משפחתית" required /></div>
            <div><label className="label">סוג</label><select name="kind" className="input"><option value="expense">הוצאה</option><option value="income">הכנסה</option></select></div>
            <div><label className="label">סכום (לחודש)</label><input name="amount" type="number" min="1" step="any" className="input" required /></div>
            <div><label className="label">חודש</label><input name="month" type="month" defaultValue={now} className="input" required /></div>
            <div><label className="label">חוזר (חודשים)</label><input name="repeat_months" type="number" min="1" max="120" defaultValue={1} className="input" /></div>
            <div><label className="label">פרויקט</label><select name="project_id" className="input"><option value="">—</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
            <div><label className="label">תרחיש</label><select name="scenario_id" className="input" defaultValue={scenarioId ?? ""}><option value="">בסיס (תמיד)</option>{scen.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
            <div className="flex items-end"><Submit>הוסף</Submit></div>
          </form>
          {visibleItems.length ? (
            <div className="overflow-x-auto">
            <table className="tbl mt-3">
              <tbody>
                {visibleItems.map((i) => (
                  <tr key={i.id} className={i.done ? "text-muted line-through" : ""}>
                    <td className="whitespace-nowrap">{monthLabel(i.month, true)}{i.repeat_months > 1 ? ` ×${i.repeat_months}` : ""}</td>
                    <td>{i.title} {i.project_name ? <Chip tone="brand">{i.project_name}</Chip> : null} {i.scenario_id ? <Chip>{scen.find((s) => s.id === i.scenario_id)?.name}</Chip> : null}</td>
                    <td className="text-end"><Money value={i.kind === "income" ? i.amount : -i.amount} signed /></td>
                    <td className="whitespace-nowrap text-end">
                      <form action={togglePlanItem} className="inline"><input type="hidden" name="id" value={i.id} /><button className="btn-ghost">{i.done ? "החזר" : "בוצע"}</button></form>
                      <form action={deletePlanItem} className="inline"><input type="hidden" name="id" value={i.id} /><button className="btn-danger">מחק</button></form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          ) : <p className="mt-3 text-sm text-muted">אין פריטים מתוכננים לשנה זו.</p>}
        </div>
      </div>

      <Fold title={<>השוואת תרחישים — {year}</>} className="mt-4">
        <div className="overflow-x-auto">
          <table className="tbl min-w-[640px]">
            <thead><tr><th>תרחיש</th><th className="!text-end">הכנסות</th><th className="!text-end">הוצאות</th><th className="!text-end">נטו</th><th className="!text-end">הפקדות להשקעות</th><th className="!text-end">יתרה בסוף השנה</th><th className="!text-end">יתרה נמוכה ביותר</th></tr></thead>
            <tbody>
              {compare.map((c) => (
                <tr key={c.id ?? 0} className={c.id === scenarioId ? "bg-brand-soft/50 font-semibold" : ""}>
                  <td><Link href={href({ scenario: c.id })} className="hover:text-brand">{c.name}</Link></td>
                  <td className="text-end"><Money value={c.income} /></td>
                  <td className="text-end"><Money value={c.expense} /></td>
                  <td className="text-end"><Money value={c.net} signed /></td>
                  <td className="text-end"><Money value={c.deposits} /></td>
                  <td className="text-end">{c.endBalance === null ? "—" : <Money value={c.endBalance} />}</td>
                  <td className={`text-end ${c.lowest !== null && c.lowest < cap.emergencyTarget ? "text-warn" : ""}`}>{c.lowest === null ? "—" : <Money value={c.lowest} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {compare.length > 1 ? <p className="mt-2 text-xs text-muted">ההפרש בנטו מול הבסיס: {compare.slice(1).map((c) => `${c.name} ${ils(c.net - compare[0].net)}`).join(" · ")}</p> : <p className="mt-2 text-xs text-muted">צרו תרחיש למטה כדי להשוות.</p>}
      </Fold>

      <Fold title="תרחישים (״מה אם״)" className="mt-4">
        <p className="mb-3 text-xs text-muted">תרחיש משנה את החודש הטיפוסי באחוזים ומוסיף פריטים מתוכננים משלו, מעל תכנון הבסיס.</p>
        <div className="flex flex-wrap gap-2">
          {scen.map((s) => (
            <div key={s.id} className="flex items-center gap-2 rounded-lg border border-line px-3 py-1.5 text-sm">
              <Link href={href({ scenario: s.id })} className="font-medium hover:text-brand">{s.name}</Link>
              <span className="text-xs text-muted">הכנסות {s.income_pct > 0 ? "+" : ""}{s.income_pct}% · הוצאות {s.expense_pct > 0 ? "+" : ""}{s.expense_pct}%</span>
              <form action={deleteScenario}><input type="hidden" name="id" value={s.id} /><button className="btn-danger">מחק</button></form>
            </div>
          ))}
        </div>
        <form action={addScenario} className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
          <div className="col-span-2"><label className="label">שם התרחיש</label><input name="name" className="input" placeholder="איילת עוברת למשרה מלאה" required /></div>
          <div><label className="label">שינוי בהכנסות %</label><input name="income_pct" type="number" step="any" defaultValue={0} className="input" /></div>
          <div><label className="label">שינוי בהוצאות %</label><input name="expense_pct" type="number" step="any" defaultValue={0} className="input" /></div>
          <div className="flex items-end"><Submit>צור תרחיש</Submit></div>
        </form>
      </Fold>
    </>
  );
}
