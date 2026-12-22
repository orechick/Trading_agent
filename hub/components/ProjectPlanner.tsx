"use client";

import { useActionState, useMemo, useState } from "react";
import { saveProjectPlan } from "@/lib/actions";
import { addMonths, ils, isMonth, monthLabel, monthsDiff } from "@/lib/format";
import { TEMPLATES, fundingOptions, recommended } from "@/lib/plan";

interface Props {
  months: string[];
  balances: number[];
  floor: number;
  rsu: number;
  project?: { id: number; name: string; budget: number; month: string };
}

/** Name, budget and month in; ways to pay out, each checked against the projected balance. One click saves the plan. */
export function ProjectPlanner({ months, balances, floor, rsu, project }: Props) {
  const [template, setTemplate] = useState(TEMPLATES[0].key);
  const [name, setName] = useState(project?.name ?? "");
  const [budget, setBudget] = useState(project?.budget ?? 0);
  const [month, setMonth] = useState(project?.month ?? addMonths(months[0], 4));
  const [payments, setPayments] = useState(12);
  const [loanMonths, setLoanMonths] = useState(36);
  const [loanRate, setLoanRate] = useState(7);
  const [message, save, saving] = useActionState(saveProjectPlan, null);

  const known = isMonth(month) && month >= months[0] && month <= months[months.length - 1];
  const ready = budget > 0 && known && payments >= 2 && loanMonths >= 6 && loanRate >= 0;
  const options = useMemo(
    () => (ready ? fundingOptions({ template, budget, month, payments, loanMonths, loanRate }, months, balances, floor, rsu) : []),
    [ready, template, budget, month, payments, loanMonths, loanRate, months, balances, floor, rsu],
  );
  const best = options.length ? recommended(options) : null;
  const until = known ? monthsDiff(months[0], month) : 0;

  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label="סוג הפרויקט">
        {TEMPLATES.map((t) => (
          <button key={t.key} type="button" aria-pressed={t.key === template} onClick={() => { setTemplate(t.key); if (!project && (!name || TEMPLATES.some((x) => x.label === name))) setName(t.label); }} className={`rounded-lg px-3 py-1.5 text-sm ${t.key === template ? "bg-brand text-white" : "bg-paper text-muted hover:text-ink"}`}>{t.label}</button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {project ? null : <label className="col-span-2"><span className="label">שם</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder="שיפוץ מטבח" className="input" /></label>}
        <label><span className="label">תקציב</span><input type="number" min={0} step={1000} value={budget || ""} onChange={(e) => setBudget(Math.max(0, Number(e.target.value) || 0))} className="input" /></label>
        <label><span className="label">מתי</span><input type="month" value={month} min={months[0]} max={months[months.length - 1]} onChange={(e) => setMonth(e.target.value)} className="input" /></label>
        <label><span className="label">תשלומים</span><input type="number" min={2} max={60} value={payments} onChange={(e) => setPayments(Math.min(60, Math.round(Number(e.target.value)) || 0))} className="input" /></label>
        <label><span className="label">הלוואה (חודשים)</span><input type="number" min={6} max={120} value={loanMonths} onChange={(e) => setLoanMonths(Math.min(120, Math.round(Number(e.target.value)) || 0))} className="input" /></label>
        <label><span className="label">ריבית שנתית %</span><input type="number" min={0} max={30} step={0.1} value={loanRate} onChange={(e) => setLoanRate(Math.min(30, Number(e.target.value) || 0))} className="input" /></label>
      </div>
      {ready ? (
        <>
          <p className="mt-3 text-sm text-muted">{until > 0 ? `כדי לצבור את הסכום עד ${monthLabel(month)}: ${ils(budget / until)} בחודש.` : "הפרויקט מתחיל החודש."} כרית הביטחון: {ils(floor)}.</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {options.map((o) => {
              const dates = o.drafts.map((d) => d.month).sort();
              return (
                <form key={o.key} action={save} className={`flex flex-col rounded-xl border p-3 text-sm ${o.key === best ? "border-brand" : "border-line"}`}>
                  <div className="flex items-start justify-between gap-2"><b>{o.title}</b>{o.key === best ? <span className="chip bg-brand-soft text-brand-dark">מומלץ</span> : null}</div>
                  <p className="mt-1 text-xs text-muted">{o.how}</p>
                  <ul className="mt-2 space-y-0.5 text-xs">
                    {o.drafts.map((d, i) => <li key={i} className="flex justify-between gap-2"><span>{monthLabel(d.month, true)} · {d.title}</span><span className={`tabular-nums ${d.kind === "income" ? "text-pos" : ""}`}>{ils(d.amount)}{d.repeat > 1 ? ` ×${d.repeat}` : ""}</span></li>)}
                  </ul>
                  <div className="mt-2 flex-1 text-xs">
                    <div className={o.fits ? "text-pos" : o.lowest < 0 ? "text-neg" : "text-warn"}>יתרה נמוכה ביותר: {ils(o.lowest)} ({monthLabel(o.lowestMonth, true)})</div>
                    {o.extraCost > 1 ? <div className="text-muted">עלות מימון: {ils(o.extraCost)}</div> : null}
                  </div>
                  {project ? <input type="hidden" name="project_id" value={project.id} /> : null}
                  <input type="hidden" name="name" value={name} /><input type="hidden" name="budget" value={budget} />
                  <input type="hidden" name="start_month" value={dates[0]} />
                  <input type="hidden" name="end_month" value={o.drafts.reduce((a, d) => (addMonths(d.month, d.repeat - 1) > a ? addMonths(d.month, d.repeat - 1) : a), dates[0])} />
                  <input type="hidden" name="items" value={JSON.stringify(o.drafts.map((d) => ({ ...d, title: `${name || "פרויקט"}: ${d.title}` })))} />
                  <button className={`mt-3 ${o.key === best ? "btn" : "btn-ghost !py-2"}`} disabled={saving || !name.trim()}>{saving ? "שומר…" : "בחר בתכנית הזו"}</button>
                </form>
              );
            })}
          </div>
        </>
      ) : <p className="mt-3 text-sm text-muted">{budget > 0 && !known ? `בחרו חודש בין ${monthLabel(months[0])} ל${monthLabel(months[months.length - 1])}.` : "הזינו תקציב וחודש, ויוצגו דרכי המימון האפשריות."}</p>}
      {message ? <p className="mt-2 text-sm text-pos" role="status">{message}</p> : null}
    </div>
  );
}
