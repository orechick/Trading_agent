"use client";

import { useState, useEffect } from "react";

interface PortfolioViewProps {
  tier: string;
  onTierChange: (t: string) => void;
}

interface AssetAllocation {
  ticker: string;
  name: string;
  market: "US" | "IL";
  weight: number;
  currentPrice: number;
  shares: number;
  dollarAmount: number;
  holdPeriod: string;
  rationale: string;
}

interface AlgorithmResult {
  id: string;
  name: string;
  weights: Record<string, number>;
  expectedReturn: number;
  expectedVol: number;
  sharpe: number;
}

interface PortfolioMetrics {
  expectedReturn: number;
  expectedVol: number;
  sharpe: number;
  maxDrawdown: number;
  diversificationRatio: number;
}

interface OptimizationResult {
  id: string;
  riskLevel: number;
  horizon: string;
  totalCapital: number;
  allocations: AssetAllocation[];
  algorithms: AlgorithmResult[];
  consensus: AssetAllocation[];
  metrics: PortfolioMetrics;
  ts: number;
}

const HORIZONS = ["1w", "1m", "3m", "6m", "1y", "3y", "5y"] as const;
const HORIZON_LABELS: Record<string, string> = {
  "1w": "1W", "1m": "1M", "3m": "3M", "6m": "6M", "1y": "1Y", "3y": "3Y", "5y": "5Y",
};

const RISK_LABELS: Record<number, string> = {
  1: "Ultra Conservative", 2: "Very Conservative", 3: "Conservative",
  4: "Moderately Conservative", 5: "Moderate", 6: "Moderately Aggressive",
  7: "Growth", 8: "Aggressive Growth", 9: "Very Aggressive", 10: "Maximum Risk",
};

export default function PortfolioView({ tier, onTierChange }: PortfolioViewProps) {
  const [riskLevel, setRiskLevel] = useState(5);
  const [horizon, setHorizon] = useState<string>("1y");
  const [capitalUS, setCapitalUS] = useState(4100);
  const [capitalIL, setCapitalIL] = useState(85000);
  const [result, setResult] = useState<OptimizationResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const saved = localStorage.getItem("optimizer_settings");
    if (saved) {
      try {
        const s = JSON.parse(saved);
        if (s.riskLevel) setRiskLevel(s.riskLevel);
        if (s.horizon) setHorizon(s.horizon);
        if (s.capitalUS) setCapitalUS(s.capitalUS);
        if (s.capitalIL) setCapitalIL(s.capitalIL);
      } catch { /* ignore */ }
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem("optimizer_settings", JSON.stringify({ riskLevel, horizon, capitalUS, capitalIL }));
    } catch { /* ignore */ }
  }, [riskLevel, horizon, capitalUS, capitalIL]);

  const runOptimization = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/optimize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ riskLevel, horizon, capitalUS, capitalIL }),
      });
      if (!res.ok) throw new Error("Optimization failed");
      const data = await res.json();
      setResult(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Optimization failed");
    } finally {
      setLoading(false);
    }
  };

  const generateOrders = async () => {
    if (!result?.consensus) return;
    setGenerating(true);
    try {
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ allocations: result.consensus }),
      });
      if (!res.ok) throw new Error("Failed to generate orders");
    } catch { /* ignore */ }
    setGenerating(false);
  };

  const pct = (n: number) => `${(n * 100).toFixed(2)}%`;
  const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;

  return (
    <div className="space-y-6 fade-in">
      {/* Optimizer Controls */}
      <div className="card">
        <div className="flex items-center justify-between mb-5">
          <div>
            <h2 className="text-lg font-bold">Portfolio Optimizer</h2>
            <p className="text-xs mt-0.5" style={{ color: "var(--text-muted)" }}>Unified US + IL optimization across multiple algorithms</p>
          </div>
          <button onClick={runOptimization} disabled={loading} className="btn-primary flex items-center gap-2">
            {loading && <span className="spinner w-3.5 h-3.5" />}
            {loading ? "Optimizing..." : "Run Optimization"}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
          {/* Risk Level */}
          <div>
            <label className="stat-label">Risk Level</label>
            <input type="range" min={1} max={10} value={riskLevel} onChange={(e) => setRiskLevel(parseInt(e.target.value))}
              className="w-full h-1.5 rounded-full appearance-none cursor-pointer"
              style={{ background: `linear-gradient(to right, var(--green) 0%, var(--yellow) 50%, var(--red) 100%)` }} />
            <div className="flex items-center justify-between mt-1.5">
              <span className="mono text-sm font-bold" style={{ color: "var(--accent-light)" }}>{riskLevel}</span>
              <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>{RISK_LABELS[riskLevel]}</span>
            </div>
          </div>

          {/* Horizon */}
          <div>
            <label className="stat-label">Investment Horizon</label>
            <div className="flex gap-1 mt-1">
              {HORIZONS.map((h) => (
                <button key={h} onClick={() => setHorizon(h)}
                  className={`flex-1 py-1.5 rounded-lg text-[10px] font-bold uppercase transition-all ${horizon === h ? "text-white" : ""}`}
                  style={horizon === h ? { background: "var(--accent)" } : { color: "var(--text-muted)", background: "rgba(255,255,255,0.03)" }}>
                  {HORIZON_LABELS[h]}
                </button>
              ))}
            </div>
          </div>

          {/* US Capital */}
          <div>
            <label className="stat-label">US Capital (USD)</label>
            <div className="relative mt-1">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs" style={{ color: "var(--text-muted)" }}>$</span>
              <input type="number" value={capitalUS} onChange={(e) => setCapitalUS(Number(e.target.value))}
                className="w-full mono text-sm font-semibold rounded-lg py-2 pl-7 pr-3 outline-none transition-all focus:ring-1"
                style={{ background: "rgba(255,255,255,0.04)", border: "1px solid var(--border)", color: "var(--text)" }} />
            </div>
          </div>

          {/* IL Capital */}
          <div>
            <label className="stat-label">IL Capital (ILS)</label>
            <div className="relative mt-1">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs" style={{ color: "var(--text-muted)" }}>₪</span>
              <input type="number" value={capitalIL} onChange={(e) => setCapitalIL(Number(e.target.value))}
                className="w-full mono text-sm font-semibold rounded-lg py-2 pl-7 pr-3 outline-none transition-all focus:ring-1"
                style={{ background: "rgba(255,255,255,0.04)", border: "1px solid var(--border)", color: "var(--text)" }} />
            </div>
          </div>
        </div>
      </div>

      {error && (
        <div className="card flex items-center gap-3" style={{ borderColor: "var(--red)", background: "var(--red-glow)" }}>
          <span style={{ color: "var(--red)" }}>Error: {error}</span>
        </div>
      )}

      {/* Results */}
      {result && (
        <>
          {/* Portfolio Metrics */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {[
              { label: "Expected Return", value: pct(result.metrics.expectedReturn), color: result.metrics.expectedReturn >= 0 ? "var(--green)" : "var(--red)" },
              { label: "Expected Volatility", value: pct(result.metrics.expectedVol), color: "var(--yellow)" },
              { label: "Sharpe Ratio", value: result.metrics.sharpe.toFixed(2), color: result.metrics.sharpe >= 1 ? "var(--green)" : "var(--text)" },
              { label: "Max Drawdown", value: pct(result.metrics.maxDrawdown), color: "var(--red)" },
            ].map((m) => (
              <div key={m.label} className="card text-center">
                <p className="stat-label">{m.label}</p>
                <p className="stat-value" style={{ color: m.color }}>{m.value}</p>
              </div>
            ))}
          </div>

          {/* Strategy Comparison */}
          <div>
            <h3 className="text-sm font-bold mb-3" style={{ color: "var(--text-secondary)" }}>Strategy Comparison</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {result.algorithms.map((algo) => {
                const topWeights = Object.entries(algo.weights)
                  .sort(([, a], [, b]) => b - a)
                  .slice(0, 5);
                return (
                  <div key={algo.id} className="card">
                    <div className="flex items-center justify-between mb-3">
                      <h4 className="text-xs font-bold">{algo.name}</h4>
                      <span className="badge-neutral">{algo.id}</span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 mb-3">
                      <div>
                        <p className="text-[9px] uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>Return</p>
                        <p className="mono text-xs font-bold" style={{ color: algo.expectedReturn >= 0 ? "var(--green)" : "var(--red)" }}>
                          {pct(algo.expectedReturn)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[9px] uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>Vol</p>
                        <p className="mono text-xs font-bold" style={{ color: "var(--yellow)" }}>{pct(algo.expectedVol)}</p>
                      </div>
                      <div>
                        <p className="text-[9px] uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>Sharpe</p>
                        <p className="mono text-xs font-bold">{algo.sharpe.toFixed(2)}</p>
                      </div>
                    </div>
                    <div className="space-y-1">
                      {topWeights.map(([ticker, weight]) => (
                        <div key={ticker} className="flex items-center justify-between">
                          <span className="mono text-[10px]" style={{ color: "var(--text-secondary)" }}>{ticker}</span>
                          <div className="flex items-center gap-2">
                            <div className="w-16 h-1 rounded-full overflow-hidden" style={{ background: "rgba(255,255,255,0.06)" }}>
                              <div className="h-full rounded-full" style={{ width: `${Math.min(weight * 100, 100)}%`, background: "var(--accent)" }} />
                            </div>
                            <span className="mono text-[10px] w-10 text-right" style={{ color: "var(--text-muted)" }}>{(weight * 100).toFixed(1)}%</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Consensus Allocation Table */}
          <div className="card overflow-hidden">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-sm font-bold">Consensus Allocation</h3>
                <p className="text-[10px] mt-0.5" style={{ color: "var(--text-muted)" }}>
                  Blended recommendation from all algorithms — Total: {usd(result.totalCapital)}
                </p>
              </div>
              <button onClick={generateOrders} disabled={generating} className="btn-primary text-xs flex items-center gap-2">
                {generating && <span className="spinner w-3 h-3" />}
                Generate Orders
              </button>
            </div>

            <div className="overflow-x-auto -mx-5 px-5">
              <table className="w-full text-xs">
                <thead>
                  <tr style={{ borderBottom: "1px solid var(--border)" }}>
                    {["Ticker", "Name", "Market", "Weight", "Amount", "Shares", "Price", "Hold Period", "Action"].map((h) => (
                      <th key={h} className="text-left py-2 px-2 font-semibold" style={{ color: "var(--text-muted)" }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {result.consensus.map((a) => (
                    <tr key={a.ticker} style={{ borderBottom: "1px solid var(--border)" }}>
                      <td className="py-2.5 px-2 mono font-bold">{a.ticker}</td>
                      <td className="py-2.5 px-2" style={{ color: "var(--text-secondary)" }}>{a.name}</td>
                      <td className="py-2.5 px-2">
                        <span className={a.market === "US" ? "badge-green" : "badge-yellow"}>{a.market}</span>
                      </td>
                      <td className="py-2.5 px-2 mono font-semibold">{a.weight.toFixed(1)}%</td>
                      <td className="py-2.5 px-2 mono">{usd(a.dollarAmount)}</td>
                      <td className="py-2.5 px-2 mono">{a.shares}</td>
                      <td className="py-2.5 px-2 mono" style={{ color: "var(--text-muted)" }}>${a.currentPrice.toFixed(2)}</td>
                      <td className="py-2.5 px-2 text-[10px]" style={{ color: "var(--text-muted)" }}>{a.holdPeriod}</td>
                      <td className="py-2.5 px-2">
                        <span className="badge-green">BUY</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr style={{ borderTop: "2px solid var(--border)" }}>
                    <td colSpan={3} className="py-2.5 px-2 font-bold text-xs">Total</td>
                    <td className="py-2.5 px-2 mono font-bold">100%</td>
                    <td className="py-2.5 px-2 mono font-bold">{usd(result.consensus.reduce((s, a) => s + a.dollarAmount, 0))}</td>
                    <td colSpan={4} />
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Empty state */}
      {!result && !loading && (
        <div className="card text-center py-16">
          <div className="text-4xl mb-3 opacity-30">📊</div>
          <h3 className="text-sm font-bold mb-1" style={{ color: "var(--text-secondary)" }}>No optimization results yet</h3>
          <p className="text-xs" style={{ color: "var(--text-muted)" }}>
            Configure your parameters above and click "Run Optimization" to get started
          </p>
        </div>
      )}

      {/* Loading state */}
      {loading && (
        <div className="card text-center py-16">
          <span className="spinner w-8 h-8 mb-4" style={{ borderColor: "var(--accent)", borderTopColor: "transparent" }} />
          <p className="text-sm font-semibold" style={{ color: "var(--text-secondary)" }}>Running optimization algorithms...</p>
          <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>
            Mean-Variance, Risk Parity, Black-Litterman, Momentum+MR
          </p>
        </div>
      )}
    </div>
  );
}
