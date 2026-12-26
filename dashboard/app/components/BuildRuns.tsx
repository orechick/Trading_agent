"use client";

import { useState } from "react";
import { arr, dateTime, horizonLabel, num, pct, plainName } from "@/lib/engine";
import { Badge, muted, rowBorder, SpyBadge, Table, Td, Th } from "./ui";
import { Sym } from "./SymbolSheet";

const whole = (x: number) => Math.round(x * 100);
/** Where the shares go, in a few words. */
export const splitText = (m: any) => (!m ? "automatic split" : m.us >= 0.995 ? "only US" : m.il >= 0.995 ? "only Israel" : m.world >= 0.995 ? "only world" : `US ${whole(m.us)} / Israel ${whole(m.il)} / world ${whole(m.world)}`);
/** The settings of a run in one line. */
export const settingsText = (s: any) => [`risk ${s.riskLevel}`, s.learnUntilYear ? `learned to ${s.learnUntilYear}` : null, splitText(s.mix), s.maxStock ? `${whole(s.maxStock)}% a stock` : null, horizonLabel(s.horizonDays)].filter(Boolean).join(" · ");
/** Scores are small fractions; a hundred times that is easier to read. */
/** Before this moment a backtest could buy today's index members for the whole past, so its returns are too high. */
export const isOlder = (at: string) => Date.parse(at) < Date.parse("2026-12-26T21:13:00Z");
export const points = (x: unknown) => (typeof x === "number" ? num(x * 100, 1) : "—");

function Compare({ runs }: { runs: any[] }) {
  const row = (label: string, f: (r: any) => React.ReactNode) => <tr key={label} style={rowBorder}><Td>{label}</Td>{runs.map((r) => <td key={r.id} className="px-3 py-2.5 text-xs text-right" style={{ color: "var(--text)" }}>{f(r)}</td>)}</tr>;
  return <div className="card !p-3" data-testid="compare"><Table><thead><tr style={rowBorder}><Th>Compare</Th>{runs.map((r) => <Th key={r.id} right>{dateTime(r.createdAt)}</Th>)}</tr></thead><tbody>
    {row("Top result", (r) => <b>{plainName(r.top?.name)}</b>)}
    {row("Return / year", (r) => <span className="mono">{pct(r.top?.cagr)}</span>)}
    {row("Against SPY", (r) => <SpyBadge ret={r.top?.cagr} spy={r.top?.spy} />)}
    {row("Worst drop", (r) => <span className="mono">{pct(r.top?.maxDrawdown)}</span>)}
    {row("Sharpe", (r) => <span className="mono">{num(r.top?.sharpe)}</span>)}
    {row("Tested", (r) => (r.top?.from ? `${r.top.from.slice(0, 7)} to ${r.top.to.slice(0, 7)}` : "—"))}
    {row("Risk", (r) => `${r.settings.riskLevel}/10`)}
    {row("Shares", (r) => splitText(r.settings.mix))}
    {row("Most in one stock", (r) => pct(r.settings.maxStock, 0))}
    {row("Horizon", (r) => horizonLabel(r.settings.horizonDays))}
    {row("Largest holdings", (r) => <span className="inline-flex gap-x-2 flex-wrap justify-end">{arr(r.top?.weights).slice(0, 4).map((w: any) => <span key={w.symbol} className="whitespace-nowrap"><Sym s={w.symbol} /> <span style={muted}>{pct(w.weight, 0)}</span></span>)}</span>)}
  </tbody></Table>{new Set(runs.map((r) => r.top?.from)).size > 1 && <p className="text-[12px] px-2 pt-2" style={muted}>Tested over different years, so compare the gap to SPY rather than the return.</p>}</div>;
}

/** Every backtest made here, kept whether it was watched or not. */
export default function BuildRuns({ runs, openId, onOpen }: { runs: any[]; openId: number | null; onOpen: (id: number) => void }) {
  const [all, setAll] = useState(false), [picked, setPicked] = useState<number[]>([]);
  const shown = all ? runs : runs.slice(0, 6), toggle = (id: number) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id].slice(-3)));
  const chosen = picked.map((id) => runs.find((r) => r.id === id)).filter(Boolean);
  return <section className="space-y-3" data-testid="runs">
    <div className="flex items-center gap-3 flex-wrap"><h2 className="text-sm font-semibold">Earlier backtests</h2><span className="text-[12px]" style={muted}>{chosen.length === 1 ? "Tick one more to compare" : "All kept. Tick two or three to compare"}</span></div>
    <div className="card !p-2">{shown.map((r) => <div key={r.id} data-testid={`run-${r.id}`} className="flex items-start gap-3 px-2 py-3 text-xs" style={{ borderBottom: "1px solid var(--border)", background: r.id === openId ? "var(--fill)" : undefined }}>
      <input type="checkbox" className="mt-0.5" aria-label={`Compare the backtest of ${dateTime(r.createdAt)}`} checked={picked.includes(r.id)} onChange={() => toggle(r.id)} style={{ accentColor: "var(--accent)" }} />
      <div className="min-w-0 flex-1"><p className="flex items-center gap-x-2 gap-y-1 flex-wrap"><b>{plainName(r.top?.name) || "No result"}</b><span className="mono">{pct(r.top?.cagr)} a year</span><SpyBadge ret={r.top?.cagr} spy={r.top?.spy} />{r.tracked && <Badge tone="accent">Watching</Badge>}{isOlder(r.createdAt) && <Badge tone="yellow">Older method, too high</Badge>}</p>
        <p className="text-[12px] mt-1" style={muted}>{dateTime(r.createdAt)} · {settingsText(r.settings)}</p></div>
      {r.id === openId ? <span style={muted}>Open above</span> : <button className="btn-outline text-xs" data-testid={`open-run-${r.id}`} onClick={() => onOpen(r.id)}>Open</button>}</div>)}</div>
    {runs.length > 6 && <button className="text-xs underline" style={muted} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${runs.length}`}</button>}
    {chosen.length > 1 && <Compare runs={chosen} />}
  </section>;
}
