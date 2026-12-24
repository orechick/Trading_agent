"use client";

import { useCallback, useEffect, useState } from "react";
import { api, arr, dateStr, dateTime, errMsg, notifyOn, num, pct, usd } from "@/lib/engine";
import { Badge, Empty, EquityChart, ErrorBox, Fresh, muted, PALETTE, rowBorder, signColor, Spinner, Switch, Table, Td, Th } from "./ui";
import { Modal, Sym } from "./SymbolSheet";
import { useDelete } from "./Safety";

export const Periods = ({ value, onChange }: { value: number; onChange: (y: number) => void }) => (
  <div className="inline-flex gap-1" role="group" aria-label="Period">{[1, 3, 5, 10].map((y) => <button key={y} aria-pressed={value === y} onClick={() => onChange(y)} className="text-xs font-semibold px-2.5 py-1 rounded-lg" style={value === y ? { background: "var(--accent)", color: "#fff" } : { background: "rgba(255,255,255,0.05)", color: "var(--text-secondary)" }}>{y}Y</button>)}</div>
);
function Spark({ v }: { v: number[] }) {
  if (!v || v.length < 2) return null;
  const lo = Math.min(...v), hi = Math.max(...v), up = v[v.length - 1] >= v[0];
  return <svg width="84" height="28" viewBox="0 0 84 28" aria-hidden="true"><polyline fill="none" stroke={up ? "var(--green)" : "var(--red)"} strokeWidth="1.5" points={v.map((x, i) => `${(i / (v.length - 1)) * 84},${26 - ((x - lo) / (hi - lo || 1)) * 24}`).join(" ")} /></svg>;
}
const SEEN = "feedSeen";
const signed = (x: number) => { const r = Math.round(x) || 0; return `${r > 0 ? "+" : ""}${usd(r)}`; };

function NotifySwitch() {
  const [on, setOn] = useState(notifyOn), able = typeof Notification !== "undefined", blocked = able && Notification.permission === "denied";
  const set = async (x: boolean) => { if (x && Notification.permission !== "granted") await Notification.requestPermission(); try { localStorage.setItem("notify", x ? "1" : "0"); } catch { /* private window */ } setOn(notifyOn()); };
  return <Switch testid="notify" label="Notify me when the daily portfolio arrives" on={on} onChange={set} disabled={!able || blocked} hint={!able ? "This browser does not support notices" : blocked ? "Blocked in your browser’s site settings" : "While the app is open"} />;
}

export default function PortfoliosView({ onOpen, onNew, onOptimize, refresh }: { onOpen: (id: number) => void; onNew: () => void; onOptimize: () => void; refresh: number }) {
  const [view, setView] = useState<"active" | "archive">("active"), [d, setD] = useState<any>(null), [feed, setFeed] = useState<any>(null), [paper, setPaper] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null), [picked, setPicked] = useState<number[]>([]), [cmp, setCmp] = useState<any>(null), [seen, setSeen] = useState(Number.MAX_SAFE_INTEGER), [showSet, setShowSet] = useState(false);
  const load = useCallback(async () => { setErr(null); try { setD(await api(`portfolios?view=${view}`)); } catch (e) { setErr(errMsg(e)); } }, [view]);
  useEffect(() => { setD(null); load(); }, [load, refresh]);
  useEffect(() => { api("portfolios/feed").then(setFeed).catch(() => {}); api("paper").then(setPaper).catch(() => {}); try { setSeen(Number(localStorage.getItem(SEEN) ?? 0)); } catch { /* private window */ } }, [refresh]);
  const remove = useDelete();
  const act = async (id: number, what: "archive" | "restore" | "delete", name: string) => {
    try { if (what === "delete") { if (!(await remove(id, name, load))) return; } else await api(`portfolios/${id}/${what}`, { method: "POST" }); setPicked((p) => p.filter((x) => x !== id)); await load(); } catch (e) { setErr(errMsg(e)); }
  };
  const save = async (b: object) => { try { await api("portfolios/settings", { method: "PUT", body: b }); await load(); } catch (e) { setErr(errMsg(e)); } };
  const compare = async (years = d?.settings?.periodYears ?? 3) => { setCmp({ years, loading: true }); try { setCmp(await api(`portfolios/compare?ids=${picked.join(",")}&years=${years}`)); } catch (e) { setCmp(null); setErr(errMsg(e)); } };
  const latest = arr(feed?.items)[0], nav = arr(paper?.nav), money = paper?.money, set = d?.settings;
  const today = latest && latest.id > seen ? latest : null;
  return (
    <div className="space-y-4 fade-in">
      <div className="flex items-center gap-2 flex-wrap">
        <h1 className="text-2xl font-semibold">Portfolios</h1><Fresh at={d?.updatedAt} />
        <div className="ml-auto flex gap-2"><button onClick={onNew} className="btn-outline text-xs" data-testid="new-portfolio">+ Build my own</button><button onClick={onOptimize} className="btn-primary text-xs">Find the best</button></div>
      </div>

      {today && <div className="card !p-4 text-xs space-y-1.5" data-testid="today" style={{ borderColor: "var(--accent)" }}>
        <div className="flex items-center gap-2"><Badge tone="accent">New</Badge><button className="font-bold hover:underline" onClick={() => onOpen(today.detail.targetId)}>{today.detail.name}</button><span style={muted}>{today.detail.strategy}</span>
          <button aria-label="Dismiss" className="ml-auto px-1" style={muted} onClick={() => { setSeen(today.id); try { localStorage.setItem(SEEN, String(today.id)); } catch { /* private window */ } }}>✕</button></div>
        {arr(today.detail.added).length > 0 && <p><span className="mr-1" style={{ color: "var(--green)" }}>Added</span> {arr<string>(today.detail.added).map((s) => <Sym key={s} s={s} className="mr-2" />)}</p>}
        {arr(today.detail.removed).length > 0 && <p><span className="mr-1" style={{ color: "var(--red)" }}>Removed</span> {arr<string>(today.detail.removed).map((s) => <Sym key={s} s={s} className="mr-2" />)}</p>}
        {today.detail.review?.status === "waiting" && <p className="pt-1.5 border-t" style={{ ...muted, borderColor: "var(--border)" }} data-testid="review-waiting">Claude’s review is on its way. If it is not here by {dateTime(today.detail.review.until)}, Gemini writes it.</p>}
        {today.detail.review?.targetId && <div className="pt-1.5 border-t space-y-1" style={{ borderColor: "var(--border)" }} data-testid="today-review"><button className="font-bold hover:underline" onClick={() => onOpen(today.detail.review.targetId)}>{today.detail.review.by}’s version</button> {arr(today.detail.review.changes).map((c: any) => <span key={c.symbol} className="mr-2"><Sym s={c.symbol} /> <span style={{ color: signColor(c.to - c.from) }}>{pct(c.to - c.from, 1, true)}</span></span>)}<p style={{ color: "var(--text-secondary)" }}>{today.detail.review.summary}</p></div>}
        {arr(today.detail.archived).map((a: any) => <p key={a.id} style={muted}>Archived <button className="underline" onClick={() => onOpen(a.id)}>{a.name}</button>: {a.reason}</p>)}
      </div>}

      <div className="flex items-center gap-3 flex-wrap text-xs">
        <div className="inline-flex gap-1">{(["active", "archive"] as const).map((v) => <button key={v} data-testid={`view-${v}`} aria-pressed={view === v} onClick={() => { setView(v); setPicked([]); }} className="px-3 py-1.5 rounded-lg font-semibold" style={view === v ? { background: "rgba(255,255,255,0.1)" } : muted}>{v === "active" ? "Tracked" : "Archive"} {d?.counts?.[v] ?? ""}</button>)}</div>
        {set && <Periods value={set.periodYears} onChange={(y) => save({ periodYears: y })} />}
        <button onClick={() => setShowSet(!showSet)} aria-expanded={showSet} className="ml-auto underline" style={muted}>Settings</button>
        {picked.length > 1 && <button onClick={() => compare()} className="btn-primary text-xs" data-testid="compare">Compare {picked.length}</button>}
      </div>
      {showSet && set && <div className="card !p-4 text-xs flex gap-5 flex-wrap items-center">
        <Switch label="Archive weak daily portfolios" on={set.autoArchive} onChange={(x) => save({ autoArchive: x })} />
        <label className="flex gap-2 items-center">Keep up to <select value={set.maxActive} onChange={(e) => save({ maxActive: Number(e.target.value) })} style={{ background: "var(--bg-subtle)", border: "1px solid var(--border)", borderRadius: 6, padding: 4 }}>{[...new Set([5, 10, 15, 25, set.maxActive])].sort((a, b) => a - b).map((n) => <option key={n}>{n}</option>)}</select></label>
        <NotifySwitch />
        <span style={muted}>Weak = trails a plain SPY/BND mix over the chosen period. Pinned ones always stay.</span>
      </div>}

      <ErrorBox error={err} onRetry={load} />
      {!d && !err ? <div className="py-16 text-center"><Spinner size={20} /></div> : d && arr(d.portfolios).length === 0 ? <Empty>{view === "archive" ? "The archive is empty." : "No portfolios yet. Press “Find the best”."}</Empty> : (
        <div className="space-y-2">{arr(d?.portfolios).map((p: any) => (
          <div key={p.id} data-testid={`portfolio-${p.id}`} onClick={() => onOpen(p.id)} className="card !p-4 cursor-pointer">
            <div className="flex items-center gap-3">
              {view === "active" && <input type="checkbox" aria-label={`Compare ${p.name}`} checked={picked.includes(p.id)} disabled={!picked.includes(p.id) && picked.length >= 4} onClick={(e) => e.stopPropagation()} onChange={(e) => setPicked((x) => (e.target.checked ? [...x, p.id] : x.filter((i) => i !== p.id)))} />}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap"><button className="text-sm font-semibold truncate hover:underline text-left" onClick={(e) => { e.stopPropagation(); onOpen(p.id); }}>{p.name}</button>{p.status === "active" && <Badge tone="green">Mine</Badge>}{p.reviewer && <Badge tone="accent">{p.reviewer === "claude" ? "Claude" : "Gemini"}</Badge>}{p.pinned && <Badge>Pinned</Badge>}</div>
                <p className="text-[12px] truncate" style={muted}>{p.strategy}</p>
                <div className="flex gap-2 flex-wrap text-[12px] mt-1">{arr(p.top).map((t: any) => <span key={t.symbol}><Sym s={t.symbol} /> <span style={muted}>{pct(t.weight, 0)}</span></span>)}{p.holdings > 5 && <span style={muted}>+{p.holdings - 5}</span>}</div>
              </div>
              <div className="hidden sm:block"><Spark v={p.score?.spark} /></div>
              <div className="text-right shrink-0"><p className="mono font-semibold text-sm" style={{ color: signColor(p.score?.cagr) }}>{pct(p.score?.cagr, 1, true)}</p><p className="text-[11px]" style={muted}>a year, {set?.periodYears}Y</p></div>
              <div className="text-right shrink-0 w-20" data-testid="since"><p className="mono font-semibold text-sm" style={{ color: p.live.days ? signColor(p.live.ret) : "var(--text-muted)" }}>{p.live.days ? pct(p.live.ret, 2, true) : "0.00%"}</p><p className="text-[11px]" style={muted}>since saved</p></div>
            </div>
            <p className="text-[12px] mt-2" style={muted} data-testid="since-line">{p.live.days ? <>{usd(p.live.value)} <span style={{ color: signColor(p.live.gain) }}>{signed(p.live.gain)}</span> in {p.live.days} {p.live.days === 1 ? "session" : "sessions"} · SPY/BND {pct(p.live.benchmark, 2, true)}{p.live.best && <> · best <Sym s={p.live.best.symbol} /> {signed(p.live.best.gain)}</>}{p.live.worst && <> · worst <Sym s={p.live.worst.symbol} /> {signed(p.live.worst.gain)}</>}</> : <>{usd(p.live.value)} · counts from the close of {dateStr(p.live.start)}, first result after the next close</>}</p>
            <div className="flex items-center gap-3 mt-2 text-[12px]" style={muted} onClick={(e) => e.stopPropagation()}>
              {p.archiveReason && <span className="mx-auto">{p.archiveReason}</span>}
              <button className="hover:underline" data-testid={`delete-${p.id}`} style={{ order: -1 }} onClick={() => act(p.id, "delete", p.name)}>Delete</button><span className="ml-auto">{view === "active" ? <button className="hover:underline" onClick={() => act(p.id, "archive", p.name)}>Archive</button> : <button className="hover:underline" style={{ color: "var(--accent-light)" }} onClick={() => act(p.id, "restore", p.name)}>Restore</button>}</span>
            </div>
          </div>
        ))}</div>
      )}

      {money && <div className="card !p-4 text-xs" data-testid="autopilot"><div className="flex items-center gap-x-4 gap-y-1 flex-wrap"><b>Autopilot</b><span style={muted}>paper money, follows the daily portfolio</span><span className="mono font-semibold ml-auto">{usd(money.value)}</span><span className="mono font-semibold" style={{ color: signColor(money.ret) }}>{pct(money.ret, 2, true)}</span><Spark v={nav.map((n: any) => Number(n.nav))} /></div>
        <p className="mt-1" style={muted}>Started with {usd(money.invested)} · market {signed(money.market)} · trading costs {signed(-money.costs)} · <Fresh at={paper.updatedAt} day={money.priceDate} /></p></div>}
      {feed?.lastRun && <p className="text-[12px]" style={muted}>{feed.running ? "Today’s run is in progress." : `Last daily run: ${dateTime(feed.lastRun.finished_at ?? feed.lastRun.started_at)}${feed.lastRun.status === "done" ? "" : ` (${feed.lastRun.status}${feed.lastRun.error ? `: ${feed.lastRun.error}` : ""})`}.`} Runs every weekday after the US close. Claude reviews the result, or Gemini if Claude’s review does not arrive.</p>}

      {cmp && <Modal wide title="Compare" onClose={() => setCmp(null)}>{cmp.loading ? <div className="py-10 text-center"><Spinner /></div> : <div className="space-y-4" data-testid="compare-view">
        <Periods value={cmp.years} onChange={compare} />
        <EquityChart series={arr(cmp.portfolios).map((p: any, i: number) => ({ name: `${p.name} #${p.id}`, color: PALETTE[i], points: arr(p.result?.equity) }))} />
        <Table><thead><tr style={rowBorder}><Th /><Th right>Return/yr</Th><Th right>Volatility</Th><Th right>Sharpe</Th><Th right>Worst drop</Th></tr></thead><tbody>{arr(cmp.portfolios).map((p: any, i: number) => <tr key={p.id} style={rowBorder}><Td color={PALETTE[i]}><button className="font-bold hover:underline" onClick={() => { setCmp(null); onOpen(p.id); }}>{p.name}</button></Td><Td right mono>{pct(p.result?.metrics?.cagr)}</Td><Td right mono>{pct(p.result?.metrics?.vol)}</Td><Td right mono>{num(p.result?.metrics?.sharpe)}</Td><Td right mono>{pct(p.result?.metrics?.maxDrawdown)}</Td></tr>)}</tbody></Table>
        <Table><thead><tr style={rowBorder}><Th>Holding</Th>{arr(cmp.portfolios).map((p: any) => <Th key={p.id} right>{p.name}</Th>)}</tr></thead><tbody>{[...new Set(arr(cmp.portfolios).flatMap((p: any) => Object.keys(p.weights)))].sort().map((s) => <tr key={s} style={rowBorder}><td className="px-3 py-2.5 text-xs"><Sym s={s} /></td>{arr(cmp.portfolios).map((p: any) => <Td key={p.id} right mono>{p.weights[s] ? pct(p.weights[s]) : "·"}</Td>)}</tr>)}</tbody></Table>
      </div>}</Modal>}
    </div>
  );
}
