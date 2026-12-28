"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { ago, api, arr, dateTime, errMsg, pct, plainDay, plainName, usd } from "@/lib/engine";
import { Badge, ErrorBox, inputStyle, muted, Seg, signColor, Skeleton, Spinner } from "./ui";
import { Modal, Sym } from "./SymbolSheet";
import { planBody, PlanFields, planFrom, planKey, select, type Plan } from "./SearchControls";
import { splitText } from "./BuildRuns";
import { useSafety } from "./Safety";

// ---------- every change is shown before it is made ----------
export interface Change { plan?: unknown; rule?: unknown; endRule?: number; targetId?: number }
interface Ask { b: Change; title: string; action: string; done: (id: number | null) => void }
const Ctx = createContext<{ propose: (b: Change, title: string, action?: string) => Promise<number | null>; undo: () => Promise<void> }>({ propose: async () => null, undo: async () => {} });
export const useChange = () => useContext(Ctx);
const cost = (x: any) => (x?.costUsd ?? 0) + (x?.taxUsd ?? 0);
/** What moves, largest first. */
export const Moves = ({ rows, more = 0 }: { rows: any[]; more?: number }) => <div className="space-y-1" data-testid="moves">{rows.map((x: any) => <div key={x.symbol} className="flex items-center gap-2 text-xs"><Sym s={x.symbol} className="w-28 shrink-0" /><span className="mono" style={muted}>{pct(x.from)} → {pct(x.to)}</span><span className="mono ml-auto" style={{ color: signColor(x.to - x.from) }}>{pct(x.to - x.from, 1, true)}</span></div>)}{more > 0 && <p className="text-[12px]" style={muted}>and {more} smaller {more === 1 ? "change" : "changes"}</p>}</div>;

function Preview({ ask, onClose, onDone }: { ask: Ask; onClose: () => void; onDone: (id: number, what: string) => void }) {
  const [d, setD] = useState<any>(null), [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false);
  useEffect(() => { api("autopilot/preview", { body: ask.b }).then(setD).catch((e) => setErr(errMsg(e))); }, [ask]);
  const go = async () => { setBusy(true); setErr(null); try { const r = await api("autopilot/apply", { body: ask.b }); onDone(r.id, r.what); } catch (e) { setErr(errMsg(e)); setBusy(false); } };
  return <Modal title={ask.title} onClose={onClose}><div className="space-y-4 text-xs" data-testid="preview"><ErrorBox error={err} />
    {!d && !err ? <Skeleton rows={2} height={60} /> : d && <>
      {arr(d.changes).length > 0 && <div className="space-y-1">{d.changes.map((c: any) => <p key={c.label} className="flex justify-between gap-3"><span style={muted}>{c.label}</span><span className="mono">{c.from} → <b>{c.to}</b></span></p>)}</div>}
      <p data-testid="preview-cost">{d.turnover < 0.002 ? "Nothing has to be traded." : <><b>{pct(d.turnover, 0)}</b> of the paper money moves now, for about <b>{usd(cost(d))}</b>{d.taxUsd >= 1 ? `, ${usd(d.taxUsd)} of it tax` : ""}.</>}</p>
      {arr(d.moves).length > 0 && <Moves rows={d.moves} more={d.more} />}
      {arr<string>(d.notes).map((n) => <p key={n} style={{ color: "var(--yellow)" }}>{n}</p>)}
      <p style={muted}>Paper money only. You can undo it on Home.</p></>}
    <div className="flex justify-end gap-2"><button className="btn-outline text-xs" onClick={onClose}>Cancel</button><button className="btn-primary text-xs" data-testid="apply" disabled={!d || busy} style={!d || busy ? { opacity: 0.5 } : undefined} onClick={go}>{busy ? <Spinner /> : ask.action}</button></div>
  </div></Modal>;
}
export function ChangeProvider({ children, onChanged }: { children: ReactNode; onChanged: () => void }) {
  const [q, setQ] = useState<Ask | null>(null), { toast } = useSafety();
  const propose = useCallback((b: Change, title: string, action = "Change it") => new Promise<number | null>((done) => setQ({ b, title, action, done })), []);
  const undo = useCallback(async () => { const r = await api("autopilot/undo", { method: "POST" }); onChanged(); toast({ text: r.id ? (r.free ? "Undone. Everything is as it was." : "Undone. The shares were traded back at the latest prices.") : "There is nothing to undo." }); }, [onChanged, toast]);
  const close = () => { q?.done(null); setQ(null); };
  return <Ctx.Provider value={{ propose, undo }}>{children}{q && <Preview ask={q} onClose={close} onDone={(id, what) => { q.done(id); setQ(null); onChanged(); toast({ text: `Done: ${what}.`, undo }); }} />}</Ctx.Provider>;
}

// ---------- plan ----------
export function PlanSheet({ plan, years, following, first, onClose, onSaved }: { plan: any; years: any; following: boolean; first?: boolean; onClose: () => void; onSaved: () => void }) {
  const [p, setP] = useState<Plan>(() => planFrom(plan)), [err, setErr] = useState<string | null>(null), { propose } = useChange(), same = planKey(p) === planKey(planFrom(plan));
  const save = async () => { setErr(null); try {
    if (!following || (first && same)) { await api("profile", { method: "PUT", body: planBody(p) }); onSaved(); }   // nothing is held yet, or the plan is confirmed as it is
    else if (await propose({ plan: planBody(p) }, "Change my plan")) onSaved();
  } catch (e) { setErr(errMsg(e)); } };
  return <Modal wide title={first ? "Start here" : "My plan"} onClose={onClose}><div className="space-y-4" data-testid="plan-sheet">
    <p className="text-xs" style={muted}>{first ? "Three answers are enough: how much, for how long, and how big a fall you can accept. The rest has sensible defaults." : "Autopilot follows this every night. You see what it would move before anything happens."}</p>
    <PlanFields value={p} onChange={setP} years={years ?? { min: 2018, max: 2025 }} /><ErrorBox error={err} />
    <button className="btn-primary text-xs w-full" data-testid="save-plan" disabled={same && !first} style={same && !first ? { opacity: 0.5 } : undefined} onClick={save}>{first && same ? "Use this plan" : following ? "See what changes" : "Save plan"}</button></div></Modal>;
}

// ---------- rules ----------
const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const KINDS = { never: "Never hold it", most: "At most", least: "At least" } as const;
export function RuleSheet({ subject, sectors, onClose, onSaved }: { subject?: string; sectors: string[]; onClose: () => void; onSaved: () => void }) {
  const [what, setWhat] = useState(subject ?? ""), [hits, setHits] = useState<any[]>([]), [kind, setKind] = useState<keyof typeof KINDS>("never"), [value, setValue] = useState("5"), [until, setUntil] = useState("90"), [reason, setReason] = useState(""), { propose } = useChange();
  const chosen = what.startsWith("sector:") || !!subject || hits.some((h) => h.symbol === what), text = what.replace("sector:", "");
  useEffect(() => { if (!what.trim() || what.startsWith("sector:") || what === subject) return; const t = setTimeout(() => api(`market/browse?limit=5&q=${encodeURIComponent(what.trim())}`).then((d) => setHits(arr(d?.stocks))).catch(() => {}), 150); return () => clearTimeout(t); }, [what, subject]);
  const found = chosen || !what.trim() ? [] : [...sectors.filter((s) => s.toLowerCase().startsWith(what.trim().toLowerCase())).map((s) => ({ symbol: `sector:${s}`, name: "every stock and fund in it" })), ...hits].slice(0, 6), sector = what.startsWith("sector:");
  const save = async () => { if (await propose({ rule: { subject: what, kind, value: kind === "never" ? null : Number(value), reason: reason.trim() || null, until: until === "" ? null : day(+until) } }, "Add a rule", "Add rule")) onSaved(); };
  return <Modal title="Add a rule" onClose={onClose}><div className="space-y-4 text-xs" data-testid="rule-sheet">
    <div className="relative"><label className="font-semibold">Stock, fund or sector<input autoFocus={!subject} data-testid="rule-subject" value={text} onChange={(e) => setWhat(e.target.value)} placeholder="NVDA, gold, Energy" className="w-full mt-1" style={inputStyle} /></label>{chosen && <p className="text-[12px] mt-1" style={{ color: "var(--green)" }} data-testid="rule-found">✓ {sector ? `Every ${text} stock and fund` : hits.find((h) => h.symbol === what)?.name ?? what}</p>}
      {found.length > 0 && <div className="absolute z-10 left-0 right-0 mt-1 rounded-xl overflow-hidden" style={{ background: "var(--bg-subtle)", border: "1px solid var(--border-hover)" }}>{found.map((h) => <button key={h.symbol} type="button" data-testid={`rule-pick-${h.symbol}`} className="w-full text-left px-3 py-2 hover-fill" onClick={() => { setWhat(h.symbol); if (h.symbol.startsWith("sector:") && kind === "least") setKind("most"); }}><b>{h.symbol.replace("sector:", "")}</b> <span style={muted}>{h.name}</span></button>)}</div>}</div>
    <div className="flex items-center gap-3 flex-wrap"><Seg label="Kind of rule" value={kind} onChange={setKind} testid={(k) => `rule-${k}`} options={(sector ? ["never", "most"] as const : ["never", "most", "least"] as const).map((k) => [k, KINDS[k]] as const)} />{kind !== "never" && <label className="flex items-center gap-2"><input aria-label="Percent" inputMode="decimal" data-testid="rule-value" value={value} onChange={(e) => setValue(e.target.value)} className="mono text-right" style={{ ...inputStyle, width: 70 }} />% of the portfolio</label>}</div>
    <label className="block font-semibold">Why <span className="font-normal" style={muted}>(optional, for you to remember)</span><input data-testid="rule-reason" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} className="w-full mt-1" style={inputStyle} /></label>
    <label className="block font-semibold">Ends<select data-testid="rule-until" value={until} onChange={(e) => setUntil(e.target.value)} className="w-full mt-1" style={select}><option value="30">In 30 days</option><option value="90">In 90 days</option><option value="365">In a year</option><option value="">Only when I end it</option></select></label>
    <p style={muted}>It changes what is held from now on. It never changes a backtest, because a rule written today knows how the past turned out.</p>
    <button className="btn-primary text-xs w-full" data-testid="rule-preview" disabled={!chosen} style={!chosen ? { opacity: 0.5 } : undefined} onClick={save}>See what changes</button></div></Modal>;
}

// ---------- controls ----------
const nice = (d: string) => plainDay(d.slice(0, 10));
/** How Autopilot decides now, in two words. */
export const modeText = (a: any) => (a?.pausedUntil ? `Paused until ${nice(a.pausedUntil)}` : a?.mode === "ask" ? "Asks me first" : "Automatic");
export function ControlsSheet({ a, onClose, onChanged }: { a: any; onClose: () => void; onChanged: () => void }) {
  const [sheet, setSheet] = useState<"plan" | "rule" | null>(null), [err, setErr] = useState<string | null>(null), [until, setUntil] = useState(day(7)), { propose, undo } = useChange(), p = planFrom(a.plan);
  const put = async (body: object) => { setErr(null); try { await api("autopilot", { method: "PUT", body }); onChanged(); } catch (e) { setErr(errMsg(e)); } };
  const extend = async (id: number) => { try { await api(`autopilot/rules/${id}`, { method: "PUT", body: { until: day(90) } }); onChanged(); } catch (e) { setErr(errMsg(e)); } };
  const box = "py-4 space-y-3 text-xs", line = { borderBottom: "1px solid var(--border)" };
  if (sheet === "plan") return <PlanSheet plan={a.plan} years={a.learnYears} following={!!a.following} onClose={() => setSheet(null)} onSaved={() => { setSheet(null); onChanged(); }} />;
  if (sheet === "rule") return <RuleSheet sectors={arr(a.sectors)} onClose={() => setSheet(null)} onSaved={() => { setSheet(null); onChanged(); }} />;
  return <Modal wide title="Autopilot controls" onClose={onClose}><div data-testid="controls"><ErrorBox error={err} />
    <section className={box} style={line}><div className="flex items-center gap-3 flex-wrap"><h3 className="text-sm font-semibold">Who decides</h3><span className="ml-auto"><Seg label="Who decides" value={a.mode} onChange={(mode) => put({ mode })} testid={(m) => `mode-${m}`} options={[["auto", "Automatic"], ["ask", "Ask me first"]] as const} /></span></div>
      <p style={muted}>{a.mode === "ask" ? "Autopilot proposes a change on Home and waits for your yes. Without an answer nothing changes." : "Autopilot changes the paper portfolio by itself, and you can undo it. Real orders are always yours to place."}</p></section>
    <section className={box} style={line}><div className="flex items-center gap-2 flex-wrap"><h3 className="text-sm font-semibold">Pause</h3>{a.pausedUntil ? <span className="ml-auto flex items-center gap-3"><span>Until {nice(a.pausedUntil)}</span><button className="btn-primary text-xs" data-testid="resume" onClick={() => put({ pausedUntil: null })}>Resume</button></span> : <span className="ml-auto flex items-center gap-2"><input type="date" aria-label="Pause until" min={day(0)} value={until} onChange={(e) => setUntil(e.target.value)} style={{ ...inputStyle, padding: "6px 10px" }} /><button className="btn-outline text-xs" data-testid="pause" disabled={!until} onClick={() => put({ pausedUntil: until })}>Pause</button></span>}</div>
      <p style={muted}>While paused, nothing is bought or sold. Prices, news and alerts go on.</p></section>
    <section className={box} style={line} data-testid="my-plan"><div className="flex items-center gap-3"><h3 className="text-sm font-semibold">My plan</h3><button className="btn-outline text-xs ml-auto" data-testid="edit-plan" onClick={() => setSheet("plan")}>Change</button></div>
      <p style={{ color: "var(--text-secondary)" }}>{usd(Number(p.usd) || 0)} and ₪{(Number(p.ils) || 0).toLocaleString("en-US")} · a fall of about {6 + 4 * p.s.riskLevel}% · {splitText(a.plan.mix)} · at most {p.s.maxStock}% a stock · learned to {p.s.learnUntilYear}</p></section>
    <section className={box} style={line} data-testid="my-rules"><div className="flex items-center gap-3"><h3 className="text-sm font-semibold">My rules</h3><button className="btn-outline text-xs ml-auto" data-testid="add-rule" disabled={!a.following} onClick={() => setSheet("rule")}>Add a rule</button></div>
      {arr(a.rules).length === 0 ? <p style={muted}>None. Add one when you know something the data does not: never hold a stock, or hold at most or at least so much of it.</p> : <div className="space-y-2">{a.rules.map((r: any) => <div key={r.id} className="flex items-start gap-3" data-testid={`rule-row-${r.id}`}><div className="min-w-0 flex-1"><p className="font-medium">{r.text}</p><p className="text-[12px]" style={muted}>{[r.reason, r.until ? `ends ${nice(r.until)}` : "until you end it"].filter(Boolean).join(" · ")}</p></div>{r.until && <button className="underline" style={muted} onClick={() => extend(r.id)}>90 more days</button>}<button className="btn-outline text-xs" data-testid={`end-rule-${r.id}`} onClick={() => propose({ endRule: r.id }, "End this rule", "End rule")}>End</button></div>)}</div>}</section>
    <section className={box}><div className="flex items-center gap-3 flex-wrap"><h3 className="text-sm font-semibold">Last change</h3>{a.undo && <button className="btn-outline text-xs ml-auto" data-testid="undo-change" onClick={() => undo().catch((e) => setErr(errMsg(e)))}>Undo</button>}</div>
      <p style={muted}>{a.undo ? <>{plainName(a.undo.what)}, {ago(a.undo.at)}. {a.undo.free ? "Undoing it is free until the next closing prices." : "Undoing it trades back at the latest prices."}</> : "Nothing to undo."}</p>
      {arr(a.history).length > 0 && <details><summary className="cursor-pointer font-semibold">What you changed before</summary><div className="space-y-1 mt-2">{a.history.map((h: any) => <p key={h.id}><span style={muted}>{dateTime(h.ts)}</span> {plainName(h.detail?.what)}</p>)}</div></details>}</section>
  </div></Modal>;
}

// ---------- what needs the owner ----------
/** Only what the system cannot settle alone, with what happens if nobody answers. */
export function NeedsYou({ needs, a, onChanged, onPlan, go }: { needs: any[] | null; a: any; onChanged: () => void; onPlan: () => void; go: (h: string) => void }) {
  const [busy, setBusy] = useState<string | null>(null), [err, setErr] = useState<string | null>(null), { toast } = useSafety(), { undo } = useChange();
  if (!needs) return null;
  const run = async (id: string, f: () => Promise<unknown>) => { setBusy(id); setErr(null); try { await f(); onChanged(); } catch (e) { setErr(errMsg(e)); } setBusy(null); };
  const hide = (n: any) => run(n.id, () => api("inbox/hide", { body: { id: n.id } })), say = (n: any, accept: boolean) => run(n.id, async () => { await api("autopilot/answer", { body: { accept } }); toast(accept ? { text: "Changed.", undo } : { text: "Kept as it is. It will not ask about this again for four weeks." }); });
  const btn = (label: string, f: () => void, main = false, testid?: string) => <button className={`${main ? "btn-primary" : "btn-outline"} text-xs`} data-testid={testid} disabled={!!busy} onClick={f}>{label}</button>;
  if (!needs.length) return <p className="text-xs flex items-center gap-2 px-1" style={muted} data-testid="needs-none"><span style={{ color: "var(--green)" }}>✓</span>Nothing needs you today.</p>;
  return <section className="card !p-0 overflow-hidden" data-testid="needs" style={{ borderColor: "var(--accent)" }}><h2 className="text-sm font-semibold px-5 pt-4">Needs you <Badge tone="accent">{needs.length}</Badge></h2>{err && <div className="px-5 pt-3"><ErrorBox error={err} /></div>}
    {needs.map((n, i) => <div key={n.id} className="px-5 py-4 text-xs space-y-2" data-testid={`need-${n.kind}`} style={i ? { borderTop: "1px solid var(--border)" } : undefined}><p className="font-medium text-[13px]">{plainName(n.title)}</p><p style={{ color: "var(--text-secondary)" }}>{plainName(n.detail)}</p>
      {arr(n.moves).length > 0 && <details><summary className="cursor-pointer font-semibold">What would move</summary><div className="mt-2"><Moves rows={n.moves} /></div></details>}
      <div className="flex items-center gap-2 flex-wrap">{busy === n.id ? <Spinner /> : n.kind === "approve" ? <>{btn("Yes, change it", () => say(n, true), true, "approve-yes")}{btn("No, keep it", () => say(n, false), false, "approve-no")}</> : n.kind === "plan" ? btn("Start here", onPlan, true, "start-here") : n.kind === "rule" ? <>{btn("Keep it 90 more days", () => run(n.id, () => api(`autopilot/rules/${n.ref}`, { method: "PUT", body: { until: day(90) } })), true)}{btn("Let it end", () => hide(n))}</> : n.kind === "wealth" ? <>{btn("Open Wealth", () => go(n.id.startsWith("ibi-gap") ? "wealth/ibi" : n.id.startsWith("loss-") ? "wealth/tax" : "wealth"), true)}{btn("Not now", () => hide(n), false, "need-hide")}</> : btn("OK", () => hide(n))}
        <span style={muted}>If you do nothing, {n.ifNot}</span></div></div>)}</section>;
}
