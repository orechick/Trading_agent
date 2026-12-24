"use client";

import { useState } from "react";
import { Empty, ErrorBox, inputStyle, muted, Note, Section, Spinner } from "./ui";

/** Ask for a briefing on one symbol: live Google Search when available, otherwise the system's own stored prices and headlines. */
export default function SymbolBrief() {
  const [symbol, setSymbol] = useState("");
  const [res, setRes] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ask = async (s = symbol) => {
    const t = s.trim().toUpperCase();
    if (!t) return;
    setBusy(true); setError(null); setRes(null);
    try {
      const r = await fetch(`/api/google-finance?ticker=${encodeURIComponent(t)}`, { cache: "no-store" });
      const data = await r.json();
      if (data?.error) setError(String(data.error)); else setRes(data);
    } catch { setError("Could not reach the server."); }
    setBusy(false);
  };

  const sources = Array.isArray(res?.sources) ? res.sources.filter((s: any) => s?.uri) : [];
  return (
    <Section title="Symbol briefing" subtitle="Latest price, news and sentiment for one symbol. Uses live Google Search through Gemini; if search is unavailable it answers from the prices and headlines this system has stored, and says so.">
      <div className="flex items-end gap-2 flex-wrap">
        <div><label className="stat-label" htmlFor="brief-symbol">Symbol</label><br />
          <input id="brief-symbol" value={symbol} onChange={(e) => setSymbol(e.target.value)} onKeyDown={(e) => e.key === "Enter" && ask()} placeholder="NVDA" style={{ ...inputStyle, width: 120 }} className="mono mt-1" /></div>
        <button onClick={() => ask()} disabled={busy || !symbol.trim()} className="btn-primary flex items-center gap-2" data-testid="brief-btn" style={busy || !symbol.trim() ? { opacity: 0.6 } : undefined}>{busy ? <><Spinner /> Looking…</> : "Get briefing"}</button>
        {["SPY", "NVDA", "AAPL", "GLD"].map((s) => <button key={s} onClick={() => { setSymbol(s); ask(s); }} className="btn-outline text-[12px]">{s}</button>)}
      </div>
      <div className="mt-4 space-y-3" data-testid="brief-result">
        <ErrorBox error={error} />
        {res?.note && <Note tone="warn">{res.note}</Note>}
        {res ? (
          <>
            <div className="text-xs leading-relaxed whitespace-pre-wrap" style={{ color: "var(--text-secondary)", wordBreak: "break-word" }}>{res.answer}</div>
            {sources.length > 0 && (
              <div className="text-[12px] space-y-1">
                <p className="stat-label">Sources</p>
                {sources.slice(0, 8).map((s: any, i: number) => <a key={i} href={s.uri} target="_blank" rel="noreferrer" className="block underline" style={{ color: "var(--accent-light)" }}>{s.title || s.uri}</a>)}
              </div>
            )}
          </>
        ) : !busy && !error ? <Empty>Enter a symbol from the universe, or pick one above.</Empty> : null}
        {res && <p className="text-[11px]" style={muted}>{res.mode === "search" ? "Answered with live Google Search." : res.mode === "stored" ? "Answered from stored data." : ""}</p>}
      </div>
    </Section>
  );
}
