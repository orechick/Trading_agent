"use client";

import { useState, useEffect, useCallback } from "react";
import type { RiskTier } from "@/lib/types";

type AnyData = Record<string, any> | null;

export default function Dashboard() {
  const [tier, setTier] = useState<RiskTier>("moderate");
  const [analysis, setAnalysis] = useState<AnyData>(null);
  const [backtest, setBacktest] = useState<AnyData>(null);
  const [tlvData, setTlvData] = useState<AnyData>(null);
  const [mtfData, setMtfData] = useState<AnyData>(null);
  const [loading, setLoading] = useState(true);
  const [backtestLoading, setBacktestLoading] = useState(false);
  const [tlvLoading, setTlvLoading] = useState(false);
  const [mtfLoading, setMtfLoading] = useState(false);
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

  const fetchTlv = useCallback(async () => {
    setTlvLoading(true);
    try {
      const res = await fetch(`/api/tlv-analysis?tier=${tier}&ilsPct=30`);
      const data = await res.json();
      setTlvData(data);
    } catch {
      console.error("Failed to fetch TLV data");
    }
    setTlvLoading(false);
  }, [tier]);

  const fetchMtf = useCallback(async () => {
    setMtfLoading(true);
    try {
      const res = await fetch("/api/multi-timeframe");
      const data = await res.json();
      setMtfData(data);
    } catch {
      console.error("Failed to fetch multi-timeframe data");
    }
    setMtfLoading(false);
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
    { id: "overview", label: "Overview", icon: "O" },
    { id: "allocation", label: "Allocation", icon: "A" },
    { id: "trades", label: "Trades", icon: "T" },
    { id: "signals", label: "Signals", icon: "S" },
    { id: "backtest", label: "Backtest", icon: "B" },
    { id: "currency", label: "FX", icon: "$" },
    { id: "tlv", label: "TLV/ILS", icon: "₪" },
    { id: "mtf", label: "Multi-TF", icon: "M" },
    { id: "algo", label: "Algo", icon: "α" },
  ];

  return (
    <div className="space-y-6 fade-in">
      {/* Controls Row */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium uppercase tracking-widest" style={{ color: "var(--text-muted)" }}>Risk</span>
          <div className="flex rounded-lg overflow-hidden border" style={{ borderColor: "var(--border)" }}>
            {(["conservative", "moderate", "aggressive"] as RiskTier[]).map((t) => (
              <button
                key={t}
                onClick={() => setTier(t)}
                className={`px-3 py-1.5 text-xs font-semibold transition-all duration-200 ${
                  tier === t
                    ? "text-white"
                    : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                }`}
                style={tier === t ? { background: "linear-gradient(135deg, var(--accent), #6366f1)" } : { background: "transparent" }}
              >
                {t.charAt(0).toUpperCase() + t.slice(1)}
              </button>
            ))}
          </div>
        </div>
        <button onClick={fetchAnalysis} className="btn-outline text-xs ml-auto flex items-center gap-2">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21.5 2v6h-6M2.5 22v-6h6M2 11.5a10 10 0 0 1 18.8-4.3M22 12.5a10 10 0 0 1-18.8 4.3" />
          </svg>
          Refresh
        </button>
      </div>

      {/* Tabs */}
      <div className="flex gap-1.5 overflow-x-auto pb-1 -mx-1 px-1">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => {
              setActiveTab(tab.id);
              if (tab.id === "backtest" && !backtest) fetchBacktest();
              if (tab.id === "tlv" && !tlvData) fetchTlv();
              if ((tab.id === "mtf" || tab.id === "algo") && !mtfData) fetchMtf();
            }}
            className={activeTab === tab.id ? "tab-pill-active" : "tab-pill"}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="text-center py-24" style={{ color: "var(--text-muted)" }}>
          <div className="spinner h-10 w-10 mb-4" style={{ borderColor: "var(--accent)", borderTopColor: "transparent" }} />
          <p className="text-sm">Fetching live market data...</p>
        </div>
      ) : a?.error ? (
        <div className="card border-red-500/30 text-red-400">
          <div className="flex items-center gap-2">
            <span className="text-lg">!</span>
            <span>Error: {String(a.error)}</span>
          </div>
        </div>
      ) : (
        <div className="fade-in">
          {/* OVERVIEW TAB */}
          {activeTab === "overview" && a && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <StatCard label="Net Liquidation" value={`$${fmtNum(a.totalUsd)}`} trend="neutral" />
                <StatCard label="USD/ILS Rate" value={a.fxRate?.toFixed(4) ?? "—"} trend="neutral" />
                <StatCard label="Risk Tier" value={tier.charAt(0).toUpperCase() + tier.slice(1)} trend="accent" />
                <StatCard label="Target Vol" value={`${(a.portfolio?.targetVolPct ?? 0).toFixed(0)}%`} trend="neutral" />
              </div>

              <div className="card">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-sm font-semibold" style={{ color: "var(--text)" }}>Live Market Prices</h3>
                  <span className="text-[10px] mono" style={{ color: "var(--text-muted)" }}>{new Date().toLocaleDateString()}</span>
                </div>
                <div className="grid grid-cols-3 md:grid-cols-5 gap-2">
                  {a.quotes && Object.entries(a.quotes as Record<string, any>).slice(0, 15).map(([ticker, q]) => {
                    const pct = (q as any).changePct ?? 0;
                    const isUp = pct >= 0;
                    return (
                      <div key={ticker} className="rounded-lg p-2.5 text-center transition-all" style={{ background: "rgba(255,255,255,0.02)" }}>
                        <div className="text-[11px] font-semibold tracking-wide" style={{ color: "var(--text-secondary)" }}>{ticker}</div>
                        <div className="text-sm font-bold mono mt-0.5">${(q as any).price?.toFixed(2)}</div>
                        <div className={`text-[11px] font-semibold mono ${isUp ? "text-emerald-400" : "text-rose-400"}`}>
                          {isUp ? "+" : ""}{pct.toFixed(2)}%
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="card">
                <h3 className="text-sm font-semibold mb-1" style={{ color: "var(--text)" }}>
                  Portfolio Summary
                </h3>
                <p className="text-xs mb-4" style={{ color: "var(--text-muted)" }}>
                  {a.portfolio?.description}
                </p>
                <div className="grid grid-cols-3 gap-6">
                  <MiniStat label="Positions" value={`${Object.keys(a.portfolio?.positions ?? {}).filter((k: string) => k !== "CASH").length} ETFs`} />
                  <MiniStat label="Commission" value={`$${(a.portfolio?.totalCommissionUsd ?? 0).toFixed(2)}`} />
                  <MiniStat label="Orders" value={`${(a.orders ?? []).length} trades`} />
                </div>
              </div>
            </div>
          )}

          {/* ALLOCATION TAB */}
          {activeTab === "allocation" && a?.portfolio && (
            <div className="space-y-6 fade-in">
              <div className="card overflow-x-auto">
                <h3 className="text-sm font-semibold mb-4" style={{ color: "var(--text)" }}>
                  Target Allocation
                </h3>
                <table className="w-full text-sm">
                  <thead>
                    <tr>
                      <th className="table-header pb-3">Ticker</th>
                      <th className="table-header pb-3 text-right">Weight</th>
                      <th className="table-header pb-3 text-right">Shares</th>
                      <th className="table-header pb-3 text-right">Price</th>
                      <th className="table-header pb-3 text-right">Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(a.portfolio.positions as Record<string, any>)
                      .sort(([, a], [, b]) => (b as any).marketValue - (a as any).marketValue)
                      .map(([ticker, pos]) => (
                        <tr key={ticker} className="border-t" style={{ borderColor: "var(--border)" }}>
                          <td className="py-2.5 font-semibold text-sm">{ticker}</td>
                          <td className="py-2.5 text-right mono text-xs">{((pos as any).actualWeight * 100).toFixed(1)}%</td>
                          <td className="py-2.5 text-right mono text-xs">{(pos as any).shares}</td>
                          <td className="py-2.5 text-right mono text-xs">${(pos as any).price?.toFixed(2)}</td>
                          <td className="py-2.5 text-right mono text-xs font-semibold">${fmtNum((pos as any).marketValue)}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <AssetClassCard title="Equities" positions={a.portfolio.positions}
                  tickers={["SPY","VT","XLK","XLF","XLE","XLV","EFA","EEM","IWM"]} color="var(--accent)" />
                <AssetClassCard title="Fixed Income" positions={a.portfolio.positions}
                  tickers={["BND","TLT","TIP"]} color="var(--green)" />
                <AssetClassCard title="Real Assets" positions={a.portfolio.positions}
                  tickers={["GLD","VNQ","DBC"]} color="var(--yellow)" />
              </div>
            </div>
          )}

          {/* TRADES TAB */}
          {activeTab === "trades" && a?.orders && (
            <div className="space-y-4 fade-in">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold" style={{ color: "var(--text)" }}>IBKR Trade Orders</h3>
                <button onClick={copyCommands} className="btn-primary text-xs">
                  {copied ? "Copied!" : "Copy Commands"}
                </button>
              </div>

              <div className="card overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr>
                      <th className="table-header pb-3">Action</th>
                      <th className="table-header pb-3">Ticker</th>
                      <th className="table-header pb-3 text-right">Shares</th>
                      <th className="table-header pb-3 text-right">Price</th>
                      <th className="table-header pb-3 text-right">Notional</th>
                      <th className="table-header pb-3 text-right">Comm.</th>
                      <th className="table-header pb-3">Command</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(a.orders as any[]).map((o: any, i: number) => (
                      <tr key={i} className="border-t" style={{ borderColor: "var(--border)" }}>
                        <td className="py-2.5">
                          <span className={o.action === "BUY" ? "badge-green" : "badge-red"}>{o.action}</span>
                        </td>
                        <td className="py-2.5 font-semibold">{o.ticker}</td>
                        <td className="py-2.5 text-right mono text-xs">{o.shares}</td>
                        <td className="py-2.5 text-right mono text-xs">${o.price?.toFixed(2)}</td>
                        <td className="py-2.5 text-right mono text-xs">${fmtNum(o.notional)}</td>
                        <td className="py-2.5 text-right mono text-xs">${o.commission?.toFixed(2)}</td>
                        <td className="py-2.5 mono text-[11px]" style={{ color: "var(--accent-light)" }}>{o.ibkrCommand}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="card">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[11px] font-semibold uppercase tracking-widest" style={{ color: "var(--text-muted)" }}>
                    Command Block
                  </span>
                  <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>Copy/Paste to IBKR TWS</span>
                </div>
                <pre className="command-block">{(a.orders as any[]).map((o: any) => o.ibkrCommand).join("\n")}</pre>
              </div>

              {a.currency && (
                <div className="card">
                  <span className="text-[11px] font-semibold uppercase tracking-widest" style={{ color: "var(--text-muted)" }}>
                    FX Conversion
                  </span>
                  <pre className="command-block mt-2">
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
            <div className="card overflow-x-auto fade-in">
              <h3 className="text-sm font-semibold mb-4" style={{ color: "var(--text)" }}>Technical Signals</h3>
              <table className="w-full text-sm">
                <thead>
                  <tr>
                    <th className="table-header pb-3">Ticker</th>
                    <th className="table-header pb-3">Trend</th>
                    <th className="table-header pb-3">Momentum</th>
                    <th className="table-header pb-3 text-right">Score</th>
                    <th className="table-header pb-3 text-right">RSI</th>
                    <th className="table-header pb-3 text-right">MACD</th>
                    <th className="table-header pb-3 text-right">Stoch K</th>
                  </tr>
                </thead>
                <tbody>
                  {(a.signals as any[]).map((s: any) => (
                    <tr key={s.ticker} className="border-t" style={{ borderColor: "var(--border)" }}>
                      <td className="py-2.5 font-semibold">{s.ticker}</td>
                      <td className="py-2.5">
                        <span className={s.trend === "bullish" ? "badge-green" : s.trend === "bearish" ? "badge-red" : "badge-neutral"}>
                          {s.trend}
                        </span>
                      </td>
                      <td className="py-2.5">
                        <span className={s.momentum === "strong" ? "badge-green" : "badge-neutral"}>{s.momentum}</span>
                      </td>
                      <td className={`py-2.5 text-right mono text-xs font-semibold ${s.signalScore > 0 ? "text-emerald-400" : s.signalScore < 0 ? "text-rose-400" : ""}`}>
                        {s.signalScore > 0 ? "+" : ""}{s.signalScore?.toFixed(3)}
                      </td>
                      <td className={`py-2.5 text-right mono text-xs ${s.rsi > 70 ? "text-rose-400" : s.rsi < 30 ? "text-emerald-400" : ""}`}>
                        {s.rsi?.toFixed(1)}
                      </td>
                      <td className="py-2.5 text-right mono text-xs">{s.macdHistogram?.toFixed(4)}</td>
                      <td className="py-2.5 text-right mono text-xs">{s.stochK?.toFixed(1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="text-[11px] mt-4 pt-3 border-t" style={{ color: "var(--text-muted)", borderColor: "var(--border)" }}>
                RSI &gt;70 overbought | &lt;30 oversold. Score: -1 (bearish) to +1 (bullish).
              </p>
            </div>
          )}

          {/* BACKTEST TAB */}
          {activeTab === "backtest" && (
            <div className="space-y-4 fade-in">
              {backtestLoading ? (
                <Loader text="Running 5-year backtest across all tiers..." />
              ) : !b ? (
                <EmptyState onClick={fetchBacktest} label="Run Backtest" />
              ) : b.error ? (
                <ErrorCard message={b.error} />
              ) : (
                <div className="card">
                  <h3 className="text-sm font-semibold mb-1" style={{ color: "var(--text)" }}>5-Year Backtest</h3>
                  <p className="text-[11px] mb-4 mono" style={{ color: "var(--text-muted)" }}>
                    {b.period?.start} to {b.period?.end} | {b.dataPoints} data points
                  </p>
                  <table className="w-full text-sm">
                    <thead>
                      <tr>
                        <th className="table-header pb-3">Tier</th>
                        <th className="table-header pb-3 text-right">Total</th>
                        <th className="table-header pb-3 text-right">Annual</th>
                        <th className="table-header pb-3 text-right">Vol</th>
                        <th className="table-header pb-3 text-right">Sharpe</th>
                        <th className="table-header pb-3 text-right">Sortino</th>
                        <th className="table-header pb-3 text-right">Max DD</th>
                        <th className="table-header pb-3 text-right">Final</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(b.results as any[])?.map((r: any) => (
                        <tr key={r.tier} className={`border-t ${r.tier === tier ? "" : ""}`}
                          style={{
                            borderColor: "var(--border)",
                            background: r.tier === tier ? "var(--accent-glow)" : undefined,
                          }}
                        >
                          <td className="py-2.5 font-semibold">{r.tier}</td>
                          <td className={`py-2.5 text-right mono text-xs font-semibold ${r.metrics.totalReturnPct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                            {r.metrics.totalReturnPct >= 0 ? "+" : ""}{r.metrics.totalReturnPct.toFixed(1)}%
                          </td>
                          <td className="py-2.5 text-right mono text-xs">{r.metrics.annualReturnPct.toFixed(1)}%</td>
                          <td className="py-2.5 text-right mono text-xs">{r.metrics.annualVolPct.toFixed(1)}%</td>
                          <td className="py-2.5 text-right mono text-xs font-semibold">{r.metrics.sharpeRatio.toFixed(2)}</td>
                          <td className="py-2.5 text-right mono text-xs">{r.metrics.sortinoRatio.toFixed(2)}</td>
                          <td className="py-2.5 text-right mono text-xs text-rose-400">{r.metrics.maxDrawdownPct.toFixed(1)}%</td>
                          <td className="py-2.5 text-right mono text-xs font-semibold">${fmtNum(r.metrics.finalValueUsd)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* CURRENCY TAB */}
          {activeTab === "currency" && a?.currency && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 fade-in">
              <div className="card">
                <h3 className="text-sm font-semibold mb-4" style={{ color: "var(--text)" }}>Currency Strategy</h3>
                <div className="space-y-3 text-sm">
                  <Row label="Total ILS" value={`${(a.currency as any).totalIls?.toLocaleString()} ILS`} />
                  <Row label="USD Equivalent" value={`$${fmtNum((a.currency as any).totalUsdEquivalent)}`} />
                  <Row label="Convert to USD" value={`$${fmtNum((a.currency as any).usdToConvert)}`} />
                  <Row label="Keep as ILS" value={`${(a.currency as any).ilsToKeep?.toLocaleString()} ILS`} />
                  <Row label="FX Cost" value={`$${(a.currency as any).fxCost?.toFixed(2)}`} />
                  <Row label="USD Margin" value={`${(a.currency as any).usdMarginRate?.toFixed(2)}%`} />
                  <Row label="ILS Margin" value={`${(a.currency as any).ilsMarginRate?.toFixed(3)}%`} />
                </div>
                <div className="mt-4 p-3 rounded-lg text-xs" style={{ background: "rgba(255,255,255,0.03)", color: "var(--text-secondary)" }}>
                  {(a.currency as any).recommendation}
                </div>
              </div>

              {a.loan && (
                <div className="card">
                  <h3 className="text-sm font-semibold mb-4" style={{ color: "var(--text)" }}>Loan Optimization</h3>
                  <div className="space-y-3 text-sm">
                    <Row label="USD Interest/Year" value={`$${(a.loan as any).usdAnnualInterest?.toFixed(2)}`} />
                    <Row label="ILS Interest/Year" value={`$${(a.loan as any).ilsAnnualInterestUsd?.toFixed(2)}`} />
                    <Row label="Total Interest" value={`$${(a.loan as any).totalAnnualInterestUsd?.toFixed(2)}`} />
                  </div>
                  <div className="mt-4 p-3 rounded-lg text-xs" style={{ background: "rgba(255,255,255,0.03)", color: "var(--text-secondary)" }}>
                    {(a.loan as any).optimization}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TLV / ILS TAB */}
          {activeTab === "tlv" && (
            <div className="space-y-4 fade-in">
              {tlvLoading ? (
                <Loader text="Fetching TLV market data..." />
              ) : !tlvData ? (
                <EmptyState onClick={fetchTlv} label="Load TLV Portfolio" />
              ) : tlvData.error ? (
                <ErrorCard message={tlvData.error} />
              ) : (
                <>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                    <StatCard label="ILS Capital" value={`${fmtNum(tlvData.ilsCapital)} ₪`} trend="neutral" />
                    <StatCard label="ILS Allocation" value={`${tlvData.ilsAllocationPct}%`} trend="neutral" />
                    <StatCard label="Hedged US" value={`${tlvData.plan?.hedgedUsExposurePct?.toFixed(1)}%`} trend="accent" />
                    <StatCard label="Local Exposure" value={`${tlvData.plan?.localExposurePct?.toFixed(1)}%`} trend="neutral" />
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <ExposureCard title="Hedged US ETFs" value={`${tlvData.plan?.hedgedUsExposurePct?.toFixed(1)}%`}
                      desc="NASDAQ/S&P hedged to ILS" color="var(--accent)" />
                    <ExposureCard title="Israeli Local" value={`${tlvData.plan?.localExposurePct?.toFixed(1)}%`}
                      desc="TA-35, TA-125, stocks" color="var(--green)" />
                    <ExposureCard title="Israeli Bonds" value={`${tlvData.plan?.bondExposurePct?.toFixed(1)}%`}
                      desc="Shahar, Corp, CPI Galil" color="var(--yellow)" />
                  </div>

                  <div className="card overflow-x-auto">
                    <h3 className="text-sm font-semibold mb-4" style={{ color: "var(--text)" }}>TLV Positions (ILS)</h3>
                    <table className="w-full text-sm">
                      <thead>
                        <tr>
                          <th className="table-header pb-3">Ticker</th>
                          <th className="table-header pb-3">Name</th>
                          <th className="table-header pb-3">Type</th>
                          <th className="table-header pb-3 text-right">Weight</th>
                          <th className="table-header pb-3 text-right">Shares</th>
                          <th className="table-header pb-3 text-right">Price</th>
                          <th className="table-header pb-3 text-right">Value</th>
                        </tr>
                      </thead>
                      <tbody>
                        {tlvData.plan?.positions && Object.entries(tlvData.plan.positions as Record<string, any>)
                          .sort(([, a], [, b]) => (b as any).marketValueIls - (a as any).marketValueIls)
                          .map(([ticker, pos]: [string, any]) => (
                            <tr key={ticker} className="border-t" style={{ borderColor: "var(--border)" }}>
                              <td className="py-2.5 mono text-[11px]">{ticker}</td>
                              <td className="py-2.5 text-xs">{pos.name}</td>
                              <td className="py-2.5">
                                <span className={pos.assetType === "hedged_etf" ? "badge-green" : "badge-neutral"}>
                                  {pos.assetType?.replace("_", " ")}
                                </span>
                              </td>
                              <td className="py-2.5 text-right mono text-xs">{(pos.actualWeight * 100).toFixed(1)}%</td>
                              <td className="py-2.5 text-right mono text-xs">{pos.shares}</td>
                              <td className="py-2.5 text-right mono text-xs">{pos.priceIls?.toLocaleString()}</td>
                              <td className="py-2.5 text-right mono text-xs font-semibold">{fmtNum(pos.marketValueIls)} ₪</td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>

                  {tlvData.orders?.length > 0 && (
                    <div className="card overflow-x-auto">
                      <h3 className="text-sm font-semibold mb-4" style={{ color: "var(--text)" }}>TASE Trade Orders</h3>
                      <table className="w-full text-sm">
                        <thead>
                          <tr>
                            <th className="table-header pb-3">Action</th>
                            <th className="table-header pb-3">Name</th>
                            <th className="table-header pb-3 text-right">Shares</th>
                            <th className="table-header pb-3 text-right">Price</th>
                            <th className="table-header pb-3 text-right">Notional</th>
                            <th className="table-header pb-3 text-right">Comm.</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(tlvData.orders as any[]).map((o: any, i: number) => (
                            <tr key={i} className="border-t" style={{ borderColor: "var(--border)" }}>
                              <td className="py-2.5"><span className="badge-green">{o.action}</span></td>
                              <td className="py-2.5 text-xs">{o.name}</td>
                              <td className="py-2.5 text-right mono text-xs">{o.shares}</td>
                              <td className="py-2.5 text-right mono text-xs">{o.priceIls?.toLocaleString()}</td>
                              <td className="py-2.5 text-right mono text-xs">{fmtNum(o.notionalIls)} ₪</td>
                              <td className="py-2.5 text-right mono text-xs">{o.commissionIls?.toFixed(2)} ₪</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {tlvData.signals?.length > 0 && (
                    <div className="card overflow-x-auto">
                      <h3 className="text-sm font-semibold mb-4" style={{ color: "var(--text)" }}>TLV Signals</h3>
                      <table className="w-full text-sm">
                        <thead>
                          <tr>
                            <th className="table-header pb-3">Ticker</th>
                            <th className="table-header pb-3">Trend</th>
                            <th className="table-header pb-3 text-right">Score</th>
                            <th className="table-header pb-3 text-right">RSI</th>
                            <th className="table-header pb-3 text-right">Stoch K</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(tlvData.signals as any[]).map((s: any) => (
                            <tr key={s.ticker} className="border-t" style={{ borderColor: "var(--border)" }}>
                              <td className="py-2.5 font-semibold">{s.ticker}</td>
                              <td className="py-2.5">
                                <span className={s.trend === "bullish" ? "badge-green" : s.trend === "bearish" ? "badge-red" : "badge-neutral"}>
                                  {s.trend}
                                </span>
                              </td>
                              <td className={`py-2.5 text-right mono text-xs font-semibold ${s.signalScore > 0 ? "text-emerald-400" : s.signalScore < 0 ? "text-rose-400" : ""}`}>
                                {s.signalScore > 0 ? "+" : ""}{s.signalScore?.toFixed(3)}
                              </td>
                              <td className="py-2.5 text-right mono text-xs">{s.rsi?.toFixed(1)}</td>
                              <td className="py-2.5 text-right mono text-xs">{s.stochK?.toFixed(1)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* MULTI-TIMEFRAME TAB */}
          {activeTab === "mtf" && (
            <div className="space-y-4 fade-in">
              {mtfLoading ? (
                <Loader text="Running multi-timeframe analysis..." />
              ) : !mtfData ? (
                <EmptyState onClick={fetchMtf} label="Run Multi-TF Analysis" />
              ) : mtfData.error ? (
                <ErrorCard message={mtfData.error} />
              ) : (
                <>
                  <div className="card overflow-x-auto">
                    <h3 className="text-sm font-semibold mb-1" style={{ color: "var(--text)" }}>Multi-Timeframe Signals</h3>
                    <p className="text-[11px] mb-4 mono" style={{ color: "var(--text-muted)" }}>
                      {mtfData.dataPoints} data points | {mtfData.period?.start} to {mtfData.period?.end}
                    </p>
                    <table className="w-full text-sm">
                      <thead>
                        <tr>
                          <th className="table-header pb-3">Ticker</th>
                          <th className="table-header pb-3">Daily</th>
                          <th className="table-header pb-3 text-right">D</th>
                          <th className="table-header pb-3">Weekly</th>
                          <th className="table-header pb-3 text-right">W</th>
                          <th className="table-header pb-3">Monthly</th>
                          <th className="table-header pb-3 text-right">M</th>
                          <th className="table-header pb-3 text-right">Comp.</th>
                          <th className="table-header pb-3">Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(mtfData.multiTimeframeSignals as any[])?.map((s: any) => (
                          <tr key={s.ticker} className="border-t" style={{ borderColor: "var(--border)" }}>
                            <td className="py-2.5 font-semibold">{s.ticker}</td>
                            <td className="py-2.5"><TrendBadge trend={s.daily?.trend} /></td>
                            <td className="py-2.5 text-right mono text-xs">{s.daily?.score?.toFixed(3)}</td>
                            <td className="py-2.5"><TrendBadge trend={s.weekly?.trend} /></td>
                            <td className="py-2.5 text-right mono text-xs">{s.weekly?.score?.toFixed(3)}</td>
                            <td className="py-2.5"><TrendBadge trend={s.monthly?.trend} /></td>
                            <td className="py-2.5 text-right mono text-xs">{s.monthly?.score?.toFixed(3)}</td>
                            <td className={`py-2.5 text-right mono text-xs font-bold ${s.composite > 0 ? "text-emerald-400" : s.composite < 0 ? "text-rose-400" : ""}`}>
                              {s.composite > 0 ? "+" : ""}{s.composite?.toFixed(3)}
                            </td>
                            <td className="py-2.5">
                              <span className={
                                s.recommendation?.includes("buy") ? "badge-green" :
                                s.recommendation?.includes("sell") ? "badge-red" : "badge-neutral"
                              }>
                                {s.recommendation?.replace("_", " ").toUpperCase()}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="card overflow-x-auto">
                    <h3 className="text-sm font-semibold mb-1" style={{ color: "var(--text)" }}>Investment Policy Evaluation</h3>
                    <p className="text-[11px] mb-4" style={{ color: "var(--text-muted)" }}>
                      Walk-forward backtest per risk tier across holding periods. Best/worst by Sharpe.
                    </p>
                    <table className="w-full text-sm">
                      <thead>
                        <tr>
                          <th className="table-header pb-3">Period</th>
                          <th className="table-header pb-3 text-right">Return</th>
                          <th className="table-header pb-3 text-right">Vol</th>
                          <th className="table-header pb-3 text-right">Sharpe</th>
                          <th className="table-header pb-3 text-right">Sortino</th>
                          <th className="table-header pb-3 text-right">Max DD</th>
                          <th className="table-header pb-3">Best</th>
                          <th className="table-header pb-3">Worst</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(mtfData.timeframeBacktests as any[])?.map((tf: any) => (
                          <tr key={tf.timeframe} className="border-t" style={{ borderColor: "var(--border)" }}>
                            <td className="py-2.5 font-semibold">{tf.timeframe}</td>
                            <td className={`py-2.5 text-right mono text-xs font-semibold ${tf.metrics?.annualReturnPct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                              {tf.metrics?.annualReturnPct?.toFixed(1)}%
                            </td>
                            <td className="py-2.5 text-right mono text-xs">{tf.metrics?.annualVolPct?.toFixed(1)}%</td>
                            <td className="py-2.5 text-right mono text-xs font-semibold">{tf.metrics?.sharpeRatio?.toFixed(2)}</td>
                            <td className="py-2.5 text-right mono text-xs">{tf.metrics?.sortinoRatio?.toFixed(2)}</td>
                            <td className="py-2.5 text-right mono text-xs text-rose-400">{tf.metrics?.maxDrawdownPct?.toFixed(1)}%</td>
                            <td className="py-2.5"><span className="badge-green">{tf.bestTier}</span></td>
                            <td className="py-2.5"><span className="badge-red">{tf.worstTier}</span></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}

          {/* ALGO INDICATORS TAB */}
          {activeTab === "algo" && (
            <div className="space-y-4 fade-in">
              {mtfLoading ? (
                <Loader text="Computing algo indicators..." />
              ) : !mtfData?.algoIndicators ? (
                <EmptyState onClick={fetchMtf} label="Load Algo Indicators" />
              ) : (
                <>
                  <div className="card overflow-x-auto">
                    <h3 className="text-sm font-semibold mb-1" style={{ color: "var(--text)" }}>Algo Trading Indicators</h3>
                    <p className="text-[11px] mb-4" style={{ color: "var(--text-muted)" }}>
                      TA-Lib / pandas-ta equivalent: ATR, ADX, Williams %R, CCI, Ichimoku, Bollinger, Volatility
                    </p>
                    <table className="w-full text-sm">
                      <thead>
                        <tr>
                          <th className="table-header pb-3">Ticker</th>
                          <th className="table-header pb-3 text-right">ATR</th>
                          <th className="table-header pb-3 text-right">ADX</th>
                          <th className="table-header pb-3 text-right">W%R</th>
                          <th className="table-header pb-3 text-right">CCI</th>
                          <th className="table-header pb-3">Ichimoku</th>
                          <th className="table-header pb-3 text-right">BB %B</th>
                          <th className="table-header pb-3 text-right">Vol</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(mtfData.algoIndicators as any[])?.map((ind: any) => (
                          <tr key={ind.ticker} className="border-t" style={{ borderColor: "var(--border)" }}>
                            <td className="py-2.5 font-semibold">{ind.ticker}</td>
                            <td className="py-2.5 text-right mono text-xs">{ind.atr14?.toFixed(2)}</td>
                            <td className={`py-2.5 text-right mono text-xs font-semibold ${ind.adx14 > 25 ? "text-emerald-400" : ind.adx14 < 15 ? "text-rose-400" : ""}`}>
                              {ind.adx14?.toFixed(1)}
                            </td>
                            <td className={`py-2.5 text-right mono text-xs ${ind.williamsR > -20 ? "text-rose-400" : ind.williamsR < -80 ? "text-emerald-400" : ""}`}>
                              {ind.williamsR?.toFixed(1)}
                            </td>
                            <td className={`py-2.5 text-right mono text-xs ${ind.cci20 > 100 ? "text-rose-400" : ind.cci20 < -100 ? "text-emerald-400" : ""}`}>
                              {ind.cci20?.toFixed(1)}
                            </td>
                            <td className="py-2.5"><TrendBadge trend={ind.ichimoku?.signal} /></td>
                            <td className={`py-2.5 text-right mono text-xs ${ind.bollingerBands?.percentB > 0.8 ? "text-rose-400" : ind.bollingerBands?.percentB < 0.2 ? "text-emerald-400" : ""}`}>
                              {(ind.bollingerBands?.percentB * 100)?.toFixed(1)}%
                            </td>
                            <td className="py-2.5 text-right mono text-xs">{ind.volatility20d?.toFixed(1)}%</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="mt-4 pt-3 border-t grid grid-cols-2 md:grid-cols-4 gap-2 text-[10px]" style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}>
                      <span>ADX &gt;25 strong trend</span>
                      <span>W%R &gt;-20 overbought</span>
                      <span>CCI &gt;100 overbought</span>
                      <span>BB%B &gt;80% upper band</span>
                    </div>
                  </div>

                  <div className="card">
                    <h3 className="text-sm font-semibold mb-4" style={{ color: "var(--text)" }}>Ichimoku Cloud</h3>
                    <div className="grid grid-cols-3 md:grid-cols-5 gap-2">
                      {(mtfData.algoIndicators as any[])?.map((ind: any) => (
                        <div key={ind.ticker} className="text-center p-3 rounded-lg" style={{ background: "rgba(255,255,255,0.02)" }}>
                          <div className="text-[11px] font-semibold tracking-wide" style={{ color: "var(--text-secondary)" }}>{ind.ticker}</div>
                          <div className={`text-sm font-bold mt-1 ${
                            ind.ichimoku?.signal === "bullish" ? "text-emerald-400" :
                            ind.ichimoku?.signal === "bearish" ? "text-rose-400" : ""
                          }`}>
                            {ind.ichimoku?.signal?.toUpperCase()}
                          </div>
                          <div className="text-[10px] mono mt-0.5" style={{ color: "var(--text-muted)" }}>
                            T:{ind.ichimoku?.tenkan?.toFixed(0)} K:{ind.ichimoku?.kijun?.toFixed(0)}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}

      <div className="text-[11px] text-center py-8" style={{ color: "var(--text-muted)" }}>
        Quantitative analysis tool. Not financial advice. Past performance ≠ future results. Data: Yahoo Finance + IBKR.
      </div>
    </div>
  );
}

/* ─── Shared Components ─── */

function StatCard({ label, value, trend }: { label: string; value: string; trend: "up" | "down" | "neutral" | "accent" }) {
  return (
    <div className="card">
      <div className="stat-label">{label}</div>
      <div className="stat-value" style={trend === "accent" ? { color: "var(--accent-light)" } : undefined}>
        {value}
      </div>
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-[11px] font-medium" style={{ color: "var(--text-muted)" }}>{label}</div>
      <div className="text-sm font-semibold mt-0.5">{value}</div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between items-center py-1 border-b" style={{ borderColor: "rgba(255,255,255,0.03)" }}>
      <span className="text-xs" style={{ color: "var(--text-muted)" }}>{label}</span>
      <span className="mono text-xs font-semibold">{value}</span>
    </div>
  );
}

function TrendBadge({ trend }: { trend: string }) {
  return (
    <span className={trend === "bullish" ? "badge-green" : trend === "bearish" ? "badge-red" : "badge-neutral"}>
      {trend}
    </span>
  );
}

function ExposureCard({ title, value, desc, color }: { title: string; value: string; desc: string; color: string }) {
  return (
    <div className="card">
      <div className="flex items-center gap-2 mb-2">
        <div className="w-2.5 h-2.5 rounded-full" style={{ background: color }} />
        <span className="text-sm font-semibold">{title}</span>
      </div>
      <div className="text-2xl font-bold tracking-tight">{value}</div>
      <p className="text-[11px] mt-1" style={{ color: "var(--text-muted)" }}>{desc}</p>
    </div>
  );
}

function Loader({ text }: { text: string }) {
  return (
    <div className="text-center py-20" style={{ color: "var(--text-muted)" }}>
      <div className="spinner h-10 w-10 mb-4" style={{ borderColor: "var(--accent)", borderTopColor: "transparent" }} />
      <p className="text-sm">{text}</p>
    </div>
  );
}

function EmptyState({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <div className="text-center py-20">
      <button onClick={onClick} className="btn-primary">{label}</button>
    </div>
  );
}

function ErrorCard({ message }: { message: string }) {
  return <div className="card" style={{ borderColor: "rgba(244,63,94,0.3)" }}><span className="text-rose-400">Error: {String(message)}</span></div>;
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
        <div className="w-2.5 h-2.5 rounded-full" style={{ background: color }} />
        <span className="text-sm font-semibold">{title}</span>
        <span className="text-xs mono ml-auto" style={{ color: "var(--text-muted)" }}>
          {(weight * 100).toFixed(0)}%
        </span>
      </div>
      <div className="text-xl font-bold">${fmtNum(total)}</div>
      <div className="text-[11px] mt-1" style={{ color: "var(--text-muted)" }}>
        {tickers.filter(t => positions[t]?.shares > 0).join(", ")}
      </div>
    </div>
  );
}

function fmtNum(n: number): string {
  if (n == null || isNaN(n)) return "0";
  return n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 });
}
