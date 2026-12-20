"use client";

import { useCallback, useEffect, useState } from "react";
import { api, arr, dateTime, errMsg, num } from "@/lib/engine";
import { Badge, Empty, ErrorBox, muted, Note, rowBorder, Section, signColor, Spinner, Stat, Table, Td, Th } from "./ui";

/** Research → signals → portfolio: what the internet says about each asset and how much it is allowed to move the weights. */
export default function SignalsPanel() {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [collecting, setCollecting] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [items, setItems] = useState<any[] | null>(null);
  const [itemsErr, setItemsErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try { setData(await api("signals")); } catch (e) { setError(errMsg(e)); }
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  const collect = async () => {
    setCollecting(true); setMsg(null); setError(null);
    try {
      const r = await api("signals/collect", { method: "POST", body: {} });
      setMsg(`Fetched ${num(r?.fetched, 0)} items, stored ${num(r?.stored, 0)} new (${num(r?.llmScored, 0)} scored by the LLM, the rest by the source's own tag or a keyword lexicon).`);
      await load();
    } catch (e) { setError(errMsg(e)); }
    setCollecting(false);
  };

  const toggle = async (symbol: string) => {
    if (open === symbol) { setOpen(null); return; }
    setOpen(symbol); setItems(null); setItemsErr(null);
    try { setItems(arr((await api(`signals/${encodeURIComponent(symbol)}`))?.items)); } catch (e) { setItemsErr(errMsg(e)); }
  };

  const views = arr<any>(data?.views);
  const sources = arr<any>(data?.sources);
  const weights = (data?.sourceWeights && typeof data.sourceWeights === "object" ? data.sourceWeights : {}) as Record<string, number>;

  return (
    <Section title="Signals → portfolio" subtitle="How news and social chatter reach the model. Each item about an asset gets a score from −1 (bearish) to +1 (bullish) and a confidence."
      right={<button onClick={collect} disabled={collecting} className="btn-outline flex items-center gap-2" style={collecting ? { opacity: 0.6 } : undefined}>{collecting ? <><Spinner /> Collecting…</> : "Collect now"}</button>}>
      <ErrorBox error={error} onRetry={load} />
      {msg && <div className="mb-3"><Note>{msg}</Note></div>}
      <Note>
        <b>The formula.</b> For each asset: view = Σ (score × confidence × source weight × recency decay) ÷ (Σ weights + 2). Recency halves every 3 days; the “+2” shrinks assets with only a few mentions toward zero, so one headline is not conviction.
        The view then tilts the part of the portfolio outside bonds: weight × (1 + strength × view), limited to <b>±5 percentage points per asset</b>, with the overall risk level unchanged.
        Strength starts at 0.5 and the learning loop raises or lowers it depending on whether the tilted portfolio actually beat the untilted one.
      </Note>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 my-4">
        <Stat label="Tilt strength" value={num(data?.tiltStrength)} hint="0 = ignore sentiment" />
        <Stat label="Assets with a view" value={num(views.length, 0)} hint="last 14 days" />
        <div className="col-span-2">
          <p className="stat-label">Source weights</p>
          <div className="flex flex-wrap gap-1.5 mt-1">{Object.entries(weights).map(([s, w]) => <Badge key={s}>{s} × {num(w, 1)}</Badge>)}{!Object.keys(weights).length && <span className="text-xs" style={muted}>—</span>}</div>
        </div>
      </div>

      {loading ? <div className="text-xs flex items-center gap-2" style={muted}><Spinner /> Loading signals…</div> : views.length ? (
        <div style={{ maxHeight: 520, overflowY: "auto" }}>
          <Table>
            <thead><tr style={rowBorder}><Th>Asset</Th><Th>View (−1 … +1)</Th><Th right>Items</Th><Th>By source</Th><Th>Strongest item</Th></tr></thead>
            <tbody>
              {views.map((v) => {
                const view = typeof v.view === "number" ? Math.max(-1, Math.min(1, v.view)) : 0;
                const top = arr<any>(v.top)[0];
                return [
                  <tr key={v.symbol} style={{ ...rowBorder, cursor: "pointer" }} onClick={() => toggle(v.symbol)}>
                    <Td mono color="var(--text)">{open === v.symbol ? "▾" : "▸"} {v.symbol}</Td>
                    <td className="px-2 py-2" style={{ minWidth: 190 }}>
                      <div className="flex items-center gap-2">
                        <div className="relative h-2 flex-1 rounded-full" style={{ background: "rgba(255,255,255,0.06)" }}>
                          <div className="absolute top-0 h-2 w-px" style={{ left: "50%", background: "var(--text-muted)" }} />
                          <div className="absolute top-0 h-2 rounded-full" style={{ left: view >= 0 ? "50%" : `${50 + view * 50}%`, width: `${Math.abs(view) * 50}%`, background: view >= 0 ? "var(--green)" : "var(--red)" }} />
                        </div>
                        <span className="mono text-xs w-12 text-right" style={{ color: signColor(v.view) }}>{view > 0 ? "+" : ""}{view.toFixed(2)}</span>
                      </div>
                    </td>
                    <Td right mono>{num(v.items, 0)}</Td>
                    <Td><div className="flex flex-wrap gap-1">{Object.entries((v.bySource ?? {}) as Record<string, any>).map(([s, b]) => <Badge key={s}>{s} {num(b?.items, 0)} · {typeof b?.avg === "number" ? (b.avg > 0 ? "+" : "") + b.avg.toFixed(2) : "—"}</Badge>)}</div></Td>
                    <Td>{top ? (top.url ? <a href={top.url} target="_blank" rel="noreferrer" className="underline" onClick={(e) => e.stopPropagation()}>{String(top.title).slice(0, 90)}</a> : String(top.title).slice(0, 90)) : "—"}</Td>
                  </tr>,
                  open === v.symbol && (
                    <tr key={`${v.symbol}-items`}><td colSpan={5} className="px-3 py-3" style={{ background: "rgba(255,255,255,0.02)" }}>
                      {itemsErr ? <ErrorBox error={itemsErr} /> : items == null ? <span className="text-xs" style={muted}><Spinner /> Loading items…</span> : !items.length ? <Empty>No stored items.</Empty> : (
                        <div className="space-y-1.5">
                          {items.slice(0, 25).map((it, i) => (
                            <div key={i} className="text-xs flex items-start gap-2">
                              <span className="mono w-12 shrink-0" style={{ color: signColor(it.score) }}>{typeof it.score === "number" ? (it.score > 0 ? "+" : "") + it.score.toFixed(2) : "—"}</span>
                              <span className="w-20 shrink-0" style={muted}>{it.source} · {num(it.confidence, 1)}</span>
                              <span className="flex-1" style={{ color: "var(--text-secondary)" }}>{it.url ? <a href={it.url} target="_blank" rel="noreferrer" className="underline">{String(it.title).slice(0, 160)}</a> : String(it.title).slice(0, 160)}</span>
                              <span className="shrink-0 mono" style={muted} title={`scored by ${it.model}`}>{dateTime(it.published)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </td></tr>
                  ),
                ];
              })}
            </tbody>
          </Table>
        </div>
      ) : !error && <Empty>No signals in the last 14 days. Press “Collect now”, or wait for the daily cycle.</Empty>}

      <p className="stat-label mt-5 mb-2">Source health (last collection)</p>
      {sources.length ? (
        <Table>
          <thead><tr style={rowBorder}><Th>Source</Th><Th>Status</Th><Th right>Items</Th><Th>Last run</Th><Th>Problem</Th></tr></thead>
          <tbody>{sources.map((s) => <tr key={s.source} style={rowBorder}><Td color="var(--text)">{s.source}</Td><Td><Badge tone={s.ok ? "green" : "red"}>{s.ok ? "ok" : "failed"}</Badge></Td><Td right mono>{num(s.items, 0)}</Td><Td>{dateTime(s.ts)}</Td><Td color={s.error ? "var(--yellow)" : undefined}>{s.error ?? "—"}</Td></tr>)}</tbody>
        </Table>
      ) : <p className="text-xs" style={muted}>No collection has run yet. Sources: Google News per asset, Reddit (5 investing subreddits), StockTwits, and Alpha Vantage news sentiment when its key is set. Facebook and Instagram are not used — they offer no public API for this and scraping them is not permitted.</p>}
    </Section>
  );
}
