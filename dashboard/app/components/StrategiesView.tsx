"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/engine";
import { Spinner, Badge } from "./ui";

const TYPE_COLORS: Record<string, string> = {
  ml_ridge: "var(--cyan)", momentum: "var(--yellow)", trend: "var(--green)", risk_parity: "var(--accent)",
  min_variance: "#8b5cf6", dual_momentum: "#f97316", blend: "#ec4899", equal_weight: "#64748b",
  fixed_mix: "#64748b", inverse_vol: "#14b8a6", max_utility: "#3b82f6",
};

interface Strategy {
  id: string;
  family: string;
  label?: string;
  enabled?: boolean;
  riskLevel?: number;
  params?: Record<string, unknown>;
}

export default function StrategiesView() {
  const [strategies, setStrategies] = useState<Strategy[]>([]);
  const [loading, setLoading] = useState(true);
  const [optimizing, setOptimizing] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [importJson, setImportJson] = useState("");
  const [importErr, setImportErr] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api("strategies");
      if (Array.isArray(data)) setStrategies(data);
      else if (data?.strategies) setStrategies(data.strategies);
    } catch {}
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const runOptimize = async () => {
    setOptimizing(true);
    try { await api("optimize", { method: "POST" }); } catch {}
    setOptimizing(false);
  };

  const handleImport = async () => {
    setImportErr("");
    try {
      const parsed = JSON.parse(importJson);
      await api("strategies", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(parsed) });
      setShowImport(false);
      setImportJson("");
      load();
    } catch (e: any) {
      setImportErr(e.message ?? "Invalid JSON");
    }
  };

  const families = Array.from(new Set(strategies.map((s) => s.family)));

  if (loading) return <div className="flex justify-center py-20"><Spinner size={24} /></div>;

  return (
    <div className="space-y-5 fade-in">
      {/* Top bar */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3">
          <span className="text-2xl font-extrabold mono">{strategies.length}</span>
          <span className="text-xs" style={{ color: "var(--text-muted)" }}>strategies</span>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => setShowImport(true)} className="btn-outline text-xs px-3 py-1.5">+ Import</button>
          <button onClick={runOptimize} disabled={optimizing} className="btn-primary text-xs px-4 py-1.5">
            {optimizing ? <><Spinner size={12} /> Running...</> : "Run Optimization"}
          </button>
        </div>
      </div>

      {/* Strategy grid grouped by family */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {families.map((fam) => {
          const items = strategies.filter((s) => s.family === fam);
          const isML = fam === "ml_ridge";
          return (
            <div key={fam} className="card group" style={isML ? { borderColor: "rgba(6, 182, 212, 0.3)" } : {}}>
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <div className="w-2.5 h-2.5 rounded-full" style={{ background: TYPE_COLORS[fam] ?? "var(--text-muted)" }} />
                  <span className="text-xs font-bold">{fam.replace(/_/g, " ")}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  {isML && <Badge tone="accent">ML</Badge>}
                  <span className="text-[10px] mono" style={{ color: "var(--text-muted)" }}>{items.length}</span>
                </div>
              </div>
              <div className="space-y-1">
                {items.slice(0, 4).map((s) => (
                  <div key={s.id} className="flex items-center justify-between py-1 text-[11px]"
                    style={{ borderBottom: "1px solid var(--border)" }}>
                    <span className="truncate" style={{ color: "var(--text-secondary)", maxWidth: "70%" }}>
                      {s.label ?? s.id}
                    </span>
                    {s.riskLevel && (
                      <span className="mono text-[10px]" style={{ color: "var(--text-muted)" }}>R{s.riskLevel}</span>
                    )}
                  </div>
                ))}
                {items.length > 4 && (
                  <p className="text-[10px] pt-1" style={{ color: "var(--text-muted)" }}>+{items.length - 4} more</p>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Import Modal */}
      {showImport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)" }}>
          <div className="card w-full max-w-lg" style={{ background: "var(--bg-card)" }}>
            <div className="flex items-center justify-between mb-4">
              <span className="text-sm font-bold">Import Strategy</span>
              <button onClick={() => { setShowImport(false); setImportErr(""); }}
                className="text-xs" style={{ color: "var(--text-muted)" }}>Close</button>
            </div>
            <textarea value={importJson} onChange={(e) => setImportJson(e.target.value)}
              placeholder='{"family":"momentum","label":"My Strategy","params":{}}'
              rows={6} className="w-full rounded-xl text-xs mono p-3 mb-3"
              style={{ background: "rgba(0,0,0,0.3)", border: "1px solid var(--border)", color: "var(--text)", resize: "vertical" }} />
            {importErr && <p className="text-[11px] mb-2" style={{ color: "var(--red)" }}>{importErr}</p>}
            <button onClick={handleImport} className="btn-primary w-full py-2 text-xs">Import</button>
          </div>
        </div>
      )}
    </div>
  );
}
