"use client";

import { useCallback, useEffect, useState } from "react";
import { api, arr, errMsg, num, pct, plainName, usd } from "@/lib/engine";
import { Badge, Empty, EquityChart, ErrorBox, muted, PALETTE, rowBorder, Seg, signColor, Skeleton, Spinner, SpyBadge, Table, Td, Th } from "./ui";
import { Menu } from "./Shell";
import { Modal, Sym } from "./SymbolSheet";
import { useDelete } from "./Safety";

export const Periods = ({ value, onChange }: { value: number; onChange: (y: number) => void }) => <Seg label="Period" value={value} onChange={onChange} options={[[1, "1Y"], [3, "3Y"], [5, "5Y"], [10, "10Y"]] as const} />;
function Spark({ v }: { v: number[] }) {
  if (!v || v.length < 2) return null;
  const lo = Math.min(...v), hi = Math.max(...v), up = v[v.length - 1] >= v[0];
  return <svg width="84" height="28" viewBox="0 0 84 28" aria-hidden="true"><polyline fill="none" stroke={up ? "var(--green)" : "var(--red)"} strokeWidth="1.5" points={v.map((x, i) => `${(i / (v.length - 1)) * 84},${26 - ((x - lo) / (hi - lo || 1)) * 24}`).join(" ")} /></svg>;
}
const signed = (x: number) => { const r = Math.round(x) || 0; return `${r > 0 ? "+" : ""}${usd(r)}`; };

/** The saved portfolios: what they earned since saving, what they would have earned before, and how that compares with SPY. */
export default function Book({ onOpen, onNew, onBuild, refresh, followedId }: { onOpen: (id: number) => void; onNew: () => void; onBuild: () => void; refresh: number; followedId: number | null }) {
  const [view, setView] = useState<"active" | "archive">("active"), [d, setD] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null), [picked, setPicked] = useState<number[]>([]), [cmp, setCmp] = useState<any>(null);
  const load = useCallback(async () => { setErr(null); try { setD(await api(`portfolios?view=${view}`)); } catch (e) { setErr(errMsg(e)); } }, [view]);
  useEffect(() => { setD(null); load(); }, [load, refresh]);
  const remove = useDelete();
  const act = async (id: number, what: "archive" | "restore" | "delete", name: string) => {
    try { if (what === "delete") { if (!(await remove(id, name, load))) return; } else await api(`portfolios/${id}/${what}`, { method: "POST" }); setPicked((p) => p.filter((x) => x !== id)); await load(); } catch (e) { setErr(errMsg(e)); }
  };
  const save = async (b: object) => { try { await api("portfolios/settings", { method: "PUT", body: b }); await load(); } catch (e) { setErr(errMsg(e)); } };
  const compare = async (years = d?.settings?.periodYears ?? 3) => { setCmp({ years, loading: true }); try { setCmp(await api(`portfolios/compare?ids=${picked.join(",")}&years=${years}`)); } catch (e) { setCmp(null); setErr(errMsg(e)); } };
  const set = d?.settings;
  return (
    <div className="space-y-3 pt-2">
      <div className="flex items-center gap-3 flex-wrap">
        <h2 className="text-lg font-semibold">Portfolios</h2>
        <Seg label="Which portfolios" value={view} onChange={(v) => { setView(v); setPicked([]); }} testid={(v) => `view-${v}`} options={[["active", <>Tracked {d?.counts?.active ?? ""}</>], ["archive", <>Archive {d?.counts?.archive ?? ""}</>]] as const} />
        <div className="ml-auto flex gap-2 items-center">{picked.length > 1 && <button onClick={() => compare()} className="btn-primary text-xs" data-testid="compare">Compare {picked.length}</button>}<button onClick={onNew} className="btn-outline text-xs" data-testid="new-portfolio">Pick my own</button><button onClick={onBuild} className="btn-outline text-xs">Build</button></div>
      </div>
      {set && arr(d?.portfolios).length > 0 && <div className="flex items-center gap-3 flex-wrap text-[12px]" style={muted}><Periods value={set.periodYears} onChange={(y) => save({ periodYears: y })} /><span>Yearly return of today’s weights over this period. It flatters: they were chosen knowing it.</span></div>}
      <ErrorBox error={err} onRetry={load} />
      {!d && !err ? <Skeleton rows={3} height={128} /> : d && arr(d.portfolios).length === 0 ? <Empty>{view === "archive" ? "The archive is empty." : "No portfolios yet. Press Build."}</Empty> : (
        <div className="space-y-2">{arr(d?.portfolios).map((p: any) => (
          <div key={p.id} data-testid={`portfolio-${p.id}`} onClick={() => onOpen(p.id)} className="card !p-4 cursor-pointer">
            <div className="flex items-start gap-3">
              {view === "active" && <input type="checkbox" className="mt-1.5" aria-label={`Compare ${p.name}`} checked={picked.includes(p.id)} disabled={!picked.includes(p.id) && picked.length >= 4} onClick={(e) => e.stopPropagation()} onChange={(e) => setPicked((x) => (e.target.checked ? [...x, p.id] : x.filter((i) => i !== p.id)))} style={{ accentColor: "var(--accent)" }} />}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap"><button className="text-sm font-semibold hover:underline text-left" onClick={(e) => { e.stopPropagation(); onOpen(p.id); }}>{p.name}</button>{p.id === followedId && <Badge tone="accent">Followed</Badge>}{p.status === "active" && <Badge tone="green">Mine</Badge>}{p.pinned && <Badge>Pinned</Badge>}</div>
                <p className="text-[12px] truncate" style={muted}>{plainName(p.strategy)}</p>
              </div>
              <Menu items={[...(view === "active" ? [{ label: "Archive", onClick: () => act(p.id, "archive", p.name) }] : [{ label: "Restore", onClick: () => act(p.id, "restore", p.name) }]), { label: "Delete", danger: true, testid: `delete-${p.id}`, onClick: () => act(p.id, "delete", p.name) }]} label={`Actions for ${p.name}`} />
            </div>
            <div className="flex items-end gap-x-6 gap-y-3 mt-3 flex-wrap">
              <div data-testid="since"><p className="text-[12px]" style={muted}>Since saved</p><p className="mono font-semibold text-lg leading-tight" style={{ color: p.live.days ? signColor(p.live.ret) : "var(--text-muted)" }}>{p.live.days ? pct(p.live.ret, 2, true) : "0.00%"}</p></div>
              <div><p className="text-[12px]" style={muted}>A year, past {set?.periodYears}Y</p><p className="mono font-semibold text-lg leading-tight">{pct(p.score?.cagr, 1, true)}</p></div>
              <div className="pb-0.5"><SpyBadge testid="spy-badge" ret={p.score?.cagr} spy={p.score?.spyCagr} /></div>
              <div className="ml-auto hidden sm:block"><Spark v={p.score?.spark} /></div>
            </div>
            <p className="text-[12px] mt-2" style={muted} data-testid="since-line">{p.live.days ? <>{usd(p.live.value)} <span style={{ color: signColor(p.live.gain) }}>{signed(p.live.gain)}</span> in {p.live.days} {p.live.days === 1 ? "session" : "sessions"} · SPY {pct(p.live.spy, 2, true)}{p.live.best && <> · best <Sym s={p.live.best.symbol} /> {signed(p.live.best.gain)}</>}{p.live.worst && <> · worst <Sym s={p.live.worst.symbol} /> {signed(p.live.worst.gain)}</>}</> : <>{usd(p.live.value)} · first result after the next close</>}</p>
            <div className="flex gap-x-3 gap-y-1 flex-wrap text-[12px] mt-2">{arr(p.top).map((t: any) => <span key={t.symbol}><Sym s={t.symbol} /> <span style={muted}>{pct(t.weight, 0)}</span></span>)}{p.holdings > 5 && <span style={muted}>+{p.holdings - 5}</span>}</div>
            {p.archiveReason && <p className="text-[12px] mt-2" style={{ color: "var(--yellow)" }}>{p.archiveReason}</p>}
          </div>
        ))}</div>
      )}

      {cmp && <Modal wide title="Compare" onClose={() => setCmp(null)}>{cmp.loading ? <div className="py-10 text-center"><Spinner /></div> : <div className="space-y-4" data-testid="compare-view">
        <Periods value={cmp.years} onChange={compare} />
        <EquityChart series={arr(cmp.portfolios).map((p: any, i: number) => ({ name: `${p.name} #${p.id}`, color: PALETTE[i], points: arr(p.result?.equity) }))} />
        <Table><thead><tr style={rowBorder}><Th /><Th right>Return/yr</Th><Th right>Volatility</Th><Th right>Sharpe</Th><Th right>Worst drop</Th></tr></thead><tbody>{arr(cmp.portfolios).map((p: any, i: number) => <tr key={p.id} style={rowBorder}><Td color={PALETTE[i]}><button className="font-bold hover:underline" onClick={() => { setCmp(null); onOpen(p.id); }}>{p.name}</button></Td><Td right mono>{pct(p.result?.metrics?.cagr)}</Td><Td right mono>{pct(p.result?.metrics?.vol)}</Td><Td right mono>{num(p.result?.metrics?.sharpe)}</Td><Td right mono>{pct(p.result?.metrics?.maxDrawdown)}</Td></tr>)}</tbody></Table>
        <Table><thead><tr style={rowBorder}><Th>Holding</Th>{arr(cmp.portfolios).map((p: any) => <Th key={p.id} right>{p.name}</Th>)}</tr></thead><tbody>{[...new Set(arr(cmp.portfolios).flatMap((p: any) => Object.keys(p.weights)))].sort().map((s) => <tr key={s} style={rowBorder}><td className="px-3 py-2.5 text-xs"><Sym s={s} /></td>{arr(cmp.portfolios).map((p: any) => <Td key={p.id} right mono>{p.weights[s] ? pct(p.weights[s]) : "·"}</Td>)}</tr>)}</tbody></Table>
      </div>}</Modal>}
    </div>
  );
}
