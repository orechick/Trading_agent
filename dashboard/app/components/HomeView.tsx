"use client";

import { useEffect, useState } from "react";
import { ago, api, arr, dateTime, pct, plainName, usd } from "@/lib/engine";
import { Badge, Fresh, muted, signColor, Skeleton, RiskBadge, SpyBadge } from "./ui";
import { Sym } from "./SymbolSheet";
import Watching from "./PortfoliosView";
import BuyList from "./BuyList";
import { RealAccountCard } from "./RealAccount";
import { ControlsSheet, modeText, NeedsYou, PlanSheet, useChange } from "./Autopilot";
import { useSafety } from "./Safety";

const signed = (x: number) => { const r = Math.round(x) || 0; return `${r > 0 ? "+" : ""}${usd(r)}`; };
const MOVE: Record<string, [string, "green" | "accent" | "neutral"]> = { keep: ["Kept", "neutral"], update: ["Updated", "accent"], switch: ["Switched", "accent"], start: ["Started", "accent"] };
/** The four conditions of a switch, in words. All of them must hold. */
const CHECK: Record<string, (c: any) => string> = {
  sure: (c) => `${pct(c.value, 0)} sure it is better, ${pct(c.need, 0)} needed`,
  lead: (c) => `${Math.abs(c.value * 100).toFixed(1)} points a year ${c.value < 0 ? "behind" : "ahead"}, ${(c.need * 100).toFixed(0)} ahead needed`,
  worth: (c) => `likely to earn ${usd(Math.max(0, c.value))}, moving costs ${usd(c.need)}`,
  days: (c) => `${c.value} ${c.value === 1 ? "day" : "days"} since the last change, ${c.need} needed`,
};

/** What the last nightly run decided: one sentence, and the reasons for who wants them. */
function LastNight({ item, running, onOpen }: { item: any; running: boolean; onOpen: (id: number) => void }) {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), { ask } = useSafety(), d = item.detail, x = d.decision, rev = d.review, cost = (x?.costUsd ?? 0) + (x?.taxUsd ?? 0), [word, tone] = MOVE[x?.action] ?? ["New", "accent" as const];
  const watch = async () => { if (!(await ask({ title: "Watch last night’s pick?", body: "It is added to Watching on paper. Autopilot stays as it is.", action: "Watch", safe: true }))) return; setBusy(true); try { onOpen((await api(`portfolios/${d.candidateId}/track`, { method: "POST" })).id); } catch { setBusy(false); } };
  return <div className="text-xs space-y-3 pt-4 mt-4" style={{ borderTop: "1px solid var(--border)" }} data-testid="today">
    <div className="flex items-start gap-2"><Badge tone={tone}>{running ? "Working" : word}</Badge><p className="min-w-0 flex-1" style={{ color: "var(--text-secondary)" }} data-testid="decision">{x ? `${plainName(x.reason)}.` : plainName(d.strategy)} <span style={muted}>{dateTime(item.ts)}</span></p><button className="underline shrink-0" style={{ color: "var(--accent-light)" }} data-testid="why" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Less" : "Why"}</button></div>
    {open && <div className="space-y-3" data-testid="reasons">
      {x?.action === "keep" && x.candidate && <p>Last night’s best strategy was <b>{plainName(x.candidate)}</b>. Autopilot switches only when all four hold:</p>}
      {arr(x?.checks).length > 0 && <ul className="grid sm:grid-cols-2 gap-x-6 gap-y-1.5" data-testid="checks" aria-label="What a switch needs">{arr(x.checks).map((c: any) => <li key={c.key} className="flex items-baseline gap-2"><span aria-label={c.ok ? "met" : "not met"} style={{ color: c.ok ? "var(--green)" : "var(--red)" }}>{c.ok ? "✓" : "✕"}</span><span style={{ color: "var(--text-secondary)" }}>{CHECK[c.key]?.(c)}</span></li>)}</ul>}
      {x?.turnover != null && x.action !== "start" && <p data-testid="turnover"><b>{pct(x.turnover, 0)}</b> of the money {x.action === "keep" ? "would have moved" : "moved"}, for about <b>{usd(cost)}</b>{x.taxUsd >= 1 ? ` (${usd(x.taxUsd)} of it tax)` : ""}{x.action === "keep" ? ". Nothing was traded." : ", on paper."}</p>}
      {x?.action !== "keep" && (arr(d.added).length > 0 || arr(d.removed).length > 0) && <div className="space-y-1.5">{arr(d.added).length > 0 && <p className="flex gap-x-3 gap-y-1 flex-wrap"><span style={{ color: "var(--green)" }}>In</span>{arr<string>(d.added).map((s) => <Sym key={s} s={s} />)}</p>}{arr(d.removed).length > 0 && <p className="flex gap-x-3 gap-y-1 flex-wrap"><span style={{ color: "var(--red)" }}>Out</span>{arr<string>(d.removed).map((s) => <Sym key={s} s={s} />)}</p>}</div>}
      {rev?.status === "waiting" && <p style={muted} data-testid="review-waiting">Claude’s news review is on its way. If it is not here by {dateTime(rev.until)}, Gemini writes it.</p>}
      {rev?.summary && <div className="rounded-2xl p-3.5" style={{ background: "var(--fill)" }} data-testid="today-review"><p className="flex items-center gap-x-3 gap-y-1 flex-wrap mb-1"><b>{rev.by} read the news</b>{arr(rev.changes).map((c: any) => <span key={c.symbol}><Sym s={c.symbol} /> <span style={{ color: signColor(c.to - c.from) }}>{pct(c.to - c.from, 1, true)}</span></span>)}{arr(rev.changes).length === 0 && <span style={muted}>no change</span>}</p><p style={{ color: "var(--text-secondary)" }}>{rev.summary}</p></div>}
      {d.candidateId && x?.action === "keep" && <button className="btn-outline text-xs" data-testid="use-candidate" disabled={busy} onClick={watch}>Watch last night’s pick</button>}</div>}
  </div>;
}

export default function HomeView({ onOpen, onBuild, refresh, onAlerts, onChanged, go }: { onOpen: (id: number) => void; onBuild: () => void; refresh: number; onAlerts: () => void; onChanged: () => void; go: (h: string) => void }) {
  const [paper, setPaper] = useState<any>(null), [feed, setFeed] = useState<any>(null), [a, setA] = useState<any>(null), [needs, setNeeds] = useState<any[] | null>(null), [alerts, setAlerts] = useState<any>(null), [ready, setReady] = useState(false), [sheet, setSheet] = useState<"buy" | "controls" | "plan" | null>(null), { undo } = useChange();
  useEffect(() => { Promise.allSettled([api("paper").then(setPaper), api("portfolios/feed").then(setFeed), api("autopilot").then(setA), api("inbox").then((d) => setNeeds(arr(d.needs))), api("holdings/alerts").then(setAlerts)]).then(() => setReady(true)); }, [refresh]);
  const m = paper?.money, item = arr(feed?.items)[0], fresh = arr(alerts?.items).filter((x: any) => !x.seen && x.kind !== "decision").slice(0, 3), run = feed?.lastRun, f = a?.following;
  return <div className="space-y-5 fade-in">
    <h1 className="sr-only">Home</h1>
    <NeedsYou needs={needs} a={a} onChanged={onChanged} onPlan={() => setSheet("plan")} go={go} />
    {!ready && !m ? <Skeleton rows={1} height={230} /> : m && f ? <div className="card !p-6" data-testid="autopilot">
      <div className="flex items-start gap-3 flex-wrap"><div><p className="text-xs flex items-center gap-2 flex-wrap"><b>Autopilot</b><button data-testid="mode-chip" onClick={() => setSheet("controls")}><Badge tone={a.pausedUntil ? "yellow" : "accent"}>{modeText(a)}</Badge></button><span style={muted}>paper money</span></p><p className="stat-value !text-4xl mt-2">{usd(m.value)}</p>
        <p className="text-sm mt-1.5 flex items-center gap-2 flex-wrap"><span className="mono font-medium" style={{ color: signColor(m.gain) }}>{signed(m.gain)} ({pct(m.ret, 2, true)})</span><SpyBadge testid="hero-spy" ret={m.ret} spy={m.spy} unit="" /><RiskBadge testid="hero-same" ret={m.ret} same={m.benchmark} unit="" /></p></div>
        <div className="sm:ml-auto flex gap-2 flex-wrap"><button className="btn-primary text-xs" data-testid="what-to-buy" onClick={() => setSheet("buy")}>What to buy</button><button className="btn-outline text-xs" data-testid="open-controls" onClick={() => setSheet("controls")}>Controls</button><button className="btn-outline text-xs" data-testid="open-followed" onClick={() => onOpen(f.id)}>Holdings</button></div></div>
      <p className="text-[12px] mt-4" style={muted}>{f.own ? "Your own mix" : plainName(f.strategy)} · started with {usd(m.invested)} · market {signed(m.market)} · trading costs {signed(-m.costs)}</p><Fresh at={paper.updatedAt} day={m.priceDate} />
      {a.undo && <p className="text-xs mt-3 flex items-center gap-x-3 gap-y-1 flex-wrap" data-testid="last-change"><span style={{ color: "var(--text-secondary)" }}>Last change: {plainName(a.undo.what)}, {ago(a.undo.at)}</span><button className="font-semibold" style={{ color: "var(--accent-light)" }} data-testid="home-undo" onClick={() => undo().catch(() => onChanged())}>Undo</button></p>}
      {item && <LastNight item={item} running={!!feed?.running} onOpen={onOpen} />}</div>
      : ready && <div className="card text-center !py-10"><p className="text-sm font-medium">Autopilot starts after the next US close</p><p className="text-xs mt-1 mb-4" style={muted}>It finds a portfolio that fits your plan. Until then you can try one yourself.</p><button className="btn-primary text-xs" onClick={onBuild}>Open Build</button></div>}
    {fresh.length > 0 && <button type="button" onClick={onAlerts} data-testid="home-alerts" className="card cursor-pointer !p-4 w-full text-left text-xs flex items-center gap-3"><span className="w-2 h-2 rounded-full shrink-0" style={{ background: "var(--accent-light)" }} /><span className="min-w-0 flex-1 truncate">{plainName(fresh.map((x: any) => x.title).join(" · "))}</span><span style={{ color: "var(--accent-light)" }}>See alerts</span></button>}
    <RealAccountCard refresh={refresh} go={go} />
    <Watching onOpen={onOpen} onBuild={onBuild} refresh={refresh} onChanged={onChanged} />
    {run && <p className="text-[12px]" style={muted}>{feed.running ? "The nightly run is in progress." : `Last nightly run: ${dateTime(run.finished_at ?? run.started_at)}${run.status === "done" ? "" : ` (${run.status}${run.error ? `: ${run.error}` : ""})`}.`} It runs after every US trading day.</p>}
    {sheet === "buy" && f && <BuyList id={f.id} name={f.name ?? plainName(f.strategy)} onClose={() => setSheet(null)} />}
    {sheet === "controls" && a && <ControlsSheet a={a} onClose={() => setSheet(null)} onChanged={onChanged} />}
    {sheet === "plan" && a && <PlanSheet first plan={a.plan} years={a.learnYears} following={!!f} onClose={() => setSheet(null)} onSaved={() => { setSheet(null); onChanged(); }} />}
  </div>;
}
