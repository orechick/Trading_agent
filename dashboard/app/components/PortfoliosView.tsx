"use client";

import { useCallback, useEffect, useState } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api, arr, errMsg, num, pct, plainName, usd } from "@/lib/engine";
import { Badge, Empty, EquityChart, ErrorBox, muted, PALETTE, rowBorder, Seg, signColor, Skeleton, Spinner, RiskBadge, SpyBadge, Table, Td, Th, tooltipStyle } from "./ui";
import { Menu } from "./Shell";
import { Modal, Sym } from "./SymbolSheet";
import { useDelete, useStop } from "./Safety";
import { useChange } from "./Autopilot";

export const Periods = ({ value, onChange }: { value: number; onChange: (y: number) => void }) => <Seg label="Period" value={value} onChange={onChange} options={[[1, "1Y"], [3, "3Y"], [5, "5Y"], [10, "10Y"]] as const} />;
const signed = (x: number) => { const r = Math.round(x) || 0; return `${r > 0 ? "+" : ""}${usd(r)}`; };

/** Every line leaves the SPY line on the day it was added, so its distance from SPY is what it really won or lost. */
function Race({ onOpen }: { onOpen: (id: number) => void }) {
  const [d, setD] = useState<any>(null), [off, setOff] = useState<string[]>([]);
  useEffect(() => { api("race").then(setD).catch(() => setD({ dates: [], series: [] })); }, []);
  if (!d) return <Skeleton rows={1} height={260} />;
  const series = arr(d.series).map((s: any, i: number) => ({ ...s, key: `s${i}`, color: i ? PALETTE[(i - 1) % 5] : "var(--context)" })), dates = arr<string>(d.dates);
  if (dates.length < 2) return <Empty>The first result arrives after the next close.</Empty>;
  const rows = dates.map((date, t) => Object.fromEntries([["date", date], ...series.map((s) => [s.key, s.points[t] == null ? null : s.points[t] / 100 - 1])])), shown = series.filter((s) => !off.includes(s.key));
  return <div data-testid="race"><p className="text-[12px] mb-2" style={muted}>Real results. Each line starts on the SPY line the day it was added.</p>
    <div style={{ width: "100%", height: 240 }}><ResponsiveContainer><LineChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
      <CartesianGrid stroke="var(--border)" vertical={false} /><XAxis dataKey="date" tick={{ fontSize: 11, fill: "var(--text-muted)" }} tickLine={false} axisLine={false} minTickGap={40} tickFormatter={(x) => new Date(`${x}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })} />
      <YAxis tick={{ fontSize: 11, fill: "var(--text-muted)" }} tickLine={false} axisLine={false} width={48} domain={["auto", "auto"]} tickFormatter={(v) => pct(v, 1)} />
      <Tooltip contentStyle={tooltipStyle} cursor={{ stroke: "var(--border-hover)" }} formatter={(v, k) => [typeof v === "number" ? pct(v, 2, true) : "—", series.find((s) => s.key === k)?.name ?? k]} />
      {shown.map((s) => <Line key={s.key} dataKey={s.key} type="linear" stroke={s.color} strokeWidth={s.followed ? 2.5 : 2} strokeDasharray={s.name === "SPY" ? "5 4" : undefined} dot={dates.length < 8 ? { r: 3, strokeWidth: 0, fill: s.color } : false} activeDot={{ r: 5 }} isAnimationActive={false} />)}</LineChart></ResponsiveContainer></div>
    <div className="mt-3 grid sm:grid-cols-2 gap-x-6">{series.map((s) => <div key={s.key} className="flex items-center gap-2 text-xs py-1.5 min-w-0"><button type="button" aria-pressed={!off.includes(s.key)} aria-label={`Show ${s.name}`} onClick={() => setOff((o) => (o.includes(s.key) ? o.filter((k) => k !== s.key) : [...o, s.key]))} className="w-3.5 h-3.5 rounded shrink-0" style={{ background: off.includes(s.key) ? "transparent" : s.color, border: `2px solid ${s.color}` }} />{s.id ? <button className="truncate min-w-0 hover:underline text-left" onClick={() => onOpen(s.id)}>{s.name}</button> : <span className="truncate min-w-0">{s.name}</span>}{s.followed && <Badge tone="accent">Autopilot</Badge>}<span className="ml-auto mono shrink-0">{pct(s.ret, 1, true)}</span>{s.name !== "SPY" && <span className="mono w-16 shrink-0 text-right" style={{ color: signColor(s.gap) }}>{s.gap > 0 ? "+" : ""}{(s.gap * 100).toFixed(1)} pts</span>}</div>)}</div></div>;
}

/** Side by side: the real results first, then the same weights replayed on the past. */
function Compare({ list, onClose, onOpen }: { list: any[]; onClose: () => void; onOpen: (id: number) => void }) {
  const [view, setView] = useState<"real" | "past">("real"), [ids, setIds] = useState<number[]>(list.slice(0, 3).map((p) => p.id)), [years, setYears] = useState(3), [cmp, setCmp] = useState<any>(null), [err, setErr] = useState<string | null>(null), open = (id: number) => { onClose(); onOpen(id); };
  useEffect(() => { if (view !== "past" || ids.length < 1) return; let on = true; setErr(null); api(`portfolios/compare?ids=${ids.join(",")}&years=${years}`).then((d) => on && setCmp(d)).catch((e) => on && setErr(errMsg(e))); return () => { on = false; }; }, [view, ids, years]);
  return <Modal wide title="Compare" onClose={onClose}><div className="space-y-4" data-testid="compare-view">
    <Seg label="What to compare" value={view} onChange={setView} testid={(v) => `compare-${v}`} options={[["real", "Since added"], ["past", "Same weights in the past"]] as const} />
    {view === "real" ? <Race onOpen={open} /> : <><ErrorBox error={err} />
      <div className="flex gap-1.5 flex-wrap">{list.map((p) => <button key={p.id} type="button" className="choice" aria-pressed={ids.includes(p.id)} disabled={!ids.includes(p.id) && ids.length >= 4} onClick={() => setIds((x) => (x.includes(p.id) ? (x.length > 1 ? x.filter((i) => i !== p.id) : x) : [...x, p.id]))}>{p.name}</button>)}</div><Periods value={years} onChange={setYears} />
      <p className="text-[12px]" style={muted}>These weights were chosen knowing this past, so it flatters all of them.</p>
      {!cmp ? <div className="py-8 text-center"><Spinner /></div> : <><EquityChart series={arr(cmp.portfolios).map((p: any, i: number) => ({ name: `${p.name} #${p.id}`, color: PALETTE[i], points: arr(p.result?.equity) }))} />
        <Table><thead><tr style={rowBorder}><Th /><Th right>Return / year</Th><Th right>Worst drop</Th><Th right>Volatility</Th><Th right>Sharpe</Th></tr></thead><tbody>{arr(cmp.portfolios).map((p: any, i: number) => <tr key={p.id} style={rowBorder}><Td color={PALETTE[i]}><button className="font-bold hover:underline" onClick={() => open(p.id)}>{p.name}</button></Td><Td right mono>{pct(p.result?.metrics?.cagr)}</Td><Td right mono>{pct(p.result?.metrics?.maxDrawdown)}</Td><Td right mono>{pct(p.result?.metrics?.vol)}</Td><Td right mono>{num(p.result?.metrics?.sharpe)}</Td></tr>)}</tbody></Table>
        <details className="text-xs"><summary className="cursor-pointer font-semibold">Holdings side by side</summary><Table><thead><tr style={rowBorder}><Th>Holding</Th>{arr(cmp.portfolios).map((p: any) => <Th key={p.id} right>{p.name}</Th>)}</tr></thead><tbody>{[...new Set(arr(cmp.portfolios).flatMap((p: any) => Object.keys(p.weights)))].sort().map((s) => <tr key={s} style={rowBorder}><td className="px-3 py-2.5 text-xs"><Sym s={s} /></td>{arr(cmp.portfolios).map((p: any) => <Td key={p.id} right mono>{p.weights[s] ? pct(p.weights[s]) : "·"}</Td>)}</tr>)}</tbody></Table></details></>}</>}
  </div></Modal>;
}

/** Portfolios that are no longer watched. They can come back, or be deleted for good. */
function Archive({ onClose, onOpen, onChanged }: { onClose: () => void; onOpen: (id: number) => void; onChanged: () => void }) {
  const [d, setD] = useState<any>(null), [err, setErr] = useState<string | null>(null), remove = useDelete();
  const load = useCallback(() => api("portfolios?view=archive").then(setD).catch((e) => setErr(errMsg(e))), []);
  useEffect(() => { load(); }, [load]);
  const back = async (id: number) => { try { await api(`portfolios/${id}/restore`, { method: "POST" }); await load(); onChanged(); } catch (e) { setErr(errMsg(e)); } };
  const drop = async (p: any) => { try { if (await remove(p.id, p.name, load)) await load(); } catch (e) { setErr(errMsg(e)); } };
  return <Modal wide title="Archive" onClose={onClose}><div data-testid="archive"><ErrorBox error={err} />{!d && !err ? <Skeleton rows={3} height={56} /> : arr(d?.portfolios).length === 0 ? <Empty>The archive is empty.</Empty> : arr(d?.portfolios).map((p: any) => <div key={p.id} className="flex items-start gap-3 py-3 text-xs flex-wrap" data-testid={`archived-${p.id}`} style={rowBorder}><div className="min-w-0 flex-1 basis-48"><button className="font-semibold hover:underline text-left" onClick={() => { onClose(); onOpen(p.id); }}>{p.name}</button><p className="text-[12px]" style={muted}>{[plainName(p.strategy), p.archiveReason].filter(Boolean).join(" · ")}</p></div><span className="mono" style={{ color: signColor(p.live?.ret) }}>{p.live?.days ? pct(p.live.ret, 1, true) : "—"}</span><button className="btn-outline text-xs" data-testid={`restore-${p.id}`} onClick={() => back(p.id)}>Watch again</button><button className="text-xs py-2" style={{ color: "var(--red)" }} data-testid={`delete-${p.id}`} onClick={() => drop(p)}>Delete</button></div>)}</div></Modal>;
}

/** What the owner chose to watch. The system never changes or removes these. */
export default function Watching({ onOpen, onBuild, refresh, onChanged }: { onOpen: (id: number) => void; onBuild: () => void; refresh: number; onChanged: () => void }) {
  const [d, setD] = useState<any>(null), [err, setErr] = useState<string | null>(null), [sheet, setSheet] = useState<"compare" | "archive" | null>(null), { propose } = useChange(), stop = useStop();
  const load = useCallback(async () => { setErr(null); try { setD(await api("portfolios?view=active")); } catch (e) { setErr(errMsg(e)); } }, []);
  useEffect(() => { load(); }, [load, refresh]);
  const all = arr(d?.portfolios), list = all.filter((p: any) => !p.followed), auto = all.find((p: any) => p.followed);
  const end = async (p: any) => { try { if (await stop(p.id, p.name, () => { load(); onChanged(); })) await load(); } catch (e) { setErr(errMsg(e)); } };
  return <section className="space-y-3" data-testid="watching">
    <div className="flex items-center gap-2 flex-wrap"><h2 className="text-lg font-semibold">Watching</h2><span className="text-[12px]" style={muted}>On paper. Only you add or remove these.</span><span className="ml-auto flex gap-2">{all.length > 1 && <button className="btn-outline text-xs" data-testid="compare" onClick={() => setSheet("compare")}>Compare</button>}<button className="btn-outline text-xs" data-testid="add-watching" onClick={onBuild}>+ Add</button></span></div>
    <ErrorBox error={err} onRetry={load} />
    {!d && !err ? <Skeleton rows={2} height={92} /> : list.length === 0 ? <div className="card text-center text-xs !py-7" style={muted}>Nothing yet. Find one in Build or Ideas and press Watch.</div> : <div className="space-y-2">{list.map((p: any) => <div key={p.id} data-testid={`portfolio-${p.id}`} onClick={() => onOpen(p.id)} className="card !p-4 cursor-pointer">
      <div className="flex items-start gap-3"><div className="min-w-0 flex-1"><button className="text-sm font-semibold hover:underline text-left" onClick={(e) => { e.stopPropagation(); onOpen(p.id); }}>{p.name}</button><p className="text-[12px] truncate" style={muted}>{plainName(p.strategy)}</p></div>
        <div className="text-right" data-testid="since"><p className="mono font-semibold text-lg leading-tight" style={{ color: p.live.days ? signColor(p.live.ret) : "var(--text-muted)" }}>{p.live.days ? pct(p.live.ret, 2, true) : "0.00%"}</p><p className="text-[12px]" style={muted}>since added</p></div>
        <Menu label={`Actions for ${p.name}`} items={[{ label: "Switch Autopilot to this", testid: `switch-${p.id}`, onClick: () => { propose({ targetId: p.id }, `Switch Autopilot to “${p.name}”`, "Switch Autopilot"); } }, { label: "Stop watching", testid: `stop-${p.id}`, onClick: () => { end(p); } }]} /></div>
      <div className="flex items-center gap-x-3 gap-y-1 flex-wrap text-[12px] mt-2" style={muted} data-testid="since-line">{p.live.days ? <><span>{usd(p.live.value)} <span style={{ color: signColor(p.live.gain) }}>{signed(p.live.gain)}</span> in {p.live.days} {p.live.days === 1 ? "session" : "sessions"}</span><SpyBadge ret={p.live.ret} spy={p.live.spy} unit="" /><RiskBadge ret={p.live.ret} same={p.live.benchmark} unit="" /></> : <span>{usd(p.live.value)} · first result after the next close</span>}</div>
      <div className="flex gap-x-3 gap-y-1 flex-wrap text-[12px] mt-2">{arr(p.top).map((t: any) => <span key={t.symbol}><Sym s={t.symbol} /> <span style={muted}>{pct(t.weight, 0)}</span></span>)}{p.holdings > 5 && <span style={muted}>+{p.holdings - 5}</span>}</div></div>)}</div>}
    {d?.counts?.archive > 0 && <button className="text-xs underline" style={muted} data-testid="open-archive" onClick={() => setSheet("archive")}>Archive ({d.counts.archive})</button>}
    {sheet === "compare" && <Compare list={auto ? [auto, ...list] : list} onClose={() => setSheet(null)} onOpen={onOpen} />}{sheet === "archive" && <Archive onClose={() => setSheet(null)} onOpen={onOpen} onChanged={() => { load(); onChanged(); }} />}
  </section>;
}
