import { deleteGoal, saveGoal } from "@/lib/actions";
import { addMonths, currentMonth, ils, monthLabel } from "@/lib/format";
import type { Decision, GoalPlan } from "@/lib/goals";
import type { InvestmentAccount } from "@/lib/queries";
import { ActionForm } from "./ActionForm";
import { Submit } from "./Submit";
import { Bar, Chip } from "./ui";

const onTime = (g: GoalPlan) => g.funded >= g.monthly - 0.5;

function status(g: GoalPlan) {
  if (g.remaining === 0) return <Chip tone="pos">הושג</Chip>;
  if (onTime(g)) return <Chip tone="pos">בקצב</Chip>;
  return <Chip tone={g.funded > 0 ? "warn" : "neg"}>{g.funded > 0 ? "באיחור" : "אין מקור"}</Chip>;
}

function Fields({ g, accounts }: { g?: GoalPlan; accounts: InvestmentAccount[] }) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
      {g ? <input type="hidden" name="id" value={g.id} /> : null}
      <label className="col-span-2"><span className="label">מה היעד</span><input name="name" className="input" placeholder="רכב חדש" defaultValue={g?.name} required /></label>
      <label><span className="label">סכום ב-₪</span><input name="target" type="number" min="1" step="any" className="input" defaultValue={g?.target} required /></label>
      <label><span className="label">עד חודש</span><input name="due_month" type="month" min={addMonths(currentMonth(), 1)} className="input" defaultValue={g?.due_month ?? addMonths(currentMonth(), 24)} required /></label>
      <label><span className="label">כבר נחסך</span><input name="saved" type="number" min="0" step="any" className="input" placeholder="0" defaultValue={g && !g.account_id ? g.saved || "" : ""} /></label>
      <label><span className="label">או לפי חשבון</span>
        <select name="account_id" className="input" defaultValue={g?.account_id ?? ""}><option value="">—</option>{accounts.filter((a) => a.kind !== "real_estate").map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
      </label>
    </div>
  );
}

/** What the goals mean for this month's money, in one or two sentences. */
export function GoalDecision({ plan }: { plan: Decision }) {
  const { goals, cap, shortfall, toInvest, goalsMonthly } = plan;
  if (!goals.length) return null;
  if (shortfall < 1) {
    return <p className="text-sm">היעדים צריכים {ils(goalsMonthly)} בחודש, ויש להם מקור. {toInvest > 0 ? <>אחריהם נשארים <b>{ils(toInvest)}</b> בחודש להשקעה.</> : "אחריהם לא נשאר סכום נוסף להשקעה."}</p>;
  }
  const cut = cap.baseline.expense > 0 ? (shortfall / cap.baseline.expense) * 100 : 0;
  const late = goals.filter((g) => !onTime(g) && g.reached);
  return (
    <div className="text-sm">
      <p>כדי להגיע ליעדים בזמן חסרים <b className="text-warn">{ils(shortfall)}</b> בחודש. עד שזה נסגר, עדיף לא להגדיל השקעות.</p>
      <ul className="mt-1 list-disc ps-5 text-muted">
        <li>לצמצם הוצאות ב-{ils(shortfall)} בחודש ({cut.toFixed(0)}% מחודש טיפוסי)</li>
        {cap.cushionMonthly > 0 ? <li>להשלים את כרית הביטחון לאט יותר: היא מקבלת קדימות ודורשת כרגע {ils(cap.cushionMonthly)} בחודש</li> : null}
        {late.map((g) => <li key={g.id}>לדחות את ״{g.name}״ ל{monthLabel(g.reached!)}, בקצב של {ils(g.funded)} בחודש</li>)}
      </ul>
    </div>
  );
}

export function GoalList({ plan, accounts, editable = false }: { plan: Decision; accounts: InvestmentAccount[]; editable?: boolean }) {
  return (
    <>
      {plan.goals.length ? (
        <ul className="mb-4 space-y-4">
          {plan.goals.map((g) => (
            <li key={g.id}>
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span><b>{g.name}</b> <span className="text-muted">· עד {monthLabel(g.due_month)}{g.account_name ? ` · ${g.account_name}` : ""}</span></span>
                <span className="flex items-center gap-2">{g.remaining > 0 ? <span className="text-xs text-muted">נדרש {ils(g.monthly)} בחודש</span> : null}{status(g)}</span>
              </div>
              <div className="mt-1.5"><Bar value={g.saved} max={g.target} /></div>
              <div className="mt-1 flex justify-between text-xs text-muted"><span>{ils(g.saved)} מתוך {ils(g.target)}</span>{g.remaining > 0 ? <span>{g.reached ? `בקצב הזה: ${monthLabel(g.reached)}` : "אין כרגע סכום פנוי עבורו"}</span> : null}</div>
              {editable ? (
                <details className="mt-1 text-sm"><summary className="cursor-pointer text-xs text-brand">עריכה</summary>
                  <div className="mt-2 flex flex-wrap items-end gap-2">
                    <ActionForm action={saveGoal} className="min-w-0 flex-1"><Fields g={g} accounts={accounts} /><div className="mt-2"><Submit className="btn-ghost">שמור</Submit></div></ActionForm>
                    <form action={deleteGoal}><input type="hidden" name="id" value={g.id} /><button className="btn-danger">מחק יעד</button></form>
                  </div>
                </details>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <GoalDecision plan={plan} />
      {editable ? (
        <details open={!plan.goals.length} className={plan.goals.length ? "mt-4 border-t border-line pt-3" : ""}>
          <summary className="cursor-pointer text-sm font-medium text-brand">יעד חדש</summary>
          <ActionForm action={saveGoal} className="mt-2"><Fields accounts={accounts} /><div className="mt-2"><Submit>הוסף יעד</Submit></div></ActionForm>
        </details>
      ) : null}
    </>
  );
}
