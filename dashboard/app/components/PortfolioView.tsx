"use client";

import { useCallback, useEffect, useState } from "react";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { api } from "@/lib/engine";
import { Spinner, WeightsBars, PALETTE, signColor } from "./ui";

const pct = (x: unknown, d = 1) => (typeof x === "number" && Number.isFinite(x) ? `${(x * 100).toFixed(d)}%` : "—");

function FlowTip({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative inline-block">
      <button onClick={() => setOpen(!open)} className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold"
        style={{ background: "var(--accent-glow)", color: "var(--accent-light)" }}>i</button>
      {open && (
        <div className="absolute left-0 top-7 z-30 px-3 py-2 rounded-lg text-[11px] leading-relaxed w-72 shadow-lg"
          style={{ background: "var(--bg-card)", border: "1px solid var(--border)", color: "var(--text-secondary)" }}>{text}
          <button onClick={() => setOpen(false)} className="block mt-1 text-[10px]" style={{ color: "var(--accent-light)" }}>Got it</button>
        </div>
      )}
    </div>
  );
}

interface Props {
  selectedTargetId?: number | null;
  onBacktest?: (stratKey: string, risk: number) => void;
  onTrack?: () => void;
}

export default function PortfolioView({ selectedTargetId, onBacktest, onTrack }: Props) {
  const [target, setTarget] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [approving, setApproving] = useState(false);
  const [showCustom, setShowCustom] = useState(false);
  const [showDiff, setShowDiff] = useState(false);
  const [tracked, setTracked] = useState<any>(null);
  const [customWeights, setCustomWeights] = useState<Record<string, string>>({});
  const [customTicker, setCustomTicker] = useState("");
  const [customErr, setCustomErr] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      if (selectedTargetId) {
        const hist = await api("target/history");
        const found = (hist?.targets ?? []).find((t: any) => t.id === selectedTargetId);
        if (found) { setTarget(found); setLoading(false); return; }
      }
      let d = await api("target/active");
      if (!d?.weights) d = await api("target/latest");
      if (d) setTarget(d);
      try { const p = await api("paper"); if (p?.weights) setTracked(p); } catch {}
    } catch {}
    setLoading(false);
  }, [selectedTargetId]);

  useEffect(() => { load(); }, [load]);

  const approve = async () => {
    if (!target?.id) return;
    setApproving(true);
    try {
      await api(`target/${target.id}/approve`, { method: "POST" });
      await load();
      onTrack?.();
    } catch {}
    setApproving(false);
  };

  const submitCustom = async () => {
    setCustomErr("");
    const w: Record<string, number> = {};
    let total = 0;
    for (const [k, v] of Object.entries(customWeights)) {
      const n = parseFloat(v);
      if (isNaN(n) || n <= 0) continue;
      w[k] = n / 100;
      total += n;
    }
    if (total < 90 || total > 110) { setCustomErr(`Weights sum to ${total.toFixed(1)}%, need ~100%`); return; }
    try {
      const d = await api("optimize", { method: "POST", body: { riskLevel: 5, customWeights: w } });
      if (d?.target) setTarget(d.target);
      setShowCustom(false);
    } catch (e: any) { setCustomErr(e.message ?? "Failed"); }
  };

  const addTicker = () => {
    const t = customTicker.trim().toUpperCase();
    if (t && !(t in customWeights)) {
      setCustomWeights((prev) => ({ ...prev, [t]: "" }));
      setCustomTicker("");
    }
  };

  if (loading) return <div className="flex justify-center py-20"><Spinner size={24} /></div>;

  const w = target?.weights ?? {};
  const entries = Object.entries(w).filter(([, v]) => typeof v === "number" && (v as number) > 0.005).sort((a, b) => (b[1] as number) - (a[1] as number));
  const pie = entries.map(([name, value]) => ({ name, value: Math.round((value as number) * 1000) / 10 }));
  const m = target?.metrics ?? target?.explain?.metrics ?? {};
  const approved = target?.status === "approved" || target?.status === "active";
  const stratName = target?.strategy_name ?? target?.strategy ?? target?.strategyKey ?? "—";

  return (
    <div className="space-y-4 fade-in">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-lg font-extrabold">Portfolio</span>
        <FlowTip text="Review the selected portfolio from the optimizer. Approve it to start paper tracking, or build your own custom allocation." />
        {stratName !== "—" && <span className="text-[10px] px-2 py-0.5 rounded-full" style={{ background: "var(--accent-glow)", color: "var(--accent-light)" }}>{stratName}</span>}
        <div className="ml-auto flex gap-2">
          {tracked?.weights && (
            <button onClick={() => { setShowDiff(!showDiff); setShowCustom(false); }} className="btn-outline text-[11px] px-3 py-1">
              {showDiff ? "Hide Diff" : "Diff"}
            </button>
          )}
          <button onClick={() => { setShowCustom(!showCustom); setShowDiff(false); }} className="btn-outline text-[11px] px-3 py-1">
            {showCustom ? "Cancel" : "Custom"}
          </button>
        </div>
      </div>

      {/* Metrics row */}
      <div className="grid grid-cols-4 gap-2">
        {[
          { l: "CAGR", v: pct(m.cagr), c: signColor(m.cagr) },
          { l: "Sharpe", v: typeof m.sharpe === "number" ? m.sharpe.toFixed(2) : "—", c: "var(--accent-light)" },
          { l: "Vol", v: pct(m.vol), c: "var(--yellow)" },
          { l: "Max DD", v: pct(m.maxDrawdown), c: "var(--red)" },
        ].map((s) => (
          <div key={s.l} className="card text-center !py-3 !px-2">
            <p className="text-[9px] uppercase tracking-wider mb-0.5" style={{ color: "var(--text-muted)" }}>{s.l}</p>
            <p className="text-base font-extrabold mono" style={{ color: s.c }}>{s.v}</p>
          </div>
        ))}
      </div>

      {/* Chart + Weights */}
      {!showCustom && (
        <div className="grid md:grid-cols-2 gap-3">
          <div className="card flex flex-col items-center justify-center !py-5">
            {pie.length > 0 ? (
              <ResponsiveContainer width="100%" height={220}>
                <PieChart>
                  <Pie data={pie} cx="50%" cy="50%" innerRadius={62} outerRadius={96} dataKey="value" paddingAngle={1} stroke="none">
                    {pie.map((_, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} />)}
                  </Pie>
                  <Tooltip contentStyle={{ background: "#14161f", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 8, fontSize: 11, color: "#e5e7eb" }}
                    formatter={(v: number) => `${v.toFixed(1)}%`} />
                </PieChart>
              </ResponsiveContainer>
            ) : <p className="text-xs" style={{ color: "var(--text-muted)" }}>No allocation yet</p>}
            <p className="text-[9px] mt-1" style={{ color: "var(--text-muted)" }}>{entries.length} assets</p>
          </div>
          <div className="card overflow-y-auto" style={{ maxHeight: 320 }}>
            <WeightsBars weights={w} />
          </div>
        </div>
      )}

      {/* Custom builder */}
      {showCustom && (
        <div className="card space-y-3">
          <p className="text-sm font-bold">Build Custom Portfolio</p>
          <div className="flex gap-2">
            <input type="text" value={customTicker} onChange={(e) => setCustomTicker(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addTicker()}
              placeholder="Add ticker (e.g. AAPL)" className="flex-1 rounded-lg text-xs px-3 py-2"
              style={{ background: "rgba(0,0,0,0.3)", border: "1px solid var(--border)", color: "var(--text)" }} />
            <button onClick={addTicker} className="btn-primary text-xs px-3">Add</button>
          </div>
          {Object.keys(customWeights).length > 0 && (
            <div className="space-y-1.5 max-h-[200px] overflow-y-auto">
              {Object.entries(customWeights).map(([ticker, val]) => (
                <div key={ticker} className="flex items-center gap-2">
                  <span className="text-xs mono font-semibold w-16">{ticker}</span>
                  <input type="number" value={val} onChange={(e) => setCustomWeights((p) => ({ ...p, [ticker]: e.target.value }))}
                    placeholder="%" min={0} max={100} step={0.5}
                    className="flex-1 rounded-lg text-xs px-2 py-1.5 mono"
                    style={{ background: "rgba(0,0,0,0.3)", border: "1px solid var(--border)", color: "var(--text)" }} />
                  <button onClick={() => setCustomWeights((p) => { const n = { ...p }; delete n[ticker]; return n; })}
                    className="text-[10px] px-1" style={{ color: "var(--red)" }}>x</button>
                </div>
              ))}
            </div>
          )}
          {customErr && <p className="text-[10px]" style={{ color: "var(--red)" }}>{customErr}</p>}
          <button onClick={submitCustom} disabled={Object.keys(customWeights).length === 0}
            className="btn-primary w-full py-2 text-xs disabled:opacity-40">Evaluate Custom Portfolio</button>
        </div>
      )}

      {/* Diff view */}
      {showDiff && tracked?.weights && (
        <div className="card space-y-2">
          <p className="text-sm font-bold">Portfolio Diff <span className="text-[10px] font-normal" style={{ color: "var(--text-muted)" }}>tracked vs proposed</span></p>
          <div className="space-y-1 max-h-[260px] overflow-y-auto">
            {(() => {
              const tW = tracked.weights as Record<string, number>;
              const pW = w as Record<string, number>;
              const allT = new Set([...Object.keys(tW), ...Object.keys(pW)]);
              return [...allT].sort().map(ticker => {
                const old = (tW[ticker] ?? 0) * 100;
                const nw = (pW[ticker] ?? 0) * 100;
                const delta = nw - old;
                if (Math.abs(delta) < 0.1 && old < 0.5) return null;
                return (
                  <div key={ticker} className="flex items-center gap-2 text-[11px]">
                    <span className="mono font-semibold w-16">{ticker}</span>
                    <span className="mono w-14 text-right" style={{ color: "var(--text-muted)" }}>{old.toFixed(1)}%</span>
                    <span style={{ color: delta > 0 ? "var(--green)" : delta < 0 ? "var(--red)" : "var(--text-muted)" }}>
                      {delta > 0 ? "\u2192 +" : delta < 0 ? "\u2192 " : "\u2192 "}{delta.toFixed(1)}%
                    </span>
                    <span className="mono font-bold">{nw.toFixed(1)}%</span>
                  </div>
                );
              }).filter(Boolean);
            })()}
          </div>
        </div>
      )}

      {/* Actions */}
      <div className="flex gap-2 flex-wrap">
        {target?.strategyKey && onBacktest && (
          <button onClick={() => onBacktest(target.strategyKey, target.riskLevel ?? 5)}
            className="btn-outline text-[11px] px-4 py-2 flex-1">Backtest This</button>
        )}
        <button onClick={approve} disabled={approving || approved}
          className="btn-primary px-5 py-2 text-xs flex-1 disabled:opacity-40"
          style={approved ? { background: "var(--green)", boxShadow: "none" } : {}}>
          {approving ? <Spinner size={12} /> : approved ? "Approved & Tracking" : "Approve & Track"}
        </button>
      </div>

      {!target && (
        <div className="text-center py-10">
          <p className="text-xs" style={{ color: "var(--text-muted)" }}>Run the optimizer to get portfolio candidates</p>
        </div>
      )}
    </div>
  );
}
