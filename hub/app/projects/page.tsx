import { q } from "@/lib/db";
import { currentMonth, dateLabel, monthLabel } from "@/lib/format";
import { Bar, Chip, Empty, Money, PageHeader } from "@/components/ui";
import { Submit } from "@/components/Submit";
import { AutoSelect } from "@/components/AutoSubmit";
import { ProjectPlanner } from "@/components/ProjectPlanner";
import { capacity, netWorth, projection } from "@/lib/queries";
import { addPlanItem, deletePlanItem, deleteProject, setProjectStatus } from "@/lib/actions";

interface Project {
  id: number;
  name: string;
  budget: string;
  start_month: string | null;
  end_month: string | null;
  status: string;
  notes: string | null;
  planned: string;
  actual: string;
  docs: string;
}

export default async function ProjectsPage() {
  const now = currentMonth();
  const [projects, items, txs] = await Promise.all([
    q<Project>(
      `SELECT p.*,
          (SELECT coalesce(sum(CASE WHEN kind = 'expense' THEN amount ELSE -amount END * repeat_months), 0) FROM plan_items WHERE project_id = p.id AND NOT done) AS planned,
          (SELECT coalesce(sum(CASE WHEN t.is_income THEN -t.amount ELSE t.amount END), 0) FROM tx_meta m JOIN transactions t USING (transaction_id) WHERE m.project_id = p.id) AS actual,
          (SELECT count(*) FROM documents d WHERE d.project_id = p.id) AS docs
       FROM projects p ORDER BY (p.status = 'done'), p.start_month NULLS LAST, p.id`,
    ),
    q<{ id: number; project_id: number; title: string; kind: string; amount: string; month: string; repeat_months: number; done: boolean }>(
      "SELECT id, project_id, title, kind, amount, month, repeat_months, done FROM plan_items WHERE project_id IS NOT NULL ORDER BY month, id",
    ),
    q<{ project_id: number; transaction_id: string; tx_date: Date; business_name: string; amount: string; is_income: boolean }>(
      `SELECT m.project_id, t.transaction_id, t.tx_date, t.business_name, t.amount, t.is_income
       FROM tx_meta m JOIN transactions t USING (transaction_id) WHERE m.project_id IS NOT NULL ORDER BY t.tx_date DESC`,
    ),
  ]);
  // Three years ahead, so a project planned for the year after next can be checked too.
  const [ahead, cap, nw] = await Promise.all([projection(now, 37, null), capacity(), netWorth()]);
  const planner = {
    months: ahead.map((m) => m.month),
    balances: ahead.map((m) => m.balance ?? 0),
    floor: cap.emergencyTarget,
    // Roughly what is left of the shares after tax.
    rsu: nw.accounts.filter((a) => a.kind === "rsu").reduce((s, a) => s + a.value_ils, 0) * 0.6,
  };
  const STATUS: Record<string, string> = { planned: "בתכנון", active: "בביצוע", done: "הסתיים" };

  return (
    <>
      <PageHeader title="פרויקטים והוצאות גדולות" subtitle="תקציב מול תכנון וביצוע בפועל" />
      <div className="card mb-4">
        <div className="card-title">פרויקט חדש</div>
        <ProjectPlanner {...planner} />
      </div>

      {projects.length ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {projects.map((p) => {
            const budget = Number(p.budget);
            const actual = Number(p.actual);
            const planned = Number(p.planned);
            const committed = actual + planned;
            const over = budget > 0 && committed > budget;
            return (
              <div key={p.id} className="card">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-base font-semibold">{p.name}</div>
                    <div className="text-xs text-muted">
                      {p.start_month ? monthLabel(p.start_month, true) : ""}{p.end_month ? ` – ${monthLabel(p.end_month, true)}` : ""}
                      {p.start_month && p.end_month && p.end_month < p.start_month ? <span className="text-warn"> · הסיום לפני ההתחלה</span> : null}
                      {Number(p.docs) ? ` · ${p.docs} מסמכים` : ""}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <form action={setProjectStatus}>
                      <input type="hidden" name="id" value={p.id} />
                      <AutoSelect name="status" defaultValue={p.status} className="rounded border border-line bg-white px-1 py-0.5 text-xs">
                        {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                      </AutoSelect>
                    </form>
                    <form action={deleteProject}><input type="hidden" name="id" value={p.id} /><button className="btn-danger">מחק</button></form>
                  </div>
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2 text-sm">
                  <div><div className="text-xs text-muted">תקציב</div><Money value={budget} className="font-semibold" /></div>
                  <div><div className="text-xs text-muted">בוצע בפועל</div><Money value={actual} className="font-semibold" /></div>
                  <div><div className="text-xs text-muted">עוד מתוכנן</div><Money value={planned} className="font-semibold" /></div>
                </div>
                {budget > 0 ? (
                  <div className="mt-2">
                    <Bar value={committed} max={Math.max(budget, committed)} tone={over ? "neg" : "brand"} />
                    <div className="mt-1 text-xs">{over ? <Chip tone="neg">חריגה של <Money value={committed - budget} /></Chip> : <span className="text-muted">נותרו <Money value={budget - committed} /> מהתקציב</span>}</div>
                  </div>
                ) : null}
                <div className="overflow-x-auto">
                <table className="tbl mt-3">
                  <tbody>
                    {items.filter((i) => i.project_id === p.id).map((i) => (
                      <tr key={`i${i.id}`} className={i.done ? "text-muted line-through" : ""}>
                        <td className="whitespace-nowrap text-xs">{monthLabel(i.month, true)}{i.repeat_months > 1 ? ` ×${i.repeat_months}` : ""}</td>
                        <td>{i.title} <Chip>מתוכנן</Chip></td>
                        <td className="text-end"><Money value={(i.kind === "income" ? 1 : -1) * Number(i.amount) * i.repeat_months} signed /></td>
                        <td className="text-end"><form action={deletePlanItem}><input type="hidden" name="id" value={i.id} /><button className="btn-danger">מחק</button></form></td>
                      </tr>
                    ))}
                    {txs.filter((t) => t.project_id === p.id).map((t) => (
                      <tr key={t.transaction_id}>
                        <td className="num text-xs">{dateLabel(t.tx_date)}</td>
                        <td>{t.business_name} <Chip tone="pos">בפועל</Chip></td>
                        <td className="text-end"><Money value={(t.is_income ? 1 : -1) * Number(t.amount)} signed /></td>
                        <td />
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
                {p.status !== "done" && !items.some((i) => i.project_id === p.id) ? (
                  <details className="mt-3 rounded-lg bg-paper p-3">
                    <summary className="cursor-pointer text-sm font-medium text-brand">בחירת דרך מימון</summary>
                    <div className="mt-3"><ProjectPlanner {...planner} project={{ id: p.id, name: p.name, budget, month: p.start_month && p.start_month > now ? p.start_month : planner.months[4] }} /></div>
                  </details>
                ) : null}
                <form action={addPlanItem} className="mt-3 flex flex-wrap items-end gap-2">
                  <input type="hidden" name="project_id" value={p.id} />
                  <input type="hidden" name="kind" value="expense" />
                  <div className="min-w-32 flex-1"><label className="label">הוצאה מתוכננת</label><input name="title" className="input" placeholder="מקדמה לקבלן" required /></div>
                  <div className="w-28"><label className="label">סכום</label><input name="amount" type="number" min="1" step="any" className="input" required /></div>
                  <div><label className="label">חודש</label><input name="month" type="month" defaultValue={p.start_month && p.start_month > now ? p.start_month : now} className="input" required /></div>
                  <Submit className="btn-ghost !py-2">הוסף</Submit>
                </form>
              </div>
            );
          })}
        </div>
      ) : <Empty>עדיין אין פרויקטים. צרו פרויקט כדי לתכנן הוצאה גדולה ולעקוב אחרי הביצוע.</Empty>}
    </>
  );
}
