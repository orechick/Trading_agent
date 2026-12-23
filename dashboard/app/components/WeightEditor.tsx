"use client";

import { useEffect, useState } from "react";
import { api, arr, errMsg } from "@/lib/engine";
import { ErrorBox, inputStyle, muted, Spinner } from "./ui";
import { Modal, Sym, useSymbols } from "./SymbolSheet";

/** Build a new mix or change an existing one. Saving an edited system portfolio creates your own copy. */
export default function WeightEditor({ title, name: name0, weights, parentId, onClose, onSaved, onSubmit }: { title: string; name?: string; weights: Record<string, number>; parentId?: number; onClose: () => void; onSaved?: (id: number) => void; onSubmit?: (b: { name?: string; weights: Record<string, number> }) => Promise<void> }) {
  const [name, setName] = useState(name0 ?? "");
  const [rows, setRows] = useState<{ s: string; w: string }[]>(() => Object.entries(weights).sort((a, b) => b[1] - a[1]).map(([s, w]) => ({ s, w: (w * 100).toFixed(1) })));
  const [query, setQuery] = useState(""), [hits, setHits] = useState<any[]>([]), [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const { stars } = useSymbols();
  useEffect(() => {
    if (query.trim().length < 1) { setHits([]); return; }
    const t = setTimeout(() => api(`market/browse?limit=6&q=${encodeURIComponent(query.trim())}`).then((d) => setHits(arr(d?.stocks))).catch((e) => setErr(errMsg(e))), 200);
    return () => clearTimeout(t);
  }, [query]);
  const total = rows.reduce((a, r) => a + (Number(r.w) || 0), 0);
  const add = (list: string[]) => { setRows((p) => [...p, ...list.filter((s) => !p.some((r) => r.s === s)).map((s) => ({ s, w: p.length ? "5" : "10" }))]); setQuery(""); };
  const save = async () => {
    setBusy(true); setErr(null);
    const b = { name: name.trim() || undefined, weights: Object.fromEntries(rows.map((r) => [r.s, Number(r.w) || 0])) };
    try { if (onSubmit) await onSubmit(b); else onSaved?.((await api("portfolios", { body: { ...b, parentId } })).id); }
    catch (e) { setErr(errMsg(e)); setBusy(false); }
  };
  const newStars = stars.filter((s) => !rows.some((r) => r.s === s));
  return (
    <Modal title={title} onClose={onClose}>
      <div className="space-y-3" data-testid="editor">
        <input aria-label="Portfolio name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Name" style={{ ...inputStyle, width: "100%" }} />
        <div className="relative">
          <input aria-label="Add security" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Add a stock or fund…" style={{ ...inputStyle, width: "100%" }} />
          {hits.length > 0 && <div className="absolute z-10 left-0 right-0 mt-1 rounded-lg overflow-hidden" style={{ background: "var(--bg-subtle)", border: "1px solid var(--border-hover)" }}>
            {hits.map((h) => <button key={h.symbol} data-testid={`add-${h.symbol}`} onClick={() => add([h.symbol])} className="w-full text-left px-3 py-2 text-xs hover:bg-white/5"><b className="mono">{h.symbol}</b> <span style={muted}>{h.name}</span></button>)}
          </div>}
        </div>
        {newStars.length > 0 && <button onClick={() => add(newStars)} className="text-xs underline" style={{ color: "var(--accent-light)" }}>★ Add starred ({newStars.length})</button>}
        <div className="space-y-1.5 max-h-72 overflow-y-auto">
          {rows.map((r, i) => (
            <div key={r.s} className="flex items-center gap-2 text-xs">
              <Sym s={r.s} className="w-24" />
              <input aria-label={`${r.s} slider`} type="range" min={0} max={60} step={0.5} value={Number(r.w) || 0} onChange={(e) => setRows((p) => p.map((x, j) => (j === i ? { ...x, w: e.target.value } : x)))} className="flex-1" style={{ accentColor: "var(--accent)" }} />
              <input aria-label={`${r.s} weight`} type="number" min={0} max={100} step={0.5} value={r.w} onChange={(e) => setRows((p) => p.map((x, j) => (j === i ? { ...x, w: e.target.value } : x)))} className="mono text-right" style={{ ...inputStyle, width: 72 }} />
              <button aria-label={`Remove ${r.s}`} onClick={() => setRows((p) => p.filter((_, j) => j !== i))} className="px-1" style={muted}>✕</button>
            </div>
          ))}
        </div>
        <ErrorBox error={err} />
        <div className="flex items-center gap-3">
          <span className="text-xs mono" style={{ color: Math.abs(total - 100) < 0.6 ? "var(--green)" : "var(--yellow)" }}>{total.toFixed(1)}%{Math.abs(total - 100) < 0.6 ? "" : " → scaled to 100%"}</span>
          <button onClick={save} disabled={busy || total <= 0} data-testid="editor-save" className="btn-primary text-xs ml-auto" style={busy || total <= 0 ? { opacity: 0.5 } : undefined}>{busy ? <Spinner /> : "Save"}</button>
        </div>
      </div>
    </Modal>
  );
}
