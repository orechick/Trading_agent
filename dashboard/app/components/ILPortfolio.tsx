"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { getTradingViewChartUrl } from "@/lib/data-sources";

type D = Record<string, any> | null;

interface ILPortfolioProps {
  tier: "conservative" | "moderate" | "aggressive";
  onTierChange: (tier: string) => void;
}

export default function ILPortfolio({ tier, onTierChange }: ILPortfolioProps) {
  const [data, setData] = useState<D>(null);
  const [loading, setLoading] = useState(false);
  const [chartTicker, setChartTicker] = useState<string | null>(null);
  const [selectedStrategy, setSelectedStrategy] = useState<string | null>(null);
  const fetched = useRef(false);

  const fetchData = useCallback(async () => {
    if (fetched.current) return;
    fetched.current = true;
    setLoading(true);
    try {
      const r = await fetch("/api/il-portfolio");
      setData(await r.json());
    } catch { /* ignore */ }
    setLoading(false);
  }, []);

  useEffect(() => { fetchData(); }, [fetchData]);

  const refresh = () => { fetched.current = false; setData(null); fetchData(); };

  if (loading || !data) {
    return (
      <div className="flex flex-col items-center justify-center py-20 fade-in">
        <div className="spinner h-8 w-8 mb-4" style={{ borderColor: "var(--accent)", borderTopColor: "transparent" }} />
        <p className="text-sm" style={{ color: "var(--text-muted)" }}>Scanning TASE market & running strategies...</p>
      </div>
    );
  }

  if (data.error) {
    return <div className="rounded-2xl border p-6 text-center" style={{ borderColor: "rgba(244,63,94,0.3)", background: "var(--bg-card)" }}>
      <span className="text-rose-400">{data.error}</span>
    </div>;
  }

  const strategies = (data.strategies ?? []) as any[];
  const consensus = (data.consensus ?? []) as any[];
  const regime = data.regime ?? "sideways";
  const riskMetrics = data.riskMetrics;
  const tickerCount = data.tickerCount ?? 0;

  const activeStrategy = selectedStrategy
    ? strategies.find((s: any) => s.id === selectedStrategy)
    : null;
  const displayAllocations = activeStrategy ? activeStrategy.allocations : consensus;
  const displayTitle = activeStrategy ? activeStrategy.name : "Consensus (All Strategies)";

  // Compute sector breakdown from allocations
  const sectorBreakdown: Record<string, number> = {};
  for (const a of displayAllocations) {
    const key = a.reason?.match(/sector[:\s]+(\w[\w\s&]+)/i)?.[1]?.trim() || "Other";
    sectorBreakdown[key] = (sectorBreakdown[key] ?? 0) + (a.weight * 100);
  }

  return (
    <div className="space-y-6 fade-in">
      {/* Hero Section */}
      <div className="rounded-2xl p-8 text-center" style={{ background: "linear-gradient(135deg, rgba(16,16,28,0.8), rgba(22,22,38,0.6))", border: "1px solid var(--border)" }}>
        <p className="text-xs font-medium uppercase tracking-widest mb-2" style={{ color: "var(--text-muted)" }}>
          Israel Portfolio — TASE
        </p>
        <div className="text-4xl font-extrabold tracking-tight mb-1" style={{ fontFeatureSettings: "'tnum'" }}>
          {tickerCount} Assets Scanned
        </div>
        <p className="text-sm mb-4" style={{ color: "var(--text-muted)" }}>
          {strategies.length} strategies · {consensus.length} positions in consensus
        </p>

        {/* Regime Badge */}
        <div className="flex items-center justify-center gap-3">
          <span className={`text-xs font-bold px-3 py-1 rounded-full ${
            regime.includes("bull") ? "bg-emerald-500/15 text-emerald-400" :
            regime === "bear" ? "bg-rose-500/15 text-rose-400" :
            "bg-amber-500/15 text-amber-400"
          }`}>
            {regime.toUpperCase().replace("_", " ")}
          </span>
          {data.vixProxy != null && (
            <span className="text-xs" style={{ color: "var(--text-muted)" }}>
              Vol: {data.vixProxy}%
            </span>
          )}
          <button onClick={refresh} className="text-xs px-3 py-1 rounded-lg transition-colors hover:bg-white/5" style={{ color: "var(--accent-light)" }}>
            Refresh
          </button>
        </div>
      </div>

      {/* Strategy Selector */}
      <div className="flex gap-2 flex-wrap">
        <button onClick={() => setSelectedStrategy(null)}
          className={`px-4 py-2 rounded-xl text-xs font-semibold transition-all ${
            !selectedStrategy ? "text-white shadow-lg" : "hover:bg-white/5"
          }`}
          style={!selectedStrategy ? { background: "linear-gradient(135deg, var(--accent), #6366f1)" } : { color: "var(--text-muted)" }}>
          Consensus
        </button>
        {strategies.map((s: any) => (
          <button key={s.id} onClick={() => setSelectedStrategy(s.id)}
            className={`px-4 py-2 rounded-xl text-xs font-semibold transition-all ${
              selectedStrategy === s.id ? "text-white shadow-lg" : "hover:bg-white/5"
            }`}
            style={selectedStrategy === s.id ? { background: "linear-gradient(135deg, var(--accent), #6366f1)" } : { color: "var(--text-muted)" }}>
            {s.name}
          </button>
        ))}
      </div>

      {/* Strategy Comparison Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {strategies.map((s: any) => (
          <div key={s.id} className="rounded-2xl p-5 transition-all cursor-pointer"
            onClick={() => setSelectedStrategy(selectedStrategy === s.id ? null : s.id)}
            style={{
              background: "var(--bg-card)",
              border: `1px solid ${selectedStrategy === s.id ? "var(--accent)" : "var(--border)"}`,
            }}>
            <div className="flex items-center justify-between mb-3">
              <h4 className="text-sm font-bold">{s.name}</h4>
              <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                s.backtest?.sharpe > 1 ? "bg-emerald-500/15 text-emerald-400" :
                s.backtest?.sharpe > 0 ? "bg-amber-500/15 text-amber-400" : "bg-rose-500/15 text-rose-400"
              }`}>Sharpe {s.backtest?.sharpe?.toFixed(2)}</span>
            </div>
            <p className="text-[11px] mb-3 leading-relaxed" style={{ color: "var(--text-secondary)" }}>{s.hypothesis?.slice(0, 120)}</p>
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <div className="flex justify-between"><span style={{ color: "var(--text-muted)" }}>Win Rate</span><span className="mono font-bold">{(s.backtest?.winRate * 100)?.toFixed(0) ?? s.backtest?.winRate}%</span></div>
              <div className="flex justify-between"><span style={{ color: "var(--text-muted)" }}>Max DD</span><span className="mono font-bold text-rose-400">{(s.backtest?.maxDrawdown * 100)?.toFixed(1)}%</span></div>
              <div className="flex justify-between"><span style={{ color: "var(--text-muted)" }}>Equity</span><span className="mono font-bold">{(s.metadata?.equityWeight * 100)?.toFixed(0)}%</span></div>
              <div className="flex justify-between"><span style={{ color: "var(--text-muted)" }}>Bonds</span><span className="mono font-bold">{(s.metadata?.bondWeight * 100)?.toFixed(0)}%</span></div>
            </div>
          </div>
        ))}
      </div>

      {/* Portfolio Allocation Table */}
      <div className="rounded-2xl p-6" style={{ background: "var(--bg-card)", border: "1px solid var(--border)" }}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-bold">{displayTitle}</h3>
          <span className="text-[11px] px-3 py-1 rounded-full" style={{ background: "var(--accent-glow)", color: "var(--accent-light)" }}>
            {displayAllocations?.length ?? 0} positions
          </span>
        </div>

        <div className="space-y-2">
          {(displayAllocations ?? []).slice(0, 20).map((alloc: any) => {
            const pct = alloc.weight > 1 ? alloc.weight : alloc.weight * 100;
            return (
              <div key={alloc.ticker} className="flex items-center gap-3">
                <button onClick={() => setChartTicker(chartTicker === alloc.ticker ? null : alloc.ticker)}
                  className="font-bold text-xs w-24 text-left hover:text-[var(--accent-light)] transition-colors truncate">
                  {alloc.ticker?.replace(".TA", "")}
                </button>
                <div className="flex-1 h-5 rounded-full overflow-hidden" style={{ background: "rgba(255,255,255,0.04)" }}>
                  <div className="h-full rounded-full flex items-center pl-2 transition-all duration-500" style={{
                    width: `${Math.max(2, Math.min(100, pct))}%`,
                    background: alloc.action === "sell" || alloc.action === "underweight"
                      ? "linear-gradient(90deg, #fb7185, #e11d48)"
                      : alloc.action === "overweight" || alloc.action === "buy"
                      ? "linear-gradient(90deg, #34d399, #059669)"
                      : "linear-gradient(90deg, var(--accent), #6366f1)"
                  }}>
                    {pct > 5 && <span className="text-[9px] font-bold text-white/90">{pct.toFixed(1)}%</span>}
                  </div>
                </div>
                <span className="mono text-xs font-bold w-14 text-right">{pct.toFixed(1)}%</span>
                <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full w-20 text-center ${
                  alloc.action === "overweight" || alloc.action === "buy" ? "bg-emerald-500/15 text-emerald-400" :
                  alloc.action === "sell" || alloc.action === "underweight" ? "bg-rose-500/15 text-rose-400" :
                  "bg-gray-500/10 text-gray-400"
                }`}>{alloc.action}</span>
                <span className="text-[10px] w-12 text-right" style={{ color: "var(--text-muted)" }}>
                  RSI {alloc.rsi?.toFixed(0) ?? "—"}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Inline TradingView Chart */}
      {chartTicker && (
        <div className="rounded-2xl overflow-hidden fade-in" style={{ border: "1px solid var(--border)" }}>
          <div className="flex items-center justify-between px-4 py-2" style={{ background: "var(--bg-card)" }}>
            <span className="text-sm font-bold">{chartTicker}</span>
            <button onClick={() => setChartTicker(null)} className="text-lg leading-none px-2 hover:text-white" style={{ color: "var(--text-muted)" }}>&times;</button>
          </div>
          <iframe src={getTradingViewChartUrl(chartTicker, "il")} className="w-full" style={{ height: "400px", border: "none" }} />
        </div>
      )}

      {/* Risk Metrics */}
      {riskMetrics && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[
            { label: "Max Correlation", value: riskMetrics.maxCorrelation?.toFixed(2), warn: riskMetrics.maxCorrelation > 0.8 },
            { label: "Diversification", value: `${(riskMetrics.diversificationScore * 100).toFixed(0)}%` },
            { label: "Concentration (HHI)", value: (riskMetrics.concentrationRisk * 100)?.toFixed(1) + "%", warn: riskMetrics.concentrationRisk > 0.15 },
            { label: "Beta to TA-35", value: riskMetrics.betaToSPY?.toFixed(2) ?? "—" },
          ].map((m) => (
            <div key={m.label} className="rounded-2xl p-4" style={{ background: "var(--bg-card)", border: "1px solid var(--border)" }}>
              <div className="text-[10px] font-medium uppercase tracking-widest mb-1" style={{ color: "var(--text-muted)" }}>{m.label}</div>
              <div className={`text-lg font-bold ${m.warn ? "text-amber-400" : ""}`}>{m.value ?? "—"}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
