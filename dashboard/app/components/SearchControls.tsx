"use client";

import type React from "react";
import { useState } from "react";
import { arr, HORIZONS, pct } from "@/lib/engine";
import { inputStyle, muted, signColor, Table, Td, Th, rowBorder } from "./ui";

export type Mix = { us: number; il: number; world: number };
export interface Search { riskLevel: number; learnUntilYear: number; mix: Mix | null; maxStock: number }
export const START: Search = { riskLevel: 5, learnUntilYear: 2020, mix: { us: 65, il: 20, world: 15 }, maxStock: 8 };
export const fromProfile = (p: any): Search => ({
  riskLevel: p.riskLevel, learnUntilYear: p.learnUntilYear ?? START.learnUntilYear, maxStock: Math.round((p.maxStock ?? 0.08) * 100),
  mix: p.mix ? { us: Math.round(p.mix.us * 100), il: Math.round(p.mix.il * 100), world: 100 - Math.round(p.mix.us * 100) - Math.round(p.mix.il * 100) } : null,
});

/** The plan on a form: what the owner decides. Build tries one out, Autopilot follows one. */
export interface Plan { s: Search; horizon: number; usd: string; ils: string }
export const planFrom = (x: any): Plan => ({ s: fromProfile(x), horizon: x.horizonDays ?? 365, usd: x.capital ? String(x.capital.usd) : "", ils: x.capital ? String(x.capital.ils) : "" });
const money = (v: string) => (v.trim() === "" ? undefined : Number(v.replace(/,/g, "")));
export const planBody = (p: Plan) => ({ riskLevel: p.s.riskLevel, learnUntilYear: p.s.learnUntilYear, mix: p.s.mix, maxStock: p.s.maxStock / 100, horizonDays: p.horizon, capital: { usd: money(p.usd), ils: money(p.ils) } });
/** Two plans that ask for the same thing have the same key. */
export const planKey = (p: Plan) => JSON.stringify([p.s.riskLevel, p.s.learnUntilYear, p.s.maxStock, p.s.mix && [p.s.mix.us, p.s.mix.il, p.s.mix.world], p.horizon, Number(p.usd) || 0, Number(p.ils) || 0]);
export const isPlan = (x: any): x is Plan => !!x && typeof x === "object" && typeof x.s?.riskLevel === "number" && typeof x.horizon === "number";
/** The largest fall a risk level is built to stay within. */
export const fallOf = (risk: number) => 6 + 4 * risk;
/** What the index core at each risk level lost at worst from 2007 to 2020, the crash of 2008 included. */
const CRASH = [18, 21, 25, 30, 35, 39, 43, 47, 51, 54];
export const crashOf = (risk: number) => CRASH[Math.max(1, Math.min(10, Math.round(risk))) - 1];

/** Move one region and let the other two share the rest in their present proportion, always 100 in total. */
export function moveMix(m: Mix, k: keyof Mix, v: number): Mix {
  const [a, b] = (["us", "il", "world"] as const).filter((x) => x !== k), rest = 100 - v, have = m[a] + m[b], x = have > 0 ? Math.round((m[a] / have) * rest) : Math.round(rest / 2);
  return { ...m, [k]: v, [a]: x, [b]: rest - x };
}

export function Slide({ label, value, min, max, shown, onChange, hint }: { label: string; value: number; min: number; max: number; shown: string; onChange: (v: number) => void; hint?: string }) {
  return <label className="block text-xs font-semibold"><span className="flex justify-between gap-2"><span>{label}</span><span className="mono" style={{ color: "var(--accent-light)" }}>{shown}</span></span>
    <input type="range" aria-label={label} min={min} max={max} value={value} onChange={(e) => onChange(+e.target.value)} className="slider w-full mt-2" style={{ "--v": `${((value - min) / Math.max(1, max - min)) * 100}%` } as React.CSSProperties} />{hint && <span className="block font-normal text-[11px]" style={muted}>{hint}</span>}</label>;
}
const REGION = [["us", "United States"], ["il", "Israel"], ["world", "Rest of world"]] as const;
type Where = "auto" | "split" | keyof Mix;
const WHERE: [Where, string, string][] = [
  ["split", "My split", "Your own split between the three."], ["auto", "Automatic", "The strategy decides."],
  ["us", "Only US", "US stocks and funds."], ["il", "Only Israel", "Tel Aviv stocks and the EIS fund."], ["world", "Only world", "Country and region funds. The app has no single stocks there."],
];
export const whereOf = (m: Mix | null): Where => (!m ? "auto" : (["us", "il", "world"] as const).find((k) => m[k] >= 100) ?? "split");
const alone = (k: keyof Mix): Mix => ({ us: 0, il: 0, world: 0, [k]: 100 });
const TIME: Record<string, string> = { "1m": "1 month", "3m": "3 months", "6m": "6 months", "1y": "1 year", "3y": "3 years", "5y": "5 years" };
export const select = { ...inputStyle, background: "var(--bg-subtle)" };

/** Money, time, risk and where. Everything with a sensible default is folded under Advanced. */
export function PlanFields({ value: p, onChange, years, children }: { value: Plan; onChange: (p: Plan) => void; years: { min: number; max: number }; children?: React.ReactNode }) {
  // a slider pushed to 100 stays a split while it is being moved
  const [split, setSplit] = useState(false), s = p.s, where = split && s.mix ? "split" : whereOf(s.mix);
  const put = (x: Partial<Plan>) => onChange({ ...p, ...x }), set = (x: Partial<Search>) => put({ s: { ...s, ...x } }), y = Math.max(years.min, Math.min(years.max, s.learnUntilYear));
  const choose = (w: Where) => { setSplit(w === "split"); set({ mix: w === "auto" ? null : w === "split" ? (whereOf(s.mix) === "split" ? s.mix : START.mix) : alone(w) }); };
  const cash = (k: "usd" | "ils", label: string) => <label className="text-xs font-semibold">{label}<input inputMode="decimal" data-testid={`money-${k}`} value={p[k]} onChange={(e) => put({ [k]: e.target.value })} className="w-full mt-1 mono" style={inputStyle} /></label>;
  return <div className="space-y-5" data-testid="search-controls">
    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">{cash("usd", "Money in dollars")}{cash("ils", "Money in shekels")}
      <label className="text-xs font-semibold col-span-2 sm:col-span-1">For how long<select data-testid="horizon" value={p.horizon} onChange={(e) => put({ horizon: +e.target.value })} className="w-full mt-1" style={select}>{HORIZONS.map((h) => <option key={h.days} value={h.days}>{TIME[h.label] ?? h.label}</option>)}{!HORIZONS.some((h) => h.days === p.horizon) && <option value={p.horizon}>{p.horizon} days</option>}</select></label></div>
    <Slide label="Largest fall you can accept" value={s.riskLevel} min={1} max={10} shown={`about ${fallOf(s.riskLevel)}%`} onChange={(v) => set({ riskLevel: v })} hint={`Risk ${s.riskLevel} of 10: up to ${20 + 8 * s.riskLevel}% outside bonds. In a crash like 2008 index funds at this level fell ${crashOf(s.riskLevel)}%.`} />
    <div className="space-y-3">
      <div className="flex items-center gap-x-3 gap-y-2 flex-wrap text-xs"><b>Shares in</b><div className="flex gap-1.5 flex-wrap" role="group" aria-label="Where shares are invested">{WHERE.map(([w, name]) => <button key={w} type="button" className="choice" data-testid={`where-${w}`} aria-pressed={where === w} onClick={() => choose(w)}>{name}</button>)}</div></div>
      <p className="text-[12px]" style={muted} data-testid="where-hint">{WHERE.find(([w]) => w === where)![2]} Bonds and commodities are outside this split.</p>
      {where === "split" && s.mix && <div className="grid sm:grid-cols-3 gap-x-6 gap-y-4">{REGION.map(([k, n]) => <Slide key={k} label={n} value={s.mix![k]} min={0} max={100} shown={`${s.mix![k]}%`} onChange={(v) => { setSplit(true); set({ mix: moveMix(s.mix!, k, v) }); }} />)}</div>}
    </div>
    <details className="text-xs" data-testid="advanced"><summary className="cursor-pointer font-semibold">Advanced</summary><div className="grid sm:grid-cols-2 gap-x-6 gap-y-4 mt-3">
      <Slide label="Learn until" value={y} min={years.min} max={years.max} shown={`end of ${y}`} onChange={(v) => set({ learnUntilYear: v })} hint={`The strategy is chosen on prices up to then, and tested from ${y + 1} to today.`} />
      <Slide label="Most in one stock" value={s.maxStock} min={2} max={8} shown={`${s.maxStock}%`} onChange={(v) => set({ maxStock: v })} />{children}</div></details>
  </div>;
}

/** Average result per holding period, over every start day the choice never saw. */
export function ForwardTable({ rows }: { rows: any[] }) {
  return <div data-testid="forward"><Table><thead><tr style={rowBorder}><Th>Held for</Th><Th right>Average</Th><Th right>SPY/BND</Th><Th right>Gained</Th><Th right>Worst</Th></tr></thead><tbody>
    {arr(rows).map((r: any) => <tr key={r.label} style={rowBorder}><Td color="var(--text)">{r.label}{r.starts > 0 && r.independent < 3 && <span title="Fewer than three separate periods fit in the test" style={{ color: "var(--yellow)" }}> *</span>}</Td>
      {r.starts > 0 ? <><Td right mono color={signColor(r.avg)}>{pct(r.avg, 1, true)}</Td><Td right mono>{pct(r.benchmark, 1, true)}</Td><Td right mono>{pct(r.positive, 0)}</Td><Td right mono color={signColor(r.worst)}>{pct(r.worst, 1, true)}</Td></>
        : <td colSpan={4} className="px-3 py-2.5 text-right text-[12px]" style={muted}>choose an earlier year</td>}</tr>)}</tbody></Table>
    <p className="text-[12px] mt-2" style={muted}>Averaged over every possible start day. SPY/BND holds the same share of stocks. <span style={{ color: "var(--yellow)" }}>*</span> Too few separate periods to rely on.</p></div>;
}
