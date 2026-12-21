"use client";

import { useCallback, useState } from "react";
import { api } from "@/lib/engine";
import { Spinner, Badge, EquityChart, signColor, PALETTE } from "./ui";

const PERIODS: { label: string; years: number }[] = [
  { label: "1Y", years: 1 }, { label: "3Y", years: 3 }, { label: "5Y", years: 5 },
  { label: "10Y", years: 10 }, { label: "Max", years: 20 },
];

function fmt(x: unknown, d = 1): string {
  return typeof x === "number" && Number.isFinite(x) ? `${(x * 100).toFixed(d)}%` : "—";
}

export default function BacktestView() {
  const [period, setPeriod] = useState(5);
  const [risk, setRisk] = useState(5);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState("");

  const run = useCallback(async () => {
    setLoading(true);
    setError("");
    setResult(null);
    try {
      const end = new Date().toISOString().slice(0, 10);
      const start = new Date(Date.now() - period * 365.25 * 86400000).toISOString().slice(0, 10);
      const data = await api("backtest/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ start, end, riskLevel: risk }),
      });
      setResult(data);
    } catch (e: any) {
      setError(e.message ?? "Backtest failed");
    }
    setLoading(false);
  }, [period, risk]);

  const m = result?.metrics ?? result?.result?.metrics;
  const eq = result?.equityCurve ?? result?.result?.equityCurve;
  const bmEq = result?.benchmarkCurve ?? result?.result?.benchmarkCurve;

  const series = [];
  if (eq?.length) series.push({ name: "Portfolio", color: PALETTE[0], points: eq });
  if (bmEq?.length) series.push({ name: "Benchmark", color: "#64748b", points: bmEq });

  return (
    <div className="space-y-5 fade-in">
      {/* Controls */}
      <div className="card">
        <div className="flex items-center gap-4 flex-wrap">
          {/* Period selector */}
          <div className="flex items-center gap-1 p-0.5 rounded-lg" style={{ background: "rgba(255,255,255,0.04)" }}>
            {PERIODS.map((p) => (
              <button key={p.label} onClick={() => setPeriod(p.years)}
                className="px-3 py-1 rounded-md text-xs font-semibold transition-all"
                style={period === p.years
                  ? { background: "var(--accent)", color: "#fff" }
                  : { color: "var(--text-muted)" }}>
                {p.label}
              </button>
            ))}
          </div>

          {/* Risk slider */}
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-semibold" style={{ color: "var(--text-muted)" }}>Risk</span>
            <input type="range" min={1} max={10} value={risk} onChange={(e) => setRisk(+e.target.value)}
              className="w-20 accent-purple-500" />
            <span className="text-xs mono font-bold" style={{ color: "var(--accent-light)" }}>{risk}</span>
          </div>

          <button onClick={run} disabled={loading} className="btn-primary text-xs px-5 py-2 ml-auto">
            {loading ? <><Spinner size={12} /> Running...</> : "Run Backtest"}
          </button>
        </div>
      </div>

      {error && (
        <div className="card" style={{ borderColor: "rgba(239,68,68,0.3)" }}>
          <p className="text-xs" style={{ color: "var(--red)" }}>{error}</p>
        </div>
      )}

      {/* Results */}
      {m && (
        <>
          {/* Metric cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { label: "CAGR", value: fmt(m.cagr), color: signColor(m.cagr) },
              { label: "Sharpe", value: typeof m.sharpe === "number" ? m.sharpe.toFixed(2) : "—", color: "var(--accent-light)" },
              { label: "Volatility", value: fmt(m.vol ?? m.volatility), color: "var(--yellow)" },
              { label: "Max DD", value: fmt(m.maxDrawdown ?? m.maxDD), color: "var(--red)" },
            ].map((s) => (
              <div key={s.label} className="card text-center">
                <p className="text-[10px] font-semibold mb-1" style={{ color: "var(--text-muted)" }}>{s.label}</p>
                <p className="text-xl font-extrabold mono" style={{ color: s.color }}>{s.value}</p>
              </div>
            ))}
          </div>

          {/* Equity curve */}
          {series.length > 0 && (
            <div className="card">
              <div className="flex items-center gap-2 mb-3">
                <span className="text-xs font-bold">Equity Curve</span>
                <Badge tone="neutral">rebased to 100</Badge>
              </div>
              <EquityChart series={series} height={300} />
            </div>
          )}

          {/* Extra metrics */}
          {(m.calmarRatio || m.sortinoRatio || m.winRate) && (
            <div className="card">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                {m.calmarRatio != null && (
                  <div>
                    <p className="text-[10px] font-semibold" style={{ color: "var(--text-muted)" }}>Calmar</p>
                    <p className="text-sm font-bold mono">{m.calmarRatio.toFixed(2)}</p>
                  </div>
                )}
                {m.sortinoRatio != null && (
                  <div>
                    <p className="text-[10px] font-semibold" style={{ color: "var(--text-muted)" }}>Sortino</p>
                    <p className="text-sm font-bold mono">{m.sortinoRatio.toFixed(2)}</p>
                  </div>
                )}
                {m.winRate != null && (
                  <div>
                    <p className="text-[10px] font-semibold" style={{ color: "var(--text-muted)" }}>Win Rate</p>
                    <p className="text-sm font-bold mono">{fmt(m.winRate, 0)}</p>
                  </div>
                )}
                {m.trades != null && (
                  <div>
                    <p className="text-[10px] font-semibold" style={{ color: "var(--text-muted)" }}>Trades</p>
                    <p className="text-sm font-bold mono">{m.trades}</p>
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* Empty state */}
      {!result && !loading && !error && (
        <div className="card flex flex-col items-center justify-center py-16 text-center">
          <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" strokeWidth="1.2" strokeLinecap="round" opacity="0.4">
            <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
          </svg>
          <p className="text-xs mt-4" style={{ color: "var(--text-muted)" }}>Select period and risk level, then run backtest</p>
        </div>
      )}
    </div>
  );
}
