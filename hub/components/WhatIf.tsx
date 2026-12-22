"use client";

import { useActionState, useMemo, useState } from "react";
import { saveWhatIf } from "@/lib/actions";
import { addMonths, ils, monthLabel } from "@/lib/format";
import { withDrafts, type Draft } from "@/lib/plan";
import { TwoLines } from "./Charts";

interface Month { month: string; income: number; expense: number; balance: number }
interface State { inc: number; exp: number; invest: number; pause: number; once: number; onceMonth: string }

const ZERO = { inc: 0, exp: 0, invest: 0, pause: 0, once: 0 };

/** Every change is calculated here in the browser, so the answer appears while the slider moves. */
export function WhatIf({ months, floor, clientIncome }: { months: Month[]; floor: number; clientIncome: number }) {
  const labels = months.map((m) => m.month);
  const next = labels[1];
  const [s, setS] = useState<State>({ ...ZERO, onceMonth: labels[Math.min(3, labels.length - 1)] });
  const [message, save, saving] = useActionState(saveWhatIf, null);
  const set = (patch: Partial<State>) => setS((old) => ({ ...old, ...patch }));

  const drafts = useMemo(() => {
    const d: Draft[] = [];
    if (s.invest > 0) d.push({ title: "הפקדה נוספת להשקעות", kind: "expense", amount: s.invest, month: next, repeat: 12 });
    if (s.pause > 0 && clientIncome > 0) d.push({ title: "חודשים בלי הכנסות מהעסק", kind: "expense", amount: clientIncome, month: next, repeat: s.pause });
    if (s.once > 0) d.push({ title: "הוצאה חד-פעמית", kind: "expense", amount: s.once, month: s.onceMonth, repeat: 1 });
    return d;
  }, [s, next, clientIncome]);

  const line = useMemo(() => {
    let shift = 0;
    const base = months.map((m, i) => {
      if (i > 0) shift += (m.income * s.inc) / 100 - (m.expense * s.exp) / 100;
      return m.balance + shift;
    });
    return withDrafts(labels, base, drafts);
  }, [months, s.inc, s.exp, drafts]); // eslint-disable-line react-hooks/exhaustive-deps

  const last = months.length - 1;
  const low = line.reduce((a, b, i) => (b < line[a] ? i : a), 0);
  const change = line[last] - months[last].balance;
  const changed = s.inc !== 0 || s.exp !== 0 || drafts.length > 0;
  const below = line.findIndex((b) => b < floor);
  const presets: [string, Partial<State>][] = [
    ["קיצוץ 10% בהוצאות", { exp: -10 }],
    ["ההוצאות עולות ב-10%", { exp: 10 }],
    ["עוד ₪2,000 להשקעות בחודש", { invest: 2000 }],
    ...(clientIncome > 0 ? ([["3 חודשים בלי הכנסות מהעסק", { pause: 3 }]] as [string, Partial<State>][]) : []),
    ["הוצאה פתאומית של ₪30,000", { once: 30000, onceMonth: labels[2] }],
  ];
  const slider = (label: string, value: number, show: string, min: number, max: number, step: number, on: (v: number) => void) => (
    <label className="block text-sm">
      <span className="flex justify-between"><span>{label}</span><b className="tabular-nums" dir="ltr">{show}</b></span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => on(Number(e.target.value))} className="mt-1 w-full accent-[#0f766e]" />
    </label>
  );
  const signed = (v: number) => `${v > 0 ? "+" : ""}${v}%`;

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div>
        <div className="mb-4 flex flex-wrap gap-1.5">
          {presets.map(([label, patch]) => <button key={label} type="button" className="btn-ghost" onClick={() => set({ ...ZERO, ...patch })}>{label}</button>)}
        </div>
        <div className="space-y-4">
          {slider("הכנסות", s.inc, signed(s.inc), -50, 50, 1, (inc) => set({ inc }))}
          {slider("הוצאות", s.exp, signed(s.exp), -40, 40, 1, (exp) => set({ exp }))}
          {slider("הפקדה חודשית נוספת להשקעות", s.invest, ils(s.invest), 0, 10000, 250, (invest) => set({ invest }))}
          {clientIncome > 0 ? slider("חודשים בלי הכנסות מהעסק", s.pause, String(s.pause), 0, 12, 1, (pause) => set({ pause })) : null}
          <div className="grid grid-cols-2 gap-2">
            <label><span className="label">הוצאה חד-פעמית</span><input type="number" min={0} step={1000} value={s.once || ""} placeholder="0" onChange={(e) => set({ once: Math.max(0, Number(e.target.value) || 0) })} className="input" /></label>
            <label><span className="label">בחודש</span><select value={s.onceMonth} onChange={(e) => set({ onceMonth: e.target.value })} className="input">{labels.slice(1).map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}</select></label>
          </div>
        </div>
      </div>
      <div>
        <div className="grid grid-cols-2 gap-3 text-sm" aria-live="polite">
          <div><div className="text-xs text-muted">יתרה ב{monthLabel(labels[last])}</div><div className="text-xl font-bold tabular-nums">{ils(line[last])}</div><div className={`text-xs ${change < 0 ? "text-neg" : change > 0 ? "text-pos" : "text-muted"}`}>{changed ? `${ils(change)} מול התכנית` : "לפי התכנית הנוכחית"}</div></div>
          <div><div className="text-xs text-muted">היתרה הנמוכה ביותר</div><div className={`text-xl font-bold tabular-nums ${line[low] < 0 ? "text-neg" : line[low] < floor ? "text-warn" : ""}`}>{ils(line[low])}</div><div className="text-xs text-muted">{monthLabel(labels[low])}</div></div>
        </div>
        <p className={`mt-3 text-sm ${below < 0 ? "text-pos" : "text-warn"}`}>{below < 0 ? `היתרה נשארת מעל כרית הביטחון (${ils(floor)}) בכל השנה.` : `ב${monthLabel(labels[below])} היתרה מתחת לכרית הביטחון (${ils(floor)}).`}</p>
        <div className="mt-2"><TwoLines data={labels.map((m, i) => ({ label: monthLabel(m, true), base: Math.round(months[i].balance), changed: Math.round(line[i]) }))} floor={Math.round(floor)} /></div>
        <form action={save} className="mt-3 flex flex-wrap items-end gap-2">
          <input type="hidden" name="income_pct" value={s.inc} /><input type="hidden" name="expense_pct" value={s.exp} /><input type="hidden" name="items" value={JSON.stringify(drafts)} />
          <div className="min-w-40 flex-1"><label className="label" htmlFor="whatif-name">שמירה להשוואה בשם</label><input id="whatif-name" name="name" className="input" placeholder="איילת בחופשה" required /></div>
          <button className="btn" disabled={saving || !changed}>{saving ? "שומר…" : "שמור תרחיש"}</button>
          <button type="button" className="btn-ghost !py-2" onClick={() => set(ZERO)}>איפוס</button>
        </form>
        {message ? <p className="mt-2 text-sm text-pos" role="status">{message}</p> : null}
      </div>
    </div>
  );
}
