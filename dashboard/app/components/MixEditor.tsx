"use client";

import { useEffect, useState } from "react";
import { api, arr, dateStr, errMsg, num, pct } from "@/lib/engine";
import { Empty, EquityChart, ErrorBox, inputStyle, muted, PALETTE, rowBorder, Table, Td, Th } from "./ui";
import { Sym, useSymbols } from "./SymbolSheet";

export type Rows = { s: string; w: string }[];
export const toRows = (w: Record<string, number>): Rows => Object.entries(w).sort((a, b) => b[1] - a[1]).map(([s, x]) => ({ s, w: String(Math.round(x * 1000) / 10) }));
export const fromRows = (rows: Rows) => Object.fromEntries(rows.map((r) => [r.s, Number(r.w) || 0]));
export const totalOf = (rows: Rows) => rows.reduce((a, r) => a + (Number(r.w) || 0), 0);

/** A list of securities and how much of each. */
export default function MixEditor({ rows, setRows }: { rows: Rows; setRows: (r: Rows) => void }) {
  const [query, setQuery] = useState(""), [hits, setHits] = useState<any[]>([]), [err, setErr] = useState<string | null>(null), { stars } = useSymbols(), total = totalOf(rows);
  useEffect(() => {
    if (!query.trim()) { setHits([]); return; }
    const t = setTimeout(() => api(`market/browse?limit=6&q=${encodeURIComponent(query.trim())}`).then((d) => setHits(arr(d?.stocks))).catch((e) => setErr(errMsg(e))), 200);
    return () => clearTimeout(t);
  }, [query]);
  const add = (list: string[]) => { setRows([...rows, ...list.filter((s) => !rows.some((r) => r.s === s)).map((s) => ({ s, w: rows.length ? "5" : "10" }))]); setQuery(""); };
  const put = (i: number, w: string) => setRows(rows.map((x, j) => (j === i ? { ...x, w } : x))), left = stars.filter((s) => !rows.some((r) => r.s === s));
  return <div className="space-y-3">
    <div className="relative"><input aria-label="Add security" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Add a stock or fund" style={{ ...inputStyle, width: "100%" }} />
      {hits.length > 0 && <div className="absolute z-10 left-0 right-0 mt-1 rounded-xl overflow-hidden" style={{ background: "var(--bg-subtle)", border: "1px solid var(--border-hover)" }}>{hits.map((h) => <button key={h.symbol} type="button" data-testid={`add-${h.symbol}`} onClick={() => add([h.symbol])} className="w-full text-left px-3 py-2 text-xs hover-fill"><b className="mono">{h.symbol}</b> <span style={muted}>{h.name}</span></button>)}</div>}</div>
    {left.length > 0 && <button type="button" onClick={() => add(left)} className="text-xs underline" style={{ color: "var(--accent-light)" }}>★ Add starred ({left.length})</button>}
    <ErrorBox error={err} />
    {rows.length === 0 ? <Empty>Search for a stock or a fund to begin.</Empty> : <div className="space-y-1.5 max-h-80 overflow-y-auto">{rows.map((r, i) => <div key={r.s} className="flex items-center gap-2 text-xs"><Sym s={r.s} className="w-24 shrink-0" />
      <input aria-label={`${r.s} slider`} type="range" min={0} max={100} step={0.5} value={Number(r.w) || 0} onChange={(e) => put(i, e.target.value)} className="slider flex-1 min-w-0" style={{ "--v": `${Math.max(0, Math.min(100, Number(r.w) || 0))}%` } as React.CSSProperties} />
      <input aria-label={`${r.s} weight`} type="number" min={0} max={100} step={0.5} value={r.w} onChange={(e) => put(i, e.target.value)} className="mono text-right" style={{ ...inputStyle, width: 72 }} /><button type="button" aria-label={`Remove ${r.s}`} onClick={() => setRows(rows.filter((_, j) => j !== i))} className="px-1" style={muted}>✕</button></div>)}</div>}
    {rows.length > 0 && <p className="text-xs mono" data-testid="mix-total" style={{ color: Math.abs(total - 100) < 0.6 ? "var(--green)" : "var(--yellow)" }}>{total.toFixed(1)}%{Math.abs(total - 100) < 0.6 ? "" : " (will be scaled to 100%)"}</p>}
  </div>;
}

/** A second opinion on a mix, without saving anything. */
export function CheckResult({ c, onFix }: { c: any; onFix?: () => void }) {
  const cols = [["This mix", c.mix], ["SPY", c.spy], ...(c.same ? [["SPY and bonds, same risk", c.same]] : []), ...(c.autopilot ? [["Autopilot", c.autopilot]] : [])] as [string, any][];
  return <div className="space-y-4 text-xs" data-testid="check-result">
    <div className="space-y-1.5">{arr(c.findings).map((f: any) => <p key={f.text} className="flex gap-2"><span aria-hidden="true" style={{ color: f.level === "good" ? "var(--green)" : "var(--yellow)" }}>{f.level === "good" ? "✓" : "!"}</span><span>{f.text}</span></p>)}</div>
    {c.fixed && onFix && <button className="btn-outline text-xs" data-testid="fix-mix" onClick={onFix}>Fit it to my rules</button>}
    {arr(c.lines).length > 1 && <EquityChart height={230} series={[{ name: "This mix", color: PALETTE[0], points: c.lines.map((x: any) => ({ date: x.date, value: x.mix })) }, { name: "SPY", color: "var(--context)", points: c.lines.filter((x: any) => x.spy != null).map((x: any) => ({ date: x.date, value: x.spy })) }, ...(c.autopilot ? [{ name: "Autopilot’s weights", color: PALETTE[2], points: c.lines.filter((x: any) => x.autopilot != null).map((x: any) => ({ date: x.date, value: x.autopilot })) }] : [])]} />}
    <Table><thead><tr style={rowBorder}><Th />{cols.map(([n]) => <Th key={n} right>{n}</Th>)}</tr></thead><tbody>{([["Return / year", (m: any) => pct(m?.cagr)], ["Worst drop", (m: any) => pct(m?.maxDrawdown)], ["Volatility", (m: any) => pct(m?.vol)], ["Sharpe", (m: any) => num(m?.sharpe)]] as const).map(([l, f]) => <tr key={l} style={rowBorder}><Td>{l}</Td>{cols.map(([n, m]) => <Td key={n} right mono color="var(--text)">{f(m)}</Td>)}</tr>)}</tbody></Table>
    <p style={muted}>Today’s weights from {dateStr(c.from)} to {dateStr(c.to)}{c.shortBecause ? `, as far back as ${c.shortBecause} goes` : ""}. It flatters any mix chosen after seeing that past.{c.correlation != null ? ` Correlation with Autopilot: ${num(c.correlation)}, where 1 means they rise and fall together.` : ""}</p>
    <p style={muted}>{[["US", c.regions?.us], ["Israel", c.regions?.il], ["rest of world", c.regions?.world]].filter(([, x]) => (x as number) > 0.005).map(([n, x]) => `${n} ${pct(x, 0)}`).join(" · ")}{arr(c.sectors).length ? ` · mostly ${c.sectors.slice(0, 3).map((x: any) => `${x.name} ${pct(x.weight, 0)}`).join(", ")}` : ""}</p>
  </div>;
}
