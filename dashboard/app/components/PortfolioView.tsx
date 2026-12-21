"use client";

import { useCallback, useEffect, useState } from "react";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { api } from "@/lib/engine";
import { Spinner, WeightsBars, PALETTE, signColor } from "./ui";

const pct = (x: unknown, d = 1) => (typeof x === "number" && Number.isFinite(x) ? `${(x * 100).toFixed(d)}%` : "—");

export default function PortfolioView() {
  const [target, setTarget] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [approving, setApproving] = useState(false);
  const [optimizing, setOptimizing] = useState(false);
  const [risk, setRisk] = useState(5);
  const [showImport, setShowImport] = useState(false);
  const [importJson, setImportJson] = useState("");
  const [importErr, setImportErr] = useState("");
  const [strategies, setStrategies] = useState<any[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      let d = await api("target/active");
      if (!d?.weights) d = await api("target/latest");
      if (d) { setTarget(d); if (d.riskLevel) setRisk(d.riskLevel); }
    } catch {}
    try {
      const s = await api("strategies");
      setStrategies(Array.isArray(s) ? s : s?.strategies ?? []);
    } catch {}
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const approve = async () => {
    if (!target?.id) return;
    setApproving(true);
    try { await api(`target/${target.id}/approve`, { method: "POST" }); await load(); } catch {}
    setApproving(false);
  };

  const optimize = async () => {
    setOptimizing(true);
    try { await api("optimize", { method: "POST", body: { riskLevel: risk } }); await load(); } catch {}
    setOptimizing(false);
  };

  const handleImport = async () => {
    setImportErr("");
    try {
      const parsed = JSON.parse(importJson);
      await api("strategies", { method: "POST", body: parsed });
      setShowImport(false); setImportJson(""); load();
    } catch (e: any) { setImportErr(e.message ?? "Invalid JSON"); }
  };

  if (loading) return <div className="flex justify-center py-20"><Spinner size={24} /></div>;

  const w = target?.weights ?? {};
  const entries = Object.entries(w).filter(([, v]) => typeof v === "number" && (v as number) > 0.005).sort((a, b) => (b[1] as number) - (a[1] as number));
  const pie = entries.map(([name, value]) => ({ name, value: Math.round((value as number) * 1000) / 10 }));
  const m = target?.metrics ?? target?.explain?.metrics ?? {};
  const approved = target?.status === "approved" || target?.status === "active";
  const families = [...new Set(strategies.map((s: any) => s.family))];

  return (
    <div className="space-y-4 fade-in">
      {/* Top action bar */}
      <div className="flex items-center gap-2 flex-wrap">
        <div className="flex items-center gap-2 mr-auto">
          <span className="text-lg font-extrabold">Proposed Portfolio</span>
          {target?.strategy && <span className="text-[10px] px-2 py-0.5 rounded-full" style={{ background: "var(--accent-glow)", color: "var(--accent-light)" }}>{target.strategy}</span>}
        </div>
        <button onClick={() => setShowImport(true)} className="btn-outline text-[11px] px-3 py-1">+ Import</button>
        <button onClick={optimize} disabled={optimizing} className="btn-primary text-[11px] px-3 py-1">
          {optimizing ? <Spinner size={11} /> : "Optimize"}
        </button>
      </div>

      {/* Metrics row - compact */}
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

      {/* Risk + Approve */}
      <div className="card flex items-center gap-4 flex-wrap">
        <div className="flex items-center gap-2 flex-1 min-w-[200px]">
          <span className="text-[10px] font-semibold" style={{ color: "var(--text-muted)" }}>Risk</span>
          <input type="range" min={1} max={10} value={risk} onChange={(e) => setRisk(+e.target.value)}
            className="flex-1 h-1 rounded-full appearance-none cursor-pointer"
            style={{ background: `linear-gradient(to right, var(--green), var(--accent), var(--red))` }} />
          <span className="text-sm font-bold mono w-6 text-center" style={{ color: "var(--accent-light)" }}>{risk}</span>
        </div>
        <button onClick={approve} disabled={approving || approved}
          className="btn-primary px-5 py-2 text-xs whitespace-nowrap disabled:opacity-40"
          style={approved ? { background: "var(--green)", boxShadow: "none" } : {}}>
          {approving ? <Spinner size={12} /> : approved ? "Approved" : "Approve"}
        </button>
      </div>

      {/* Strategy families - compact chips */}
      {families.length > 0 && (
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>{strategies.length} strategies:</span>
          {families.map((f) => (
            <span key={f as string} className="text-[10px] px-2 py-0.5 rounded-full" style={{ background: "rgba(255,255,255,0.05)", color: "var(--text-secondary)" }}>
              {(f as string).replace(/_/g, " ")}
            </span>
          ))}
        </div>
      )}

      {/* Import Modal */}
      {showImport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)" }}>
          <div className="card w-full max-w-md" style={{ background: "var(--bg-card)" }}>
            <div className="flex items-center justify-between mb-3">
              <span className="text-sm font-bold">Import Strategy</span>
              <button onClick={() => { setShowImport(false); setImportErr(""); }} className="text-xs" style={{ color: "var(--text-muted)" }}>X</button>
            </div>
            <textarea value={importJson} onChange={(e) => setImportJson(e.target.value)}
              placeholder='{"family":"momentum","label":"My Strategy","params":{}}'
              rows={5} className="w-full rounded-lg text-xs mono p-3 mb-2"
              style={{ background: "rgba(0,0,0,0.3)", border: "1px solid var(--border)", color: "var(--text)", resize: "vertical" }} />
            {importErr && <p className="text-[10px] mb-2" style={{ color: "var(--red)" }}>{importErr}</p>}
            <button onClick={handleImport} className="btn-primary w-full py-2 text-xs">Import</button>
          </div>
        </div>
      )}
    </div>
  );
}
