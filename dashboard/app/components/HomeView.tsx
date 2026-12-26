"use client";

import { useEffect, useState } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api, arr, dateStr, dateTime, pct, plainName, usd } from "@/lib/engine";
import { Badge, Fresh, muted, PALETTE, Section, signColor, Skeleton, SpyBadge, tooltipStyle } from "./ui";
import { Sym } from "./SymbolSheet";
import Book from "./PortfoliosView";
import BuyList from "./BuyList";

const signed = (x: number) => { const r = Math.round(x) || 0; return `${r > 0 ? "+" : ""}${usd(r)}`; };
const MOVE: Record<string, [string, "green" | "accent" | "neutral"]> = { keep: ["Kept", "neutral"], update: ["Updated", "accent"], switch: ["Switched", "accent"], start: ["Started", "accent"] };

/** Every line leaves the SPY line on the day it was saved, so its distance from SPY is what it really won or lost. */
function Race({ onOpen }: { onOpen: (id: number) => void }) {
  const [d, setD] = useState<any>(null), [off, setOff] = useState<string[]>([]);
  useEffect(() => { api("race").then(setD).catch(() => setD({ dates: [], series: [] })); }, []);
  if (!d) return <Skeleton rows={1} height={260} />;
  const series = arr(d.series).map((s: any, i: number) => ({ ...s, key: `s${i}`, color: i ? PALETTE[(i - 1) % 5] : "var(--context)" })), dates = arr<string>(d.dates);
  if (dates.length < 2) return null;
  const rows = dates.map((date, t) => Object.fromEntries([["date", date], ...series.map((s) => [s.key, s.points[t] == null ? null : s.points[t] / 100 - 1])])), shown = series.filter((s) => !off.includes(s.key));
  return <Section title="Against SPY" subtitle="Each line starts on the SPY line the day it was saved"><div data-testid="race">
    <div style={{ width: "100%", height: 240 }}><ResponsiveContainer><LineChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
      <CartesianGrid stroke="var(--border)" vertical={false} /><XAxis dataKey="date" tick={{ fontSize: 11, fill: "var(--text-muted)" }} tickLine={false} axisLine={false} minTickGap={40} tickFormatter={(x) => new Date(`${x}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })} />
      <YAxis tick={{ fontSize: 11, fill: "var(--text-muted)" }} tickLine={false} axisLine={false} width={48} domain={["auto", "auto"]} tickFormatter={(v) => pct(v, 1)} />
      <Tooltip contentStyle={tooltipStyle} cursor={{ stroke: "var(--border-hover)" }} formatter={(v, k) => [typeof v === "number" ? pct(v, 2, true) : "—", series.find((s) => s.key === k)?.name ?? k]} />
      {shown.map((s) => <Line key={s.key} dataKey={s.key} type="linear" stroke={s.color} strokeWidth={s.followed ? 2.5 : 2} strokeDasharray={s.name === "SPY" ? "5 4" : undefined} dot={dates.length < 8 ? { r: 3, strokeWidth: 0, fill: s.color } : false} activeDot={{ r: 5 }} isAnimationActive={false} />)}</LineChart></ResponsiveContainer></div>
    <div className="mt-3 grid sm:grid-cols-2 gap-x-6">{series.map((s) => <div key={s.key} className="flex items-center gap-2 text-xs py-1.5"><button type="button" aria-pressed={!off.includes(s.key)} aria-label={`Show ${s.name}`} onClick={() => setOff((o) => (o.includes(s.key) ? o.filter((k) => k !== s.key) : [...o, s.key]))} className="w-3.5 h-3.5 rounded shrink-0" style={{ background: off.includes(s.key) ? "transparent" : s.color, border: `2px solid ${s.color}` }} />{s.id ? <button className="truncate hover:underline text-left" onClick={() => onOpen(s.id)}>{s.name}</button> : <span className="truncate">{s.name}</span>}{s.followed && <Badge tone="accent">Followed</Badge>}<span className="ml-auto mono">{pct(s.ret, 1, true)}</span>{s.name !== "SPY" && <span className="mono w-20 text-right" style={{ color: signColor(s.gap) }}>{s.gap > 0 ? "+" : ""}{(s.gap * 100).toFixed(1)} pts</span>}</div>)}</div>
  </div></Section>;
}

/** The four conditions of a switch, in words. All of them must hold. */
const CHECK: Record<string, (c: any) => string> = {
  sure: (c) => `${pct(c.value, 0)} sure it is better, ${pct(c.need, 0)} needed`,
  lead: (c) => `${Math.abs(c.value * 100).toFixed(1)} points a year ${c.value < 0 ? "behind" : "ahead"}, ${(c.need * 100).toFixed(0)} ahead needed`,
  worth: (c) => `likely to earn ${usd(Math.max(0, c.value))}, moving costs ${usd(c.need)}`,
  days: (c) => `${c.value} ${c.value === 1 ? "day" : "days"} since the last change, ${c.need} needed`,
};
function Tonight({ item, running, onOpen }: { item: any; running: boolean; onOpen: (id: number) => void }) {
  const [busy, setBusy] = useState(false), d = item.detail, x = d.decision, rev = d.review, cost = (x?.costUsd ?? 0) + (x?.taxUsd ?? 0), [word, tone] = MOVE[x?.action] ?? ["New", "accent" as const];
  const use = async () => { setBusy(true); try { onOpen((await api(`portfolios/${d.candidateId}/track`, { method: "POST" })).id); } catch { setBusy(false); } };
  return <Section title="Last night" right={<span className="text-[12px]" style={muted}>{running ? "Working now" : dateTime(item.ts)}</span>}><div className="space-y-3 text-xs" data-testid="today">
    <p className="flex items-center gap-2 flex-wrap"><Badge tone={tone}>{word}</Badge><button className="font-semibold hover:underline text-left" onClick={() => onOpen(rev?.targetId ?? d.targetId)}>{plainName(x?.strategy ?? d.strategy) || d.name}</button></p>
    {x && <p style={{ color: "var(--text-secondary)" }} data-testid="decision">{x.reason}.{x.action === "keep" && x.candidate && <> Tonight’s pick was {plainName(x.candidate)}.</>}</p>}
    {x?.turnover != null && x.action !== "start" && <p data-testid="turnover"><b>{pct(x.turnover, 0)}</b> of the money {x.action === "keep" ? "would have moved" : "moved"}, for about <b>{usd(cost)}</b>{x.taxUsd >= 1 ? ` (${usd(x.taxUsd)} of it tax)` : ""}{x.action === "keep" ? ". Nothing was traded." : ", on paper."}</p>}
    {arr(x?.checks).length > 0 && <ul className="grid sm:grid-cols-2 gap-x-6 gap-y-1.5" data-testid="checks" aria-label="What a switch needs">{arr(x.checks).map((c: any) => <li key={c.key} className="flex items-baseline gap-2"><span aria-label={c.ok ? "met" : "not met"} style={{ color: c.ok ? "var(--green)" : "var(--red)" }}>{c.ok ? "✓" : "✕"}</span><span style={{ color: "var(--text-secondary)" }}>{CHECK[c.key]?.(c)}</span></li>)}</ul>}
    {x?.action !== "keep" && (arr(d.added).length > 0 || arr(d.removed).length > 0) && <div className="space-y-1.5">{arr(d.added).length > 0 && <p className="flex gap-x-3 gap-y-1 flex-wrap"><span style={{ color: "var(--green)" }}>In</span>{arr<string>(d.added).map((s) => <Sym key={s} s={s} />)}</p>}{arr(d.removed).length > 0 && <p className="flex gap-x-3 gap-y-1 flex-wrap"><span style={{ color: "var(--red)" }}>Out</span>{arr<string>(d.removed).map((s) => <Sym key={s} s={s} />)}</p>}</div>}
    {rev?.status === "waiting" && <p style={muted} data-testid="review-waiting">Claude’s review is on its way. If it is not here by {dateTime(rev.until)}, Gemini writes it.</p>}
    {rev?.summary && <div className="rounded-2xl p-3.5" style={{ background: "var(--fill)" }} data-testid="today-review"><p className="flex items-center gap-x-3 gap-y-1 flex-wrap mb-1"><b>{rev.by}</b>{arr(rev.changes).map((c: any) => <span key={c.symbol}><Sym s={c.symbol} /> <span style={{ color: signColor(c.to - c.from) }}>{pct(c.to - c.from, 1, true)}</span></span>)}{arr(rev.changes).length === 0 && <span style={muted}>no change</span>}</p><p style={{ color: "var(--text-secondary)" }}>{rev.summary}</p></div>}
    {d.candidateId && x?.action === "keep" && <button className="btn-outline text-xs" data-testid="use-candidate" disabled={busy} onClick={use}>Track {x.candidate ? "the new pick" : "it"} anyway</button>}
  </div></Section>;
}

export default function HomeView({ onOpen, onNew, onBuild, refresh, onAlerts }: { onOpen: (id: number) => void; onNew: () => void; onBuild: () => void; refresh: number; onAlerts: () => void }) {
  const [paper, setPaper] = useState<any>(null), [feed, setFeed] = useState<any>(null), [follow, setFollow] = useState<any>(null), [alerts, setAlerts] = useState<any>(null), [ready, setReady] = useState(false), [buy, setBuy] = useState(false);
  useEffect(() => { Promise.allSettled([api("paper").then(setPaper), api("portfolios/feed").then(setFeed), api("following").then((d) => setFollow(d.following)), api("holdings/alerts").then(setAlerts)]).then(() => setReady(true)); }, [refresh]);
  const m = paper?.money, item = arr(feed?.items)[0], fresh = arr(alerts?.items).filter((a: any) => !a.seen).slice(0, 3), run = feed?.lastRun;
  return <div className="space-y-4 fade-in">
    <h1 className="sr-only">Home</h1>
    {!ready && !m ? <Skeleton rows={1} height={190} /> : m ? <div className="card !p-6" data-testid="autopilot">
      <div className="flex items-start gap-3 flex-wrap"><div><p className="text-xs" style={muted}>Followed portfolio, paper money</p><p className="stat-value !text-4xl mt-1">{usd(m.value)}</p>
        <p className="text-sm mt-1.5 flex items-center gap-2 flex-wrap"><span className="mono font-medium" style={{ color: signColor(m.gain) }}>{signed(m.gain)} ({pct(m.ret, 2, true)})</span><SpyBadge testid="hero-spy" ret={m.ret} spy={m.spy} unit="" /></p></div>
        <div className="sm:ml-auto flex gap-2">{follow && <><button className="btn-primary text-xs" data-testid="what-to-buy" onClick={() => setBuy(true)}>What to buy</button><button className="btn-outline text-xs" data-testid="open-followed" onClick={() => onOpen(follow.id)}>Open</button></>}</div></div>
      <p className="text-[12px] mt-4" style={muted}>{follow ? `${plainName(follow.strategy)}, since ${dateStr(follow.since)} · ` : ""}started with {usd(m.invested)} · market {signed(m.market)} · trading costs {signed(-m.costs)}</p><Fresh at={paper.updatedAt} day={m.priceDate} /></div>
      : ready && <div className="card text-center !py-10"><p className="text-sm font-medium">No portfolio is followed yet</p><p className="text-xs mt-1 mb-4" style={muted}>The first one arrives after the next US close, or build one now.</p><button className="btn-primary text-xs" onClick={onBuild}>Build a portfolio</button></div>}
    {fresh.length > 0 && <button type="button" onClick={onAlerts} data-testid="home-alerts" className="card cursor-pointer !p-4 w-full text-left text-xs flex items-center gap-3"><span className="w-2 h-2 rounded-full shrink-0" style={{ background: "var(--accent-light)" }} /><span className="min-w-0 flex-1 truncate">{plainName(fresh.map((a: any) => a.title).join(" · "))}</span><span style={{ color: "var(--accent-light)" }}>See alerts</span></button>}
    {item && <Tonight item={item} running={!!feed?.running} onOpen={onOpen} />}
    <Race key={refresh} onOpen={onOpen} />
    <Book onOpen={onOpen} onNew={onNew} onBuild={onBuild} refresh={refresh} followedId={follow?.id ?? null} />
    {run && <p className="text-[12px]" style={muted}>{feed.running ? "Today’s run is in progress." : `Last daily run: ${dateTime(run.finished_at ?? run.started_at)}${run.status === "done" ? "" : ` (${run.status}${run.error ? `: ${run.error}` : ""})`}.`} Runs every weekday after the US close.</p>}
    {buy && follow && <BuyList id={follow.id} name={follow.name ?? plainName(follow.strategy)} onClose={() => setBuy(false)} />}
  </div>;
}
