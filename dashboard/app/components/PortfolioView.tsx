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
  const [riskLevel, setRiskLevel] = useState(5);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      let data = await api("target/active");
      if (!data?.weights) data = await api("target/latest");
      if (data) {
        setTarget(data);
        if (data.riskLevel) setRiskLevel(data.riskLevel);
      }
    } catch {}
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const approve = async () => {
    if (!target?.id) return;
    setApproving(true);
    try {
      await api(`target/${target.id}/approve`, { method: "POST" });
      await load();
    } catch {}
    setApproving(false);
  };

  if (loading) return <div className="flex justify-center py-20"><Spinner size={24} /></div>;

  const weights = target?.weights ?? {};
  const entries = Object.entries(weights).filter(([, w]) => typeof w === "number" && (w as number) > 0.005).sort((a, b) => (b[1] as number) - (a[1] as number));
  const pieData = entries.map(([name, value]) => ({ name, value: Math.round((value as number) * 1000) / 10 }));
  const metrics = target?.metrics ?? target?.explain?.metrics ?? {};
  const isApproved = target?.status === "approved" || target?.status === "active";

  return (
    <div className="space-y-5 fade-in">
      {/* Stats row */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <MetricCard label="CAGR" value={pct(metrics.cagr)} color={signColor(metrics.cagr)} />
        <MetricCard label="Sharpe" value={typeof metrics.sharpe === "number" ? metrics.sharpe.toFixed(2) : "—"} />
        <MetricCard label="Volatility" value={pct(metrics.vol)} />
        <MetricCard label="Max DD" value={pct(metrics.maxDrawdown)} color="var(--red)" />
      </div>

      {/* Donut + Weights */}
      <div className="grid md:grid-cols-2 gap-5">
        {/* Pie chart */}
        <div className="card flex flex-col items-center justify-center py-6">
          {pieData.length > 0 ? (
            <ResponsiveContainer width="100%" height={260}>
              <PieChart>
                <Pie data={pieData} cx="50%" cy="50%" innerRadius={70} outerRadius={110} dataKey="value" paddingAngle={1} stroke="none">
                  {pieData.map((_, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} />)}
                </Pie>
                <Tooltip contentStyle={{ background: "#14161f", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 8, fontSize: 12, color: "#e5e7eb" }}
                  formatter={(v: number) => `${v.toFixed(1)}%`} />
              </PieChart>
            </ResponsiveContainer>
          ) : (
            <p className="text-xs" style={{ color: "var(--text-muted)" }}>No allocation</p>
          )}
          <p className="text-[10px] font-medium mt-2" style={{ color: "var(--text-muted)" }}>
            {entries.length} assets · Risk {target?.riskLevel ?? riskLevel}
          </p>
        </div>

        {/* Weights bars */}
        <div className="card overflow-y-auto" style={{ maxHeight: 360 }}>
          <WeightsBars weights={weights} />
        </div>
      </div>

      {/* Risk slider + Approve */}
      <div className="card flex flex-col sm:flex-row items-center gap-4">
        <div className="flex-1 w-full">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] font-semibold uppercase tracking-widest" style={{ color: "var(--text-muted)" }}>Risk Level</span>
            <span className="text-sm font-bold mono" style={{ color: "var(--accent-light)" }}>{riskLevel}</span>
          </div>
          <input type="range" min={1} max={10} value={riskLevel} onChange={(e) => setRiskLevel(+e.target.value)}
            className="w-full h-1.5 rounded-full appearance-none cursor-pointer"
            style={{ background: `linear-gradient(to right, var(--green) 0%, var(--accent) 50%, var(--red) 100%)` }} />
          <div className="flex justify-between mt-1">
            <span className="text-[9px]" style={{ color: "var(--text-muted)" }}>Conservative</span>
            <span className="text-[9px]" style={{ color: "var(--text-muted)" }}>Aggressive</span>
          </div>
        </div>

        <button onClick={approve} disabled={approving || isApproved}
          className="btn-primary px-6 py-2.5 text-sm whitespace-nowrap disabled:opacity-40"
          style={isApproved ? { background: "var(--green)", boxShadow: "none" } : {}}>
          {approving ? <Spinner size={14} /> : isApproved ? "Approved" : "Approve Portfolio"}
        </button>
      </div>

      {/* Meta info */}
      {target?.id && (
        <div className="flex items-center gap-4 text-[10px]" style={{ color: "var(--text-muted)" }}>
          <span>ID: {String(target.id).slice(0, 8)}</span>
          {target.strategy && <span>{target.strategy}</span>}
          {target.createdAt && <span>{new Date(target.createdAt).toLocaleDateString()}</span>}
        </div>
      )}
    </div>
  );
}

function MetricCard({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div className="card text-center py-4">
      <p className="text-[10px] font-semibold uppercase tracking-widest mb-1" style={{ color: "var(--text-muted)" }}>{label}</p>
      <p className="text-xl font-extrabold mono" style={{ color: color ?? "var(--text)" }}>{value}</p>
    </div>
  );
}
