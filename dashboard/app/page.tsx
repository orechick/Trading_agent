"use client";

import { useState, useEffect, useCallback } from "react";
import type { RiskTier } from "@/lib/types";

type AnalysisData = Record<string, unknown> | null;
type BacktestData = Record<string, unknown> | null;

export default function Dashboard() {
  const [tier, setTier] = useState<RiskTier>("moderate");
  const [analysis, setAnalysis] = useState<AnalysisData>(null);
  const [backtest, setBacktest] = useState<BacktestData>(null);
  const [loading, setLoading] = useState(true);
  const [backtestLoading, setBacktestLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [activeTab, setActiveTab] = useState<string>("overview");

  const fetchAnalysis = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/analysis?tier=${tier}`);
      const data = await res.json();
      setAnalysis(data);
    } catch {
      console.error("Failed to fetch analysis");
    }
    setLoading(false);
  }, [tier]);

  const fetchBacktest = useCallback(async () => {
    setBacktestLoading(true);
    try {
      const res = await fetch("/api/backtest");
      const data = await res.json();
      setBacktest(data);
    } catch {
      console.error("Failed to fetch backtest");
    }
    setBacktestLoading(false);
  }, []);

  useEffect(() => { fetchAnalysis(); }, [fetchAnalysis]);

  const a = analysis as Record<string, any>;
  const b = backtest as Record<string, any>;

  const copyCommands = () => {
    if (!a?.orders) return;
    const lines = (a.orders as any[]).map((o: any) => o.ibkrCommand).join("\n");
    navigator.clipboard.writeText(lines);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const tabs = [
    { id: "overview", label: "Overview" },
    { id: "allocation", label: "Allocation" },
    { id: "trades", label: "Trade Orders" },
    { id: "signals", label: "Technical" },
    { id: "backtest", label: "Backtest" },
    { id: "currency", label: "Currency" },
  ];

  return (
    <div className="space-y-6">
      {/* Risk Tier Selector */}
      <div className="flex items-center gap-4">
        <span className="text-sm" style={{ color: "var(--text-muted)" }}>Risk Tier:</span>
        {(["conservative", "moderate", "aggressive"] as RiskTier[]).map((t) => (
          <button
            key={t}
            onClick={() => setTier(t)}
            className={tier === t ? "btn-primary" : "btn-outline"}
          >
            {t.charAt(0).toUpperCase() + t.slice(1)}
          </button>
        ))}
        <button onClick={fetchAnalysis} className="btn-outline ml-auto">
          Refresh Data
        </button>
      </div>

      {/* Tabs */}
      <div className="flex gap-6 border-b" style={{ borderColor: "var(--border)" }}>
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => {
              setActiveTab(tab.id);
              if (tab.id === "backtest" && !backtest) fetchBacktest();
            }}
            className={`pb-2 text-sm font-medium ${activeTab === tab.id ? "tab-active" : "tab-inactive"}`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="text-center py-20" style={{ color: "var(--text-muted)" }}>
          <div className="inline-block animate-spin rounded-full h-8 w-8 border-2 border-current border-t-transparent mb-4" />
          <p>Fetching live market data...</p>
        </div>
      ) : a?.error ? (
        <div className="card border-red-500/50 text-red-400">Error: {String(a.error)}</div>
      ) : (
        <>
          {/* OVERVIEW TAB */}
          {activeTab === "overview" && a && (
            <div className="space-y-6">
              {/* Stats Row */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <StatCard label="Total Capital" value={`$${fmtNum(a.totalUsd)}`} />
                <StatCard label="USD/ILS Rate" value={String(a.fxRate?.toFixed(4) ?? "—")} />
                <StatCard label="Risk Tier" value={tier.toUpperCase()} accent />
                <StatCard label="Target Vol" value={`${(a.portfolio?.targetVolPct ?? 0).toFixed(0)}%`} />
              </div>

              {/* Quick Market Overview */}
              <div className="card">
                <h3 className="text-sm font-semibold mb-3" style={{ color: "var(--accent-light)" }}>
                  Live Market Prices
                </h3>
                <div className="grid grid-cols-3 md:grid-cols-5 gap-3">
                  {a.quotes && Object.entries(a.quotes as Record<string, any>).slice(0, 15).map(([ticker, q]) => (
                    <div key={ticker} className="text-center p-2 rounded" style={{ background: "var(--bg)" }}>
                      <div className="text-xs font-bold">{ticker}</div>
                      <div className="text-sm">${(q as any).price?.toFixed(2)}</div>
                      <div className={`text-xs ${(q as any).changePct >= 0 ? "text-green-400" : "text-red-400"}`}>
                        {((q as any).changePct ?? 0) >= 0 ? "+" : ""}{((q as any).changePct ?? 0).toFixed(2)}%
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Portfolio Summary */}
              <div className="card">
                <h3 className="text-sm font-semibold mb-3" style={{ color: "var(--accent-light)" }}>
                  Portfolio Summary — {tier.toUpperCase()}
                </h3>
                <p className="text-sm mb-3" style={{ color: "var(--text-muted)" }}>
                  {a.portfolio?.description}
                </p>
                <div className="grid grid-cols-3 gap-4 text-sm">
                  <div>
                    <span style={{ color: "var(--text-muted)" }}>Positions: </span>
                    {Object.keys(a.portfolio?.positions ?? {}).filter((k: string) => k !== "CASH").length} ETFs
                  </div>
                  <div>
                    <span style={{ color: "var(--text-muted)" }}>Commission: </span>
                    ${(a.portfolio?.totalCommissionUsd ?? 0).toFixed(2)}
                  </div>
                  <div>
                    <span style={{ color: "var(--text-muted)" }}>Orders: </span>
                    {(a.orders ?? []).length} trades
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ALLOCATION TAB */}
          {activeTab === "allocation" && a?.portfolio && (
            <div className="space-y-6">
              <div className="card overflow-x-auto">
                <h3 className="text-sm font-semibold mb-3" style={{ color: "var(--accent-light)" }}>
                  Target Allocation
                </h3>
                <table className="w-full text-sm">
                  <thead>
                    <tr>
                      <th className="table-header pb-2">Ticker</th>
                      <th className="table-header pb-2 text-right">Weight</th>
                      <th className="table-header pb-2 text-right">Shares</th>
                      <th className="table-header pb-2 text-right">Price</th>
                      <th className="table-header pb-2 text-right">Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(a.portfolio.positions as Record<string, any>)
                      .sort(([, a], [, b]) => (b as any).marketValue - (a as any).marketValue)
                      .map(([ticker, pos]) => (
                        <tr key={ticker} className="border-t" style={{ borderColor: "var(--border)" }}>
                          <td className="py-2 font-medium">{ticker}</td>
                          <td className="py-2 text-right">{((pos as any).actualWeight * 100).toFixed(1)}%</td>
                          <td className="py-2 text-right">{(pos as any).shares}</td>
                          <td className="py-2 text-right">${(pos as any).price?.toFixed(2)}</td>
                          <td className="py-2 text-right">${fmtNum((pos as any).marketValue)}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>

              {/* Allocation by Asset Class */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <AssetClassCard
                  title="Equities"
                  positions={a.portfolio.positions}
                  tickers={["SPY","VT","XLK","XLF","XLE","XLV","EFA","EEM","IWM"]}
                  color="var(--accent)"
                />
                <AssetClassCard
                  title="Fixed Income"
                  positions={a.portfolio.positions}
                  tickers={["BND","TLT","TIP"]}
                  color="var(--green)"
                />
                <AssetClassCard
                  title="Real Assets"
                  positions={a.portfolio.positions}
                  tickers={["GLD","VNQ","DBC"]}
                  color="var(--yellow)"
                />
              </div>
            </div>
          )}

          {/* TRADES TAB */}
          {activeTab === "trades" && a?.orders && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold" style={{ color: "var(--accent-light)" }}>
                  IBKR Trade Orders
                </h3>
                <button onClick={copyCommands} className="btn-primary text-xs">
                  {copied ? "Copied!" : "Copy All Commands"}
                </button>
              </div>

              <div className="card overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr>
                      <th className="table-header pb-2">Action</th>
                      <th className="table-header pb-2">Ticker</th>
                      <th className="table-header pb-2 text-right">Shares</th>
                      <th className="table-header pb-2 text-right">Price</th>
                      <th className="table-header pb-2 text-right">Notional</th>
                      <th className="table-header pb-2 text-right">Commission</th>
                      <th className="table-header pb-2">IBKR Command</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(a.orders as any[]).map((o: any, i: number) => (
                      <tr key={i} className="border-t" style={{ borderColor: "var(--border)" }}>
                        <td className="py-2">
                          <span className={o.action === "BUY" ? "badge-green" : "badge-red"}>
                            {o.action}
                          </span>
                        </td>
                        <td className="py-2 font-medium">{o.ticker}</td>
                        <td className="py-2 text-right">{o.shares}</td>
                        <td className="py-2 text-right">${o.price?.toFixed(2)}</td>
                        <td className="py-2 text-right">${fmtNum(o.notional)}</td>
                        <td className="py-2 text-right">${o.commission?.toFixed(2)}</td>
                        <td className="py-2 font-mono text-xs" style={{ color: "var(--accent-light)" }}>
                          {o.ibkrCommand}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="card">
                <h4 className="text-xs font-semibold mb-2" style={{ color: "var(--text-muted)" }}>
                  COMMAND BLOCK — Copy/Paste to IBKR TWS
                </h4>
                <pre className="command-block">
                  {(a.orders as any[]).map((o: any) => o.ibkrCommand).join("\n")}
                </pre>
              </div>

              {/* FX Conversion */}
              {a.currency && (
                <div className="card">
                  <h4 className="text-xs font-semibold mb-2" style={{ color: "var(--text-muted)" }}>
                    FX CONVERSION COMMAND
                  </h4>
                  <pre className="command-block">
{`# Convert ILS to USD on IBKR
# Rate: ${a.fxRate?.toFixed(4)} | Amount: ${(a.currency as any).ilsToConvert?.toLocaleString?.()} ILS
BUY ${Math.floor((a.currency as any).usdToConvert ?? 0)} USD.ILS IDEALPRO MKT`}
                  </pre>
                </div>
              )}
            </div>
          )}

          {/* SIGNALS TAB */}
          {activeTab === "signals" && a?.signals && (
            <div className="card overflow-x-auto">
              <h3 className="text-sm font-semibold mb-3" style={{ color: "var(--accent-light)" }}>
                Technical Analysis Signals
              </h3>
              <table className="w-full text-sm">
                <thead>
                  <tr>
                    <th className="table-header pb-2">Ticker</th>
                    <th className="table-header pb-2">Trend</th>
                    <th className="table-header pb-2">Momentum</th>
                    <th className="table-header pb-2 text-right">Score</th>
                    <th className="table-header pb-2 text-right">RSI</th>
                    <th className="table-header pb-2 text-right">MACD Hist</th>
                    <th className="table-header pb-2 text-right">Stoch K</th>
                  </tr>
                </thead>
                <tbody>
                  {(a.signals as any[]).map((s: any) => (
                    <tr key={s.ticker} className="border-t" style={{ borderColor: "var(--border)" }}>
                      <td className="py-2 font-medium">{s.ticker}</td>
                      <td className="py-2">
                        <span className={
                          s.trend === "bullish" ? "badge-green" :
                          s.trend === "bearish" ? "badge-red" : "badge-neutral"
                        }>
                          {s.trend}
                        </span>
                      </td>
                      <td className="py-2">
                        <span className={s.momentum === "strong" ? "badge-green" : "badge-neutral"}>
                          {s.momentum}
                        </span>
                      </td>
                      <td className={`py-2 text-right ${s.signalScore > 0 ? "text-green-400" : s.signalScore < 0 ? "text-red-400" : ""}`}>
                        {s.signalScore > 0 ? "+" : ""}{s.signalScore?.toFixed(3)}
                      </td>
                      <td className={`py-2 text-right ${s.rsi > 70 ? "text-red-400" : s.rsi < 30 ? "text-green-400" : ""}`}>
                        {s.rsi?.toFixed(1)}
                      </td>
                      <td className="py-2 text-right">{s.macdHistogram?.toFixed(4)}</td>
                      <td className="py-2 text-right">{s.stochK?.toFixed(1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="text-xs mt-3" style={{ color: "var(--text-muted)" }}>
                RSI &gt;70 = overbought (red), &lt;30 = oversold (green). Score range: -1 (bearish) to +1 (bullish).
              </p>
            </div>
          )}

          {/* BACKTEST TAB */}
          {activeTab === "backtest" && (
            <div className="space-y-4">
              {backtestLoading ? (
                <div className="text-center py-10" style={{ color: "var(--text-muted)" }}>
                  <div className="inline-block animate-spin rounded-full h-8 w-8 border-2 border-current border-t-transparent mb-4" />
                  <p>Running 5-year backtest across all tiers...</p>
                </div>
              ) : !b ? (
                <div className="text-center py-10">
                  <button onClick={fetchBacktest} className="btn-primary">
                    Run Backtest
                  </button>
                </div>
              ) : b.error ? (
                <div className="card border-red-500/50 text-red-400">Error: {String(b.error)}</div>
              ) : (
                <>
                  <div className="card">
                    <h3 className="text-sm font-semibold mb-1" style={{ color: "var(--accent-light)" }}>
                      5-Year Backtest Results
                    </h3>
                    <p className="text-xs mb-3" style={{ color: "var(--text-muted)" }}>
                      {b.period?.start} to {b.period?.end} | {b.dataPoints} weekly data points
                    </p>
                    <table className="w-full text-sm">
                      <thead>
                        <tr>
                          <th className="table-header pb-2">Tier</th>
                          <th className="table-header pb-2 text-right">Total Return</th>
                          <th className="table-header pb-2 text-right">Annual Return</th>
                          <th className="table-header pb-2 text-right">Vol</th>
                          <th className="table-header pb-2 text-right">Sharpe</th>
                          <th className="table-header pb-2 text-right">Sortino</th>
                          <th className="table-header pb-2 text-right">Max DD</th>
                          <th className="table-header pb-2 text-right">Final Value</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(b.results as any[])?.map((r: any) => (
                          <tr key={r.tier} className={`border-t ${r.tier === tier ? "bg-indigo-900/20" : ""}`} style={{ borderColor: "var(--border)" }}>
                            <td className="py-2 font-medium">{r.tier}</td>
                            <td className={`py-2 text-right ${r.metrics.totalReturnPct >= 0 ? "text-green-400" : "text-red-400"}`}>
                              {r.metrics.totalReturnPct >= 0 ? "+" : ""}{r.metrics.totalReturnPct.toFixed(1)}%
                            </td>
                            <td className="py-2 text-right">{r.metrics.annualReturnPct.toFixed(1)}%</td>
                            <td className="py-2 text-right">{r.metrics.annualVolPct.toFixed(1)}%</td>
                            <td className="py-2 text-right">{r.metrics.sharpeRatio.toFixed(2)}</td>
                            <td className="py-2 text-right">{r.metrics.sortinoRatio.toFixed(2)}</td>
                            <td className="py-2 text-right text-red-400">{r.metrics.maxDrawdownPct.toFixed(1)}%</td>
                            <td className="py-2 text-right">${fmtNum(r.metrics.finalValueUsd)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}

          {/* CURRENCY TAB */}
          {activeTab === "currency" && a?.currency && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="card">
                  <h3 className="text-sm font-semibold mb-3" style={{ color: "var(--accent-light)" }}>
                    Currency Strategy
                  </h3>
                  <div className="space-y-2 text-sm">
                    <Row label="Total ILS" value={`${(a.currency as any).totalIls?.toLocaleString()} ILS`} />
                    <Row label="USD Equivalent" value={`$${fmtNum((a.currency as any).totalUsdEquivalent)}`} />
                    <Row label="Convert to USD" value={`$${fmtNum((a.currency as any).usdToConvert)}`} />
                    <Row label="Keep as ILS" value={`${(a.currency as any).ilsToKeep?.toLocaleString()} ILS`} />
                    <Row label="FX Cost" value={`$${(a.currency as any).fxCost?.toFixed(2)}`} />
                    <Row label="USD Margin Rate" value={`${(a.currency as any).usdMarginRate?.toFixed(2)}%`} />
                    <Row label="ILS Margin Rate" value={`${(a.currency as any).ilsMarginRate?.toFixed(3)}%`} />
                  </div>
                  <p className="text-xs mt-3 p-2 rounded" style={{ background: "var(--bg)", color: "var(--text-muted)" }}>
                    {(a.currency as any).recommendation}
                  </p>
                </div>

                {a.loan && (
                  <div className="card">
                    <h3 className="text-sm font-semibold mb-3" style={{ color: "var(--accent-light)" }}>
                      Loan Optimization
                    </h3>
                    <div className="space-y-2 text-sm">
                      <Row label="USD Interest/Year" value={`$${(a.loan as any).usdAnnualInterest?.toFixed(2)}`} />
                      <Row label="ILS Interest/Year" value={`$${(a.loan as any).ilsAnnualInterestUsd?.toFixed(2)}`} />
                      <Row label="Total Interest" value={`$${(a.loan as any).totalAnnualInterestUsd?.toFixed(2)}`} />
                    </div>
                    <p className="text-xs mt-3 p-2 rounded" style={{ background: "var(--bg)", color: "var(--text-muted)" }}>
                      {(a.loan as any).optimization}
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* Footer */}
      <div className="text-xs text-center py-6" style={{ color: "var(--text-muted)" }}>
        Quantitative analysis tool — not financial advice. Past performance does not guarantee future results.
        Data from Yahoo Finance + IBKR. Daily cron runs at 14:00 UTC (Mon-Fri).
      </div>
    </div>
  );
}

function StatCard({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="card">
      <div className="stat-label">{label}</div>
      <div className="stat-value" style={accent ? { color: "var(--accent-light)" } : undefined}>
        {value}
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between">
      <span style={{ color: "var(--text-muted)" }}>{label}</span>
      <span>{value}</span>
    </div>
  );
}

function AssetClassCard({ title, positions, tickers, color }: {
  title: string;
  positions: Record<string, any>;
  tickers: string[];
  color: string;
}) {
  const total = tickers.reduce((s, t) => s + ((positions[t] as any)?.marketValue ?? 0), 0);
  const weight = tickers.reduce((s, t) => s + ((positions[t] as any)?.actualWeight ?? 0), 0);

  return (
    <div className="card">
      <div className="flex items-center gap-2 mb-2">
        <div className="w-3 h-3 rounded-full" style={{ background: color }} />
        <span className="text-sm font-semibold">{title}</span>
        <span className="text-xs ml-auto" style={{ color: "var(--text-muted)" }}>
          {(weight * 100).toFixed(0)}%
        </span>
      </div>
      <div className="text-lg font-bold">${fmtNum(total)}</div>
      <div className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>
        {tickers.filter(t => positions[t]?.shares > 0).join(", ")}
      </div>
    </div>
  );
}

function fmtNum(n: number): string {
  if (n == null || isNaN(n)) return "0";
  return n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 });
}
