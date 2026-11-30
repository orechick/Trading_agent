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
  const [dailyData, setDailyData] = useState<AnyData>(null);
  const [screenerData, setScreenerData] = useState<AnyData>(null);
  const [loading, setLoading] = useState(true);
  const [backtestLoading, setBacktestLoading] = useState(false);
  const [tlvLoading, setTlvLoading] = useState(false);
  const [mtfLoading, setMtfLoading] = useState(false);
  const [dailyLoading, setDailyLoading] = useState(false);
  const [screenerLoading, setScreenerLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [activeTab, setActiveTab] = useState<string>("overview");
  const [screenerFilter, setScreenerFilter] = useState("all");
  const [screenerSort, setScreenerSort] = useState("score");

  const fetchAnalysis = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/analysis?tier=${tier}`);
      setAnalysis(await res.json());
    } catch { console.error("Failed to fetch analysis"); }
    setLoading(false);
  }, [tier]);

  const fetchBacktest = useCallback(async () => {
    setBacktestLoading(true);
    try {
      const res = await fetch("/api/backtest");
      setBacktest(await res.json());
    } catch { console.error("Failed to fetch backtest"); }
    setBacktestLoading(false);
  }, []);

  const fetchTlv = useCallback(async () => {
    setTlvLoading(true);
    try {
      const res = await fetch(`/api/tlv-analysis?tier=${tier}&ilsPct=30`);
      setTlvData(await res.json());
    } catch { console.error("Failed to fetch TLV data"); }
    setTlvLoading(false);
  }, [tier]);

  const fetchMtf = useCallback(async () => {
    setMtfLoading(true);
    try {
      const res = await fetch("/api/multi-timeframe");
      setMtfData(await res.json());
    } catch { console.error("Failed to fetch multi-timeframe data"); }
    setMtfLoading(false);
  }, []);

  const fetchDaily = useCallback(async () => {
    setDailyLoading(true);
    try {
      const res = await fetch(`/api/daily-routine?tier=${tier}&markets=us,eu,il`);
      setDailyData(await res.json());
    } catch { console.error("Failed to fetch daily routine"); }
    setDailyLoading(false);
  }, [tier]);

  const fetchScreener = useCallback(async () => {
    setScreenerLoading(true);
    try {
      const res = await fetch(`/api/il-screener?filter=${screenerFilter}&sort=${screenerSort}`);
      setScreenerData(await res.json());
    } catch { console.error("Failed to fetch screener"); }
    setScreenerLoading(false);
  }, [screenerFilter, screenerSort]);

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
    { id: "overview", label: "Overview", icon: "chart" },
    { id: "daily", label: "Daily Routine", icon: "clock" },
    { id: "portfolio", label: "Portfolio", icon: "briefcase" },
    { id: "screener", label: "IL Screener", icon: "search" },
    { id: "allocation", label: "Allocation", icon: "pie" },
    { id: "signals", label: "Signals", icon: "signal" },
    { id: "backtest", label: "Backtest", icon: "trending" },
    { id: "tlv", label: "TLV/TASE", icon: "shekel" },
    { id: "mtf", label: "Multi-TF", icon: "layers" },
    { id: "algo", label: "Algo", icon: "cpu" },
    { id: "research", label: "Research", icon: "book" },
    { id: "trades", label: "Trades", icon: "swap" },
    { id: "currency", label: "FX", icon: "dollar" },
  ];

  return (
    <div className="space-y-5 fade-in">
      {/* Top Bar — Google Finance style */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-semibold uppercase tracking-[0.15em]" style={{ color: "var(--text-muted)" }}>Risk Tier</span>
          <div className="flex rounded-lg overflow-hidden border" style={{ borderColor: "var(--border)" }}>
            {(["conservative", "moderate", "aggressive"] as RiskTier[]).map((t) => (
              <button
                key={t}
                onClick={() => setTier(t)}
                className={`px-3 py-1.5 text-xs font-semibold transition-all duration-200 ${
                  tier === t ? "text-white" : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                }`}
                style={tier === t ? { background: "linear-gradient(135deg, var(--accent), #6366f1)" } : { background: "transparent" }}
              >
                {t.charAt(0).toUpperCase() + t.slice(1)}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-2 ml-auto">
          <button onClick={fetchAnalysis} className="btn-outline text-xs flex items-center gap-1.5">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M21.5 2v6h-6M2.5 22v-6h6M2 11.5a10 10 0 0 1 18.8-4.3M22 12.5a10 10 0 0 1-18.8 4.3" /></svg>
            Refresh
          </button>
        </div>
      </div>

      {/* Tab Navigation — TradingView style horizontal scroll */}
      <div className="flex gap-1 overflow-x-auto pb-1 -mx-1 px-1 scrollbar-hide">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => {
              setActiveTab(tab.id);
              if (tab.id === "backtest" && !backtest) fetchBacktest();
              if (tab.id === "tlv" && !tlvData) fetchTlv();
              if ((tab.id === "mtf" || tab.id === "algo") && !mtfData) fetchMtf();
              if (tab.id === "daily" && !dailyData) fetchDaily();
              if (tab.id === "screener" && !screenerData) fetchScreener();
            }}
            className={activeTab === tab.id ? "tab-pill-active" : "tab-pill"}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {loading && activeTab === "overview" ? (
        <Loader text="Fetching live market data..." />
      ) : a?.error && activeTab === "overview" ? (
        <ErrorCard message={String(a.error)} />
      ) : (
        <div className="fade-in">

          {/* ═══ OVERVIEW TAB ═══ */}
          {activeTab === "overview" && a && (
            <div className="space-y-5">
              {/* Hero Stats Row — Google Finance style */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <StatCard label="Net Liquidation" value={`$${fmtNum(a.totalUsd)}`} sub={`${fmtNum(a.totalUsd * (a.fxRate ?? 3.33))} ILS`} />
                <StatCard label="USD/ILS" value={a.fxRate?.toFixed(4) ?? "—"} sub="Live FX Rate" />
                <StatCard label="Risk Tier" value={tier.charAt(0).toUpperCase() + tier.slice(1)} sub={`Target Vol ${(a.portfolio?.targetVolPct ?? 0).toFixed(0)}%`} accent />
                <StatCard label="Positions" value={`${Object.keys(a.portfolio?.positions ?? {}).filter((k: string) => k !== "CASH").length}`} sub={`${(a.orders ?? []).length} pending orders`} />
              </div>

              {/* Market Ticker Strip — TradingView style */}
              <div className="card !p-3">
                <div className="flex items-center gap-6 overflow-x-auto scrollbar-hide">
                  {a.quotes && Object.entries(a.quotes as Record<string, any>).slice(0, 15).map(([ticker, q]) => {
                    const pct = (q as any).changePct ?? 0;
                    const isUp = pct >= 0;
                    return (
                      <div key={ticker} className="flex items-center gap-2 shrink-0">
                        <span className="text-[11px] font-bold" style={{ color: "var(--text-secondary)" }}>{ticker}</span>
                        <span className="text-[12px] font-bold mono">${(q as any).price?.toFixed(2)}</span>
                        <span className={`text-[11px] font-bold mono px-1.5 py-0.5 rounded ${isUp ? "bg-emerald-500/15 text-emerald-400" : "bg-rose-500/15 text-rose-400"}`}>
                          {isUp ? "+" : ""}{pct.toFixed(2)}%
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Portfolio Summary + Market Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="lg:col-span-2 card">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-sm font-bold">Market Overview</h3>
                    <span className="text-[10px] mono" style={{ color: "var(--text-muted)" }}>{new Date().toLocaleDateString()}</span>
                  </div>
                  <div className="grid grid-cols-3 md:grid-cols-5 gap-2">
                    {a.quotes && Object.entries(a.quotes as Record<string, any>).slice(0, 15).map(([ticker, q]) => {
                      const pct = (q as any).changePct ?? 0;
                      const isUp = pct >= 0;
                      return (
                        <div key={ticker} className="rounded-lg p-2.5 text-center hover:bg-white/5 transition-colors cursor-pointer" style={{ background: "rgba(255,255,255,0.02)" }}>
                          <div className="text-[11px] font-bold tracking-wide" style={{ color: "var(--text-secondary)" }}>{ticker}</div>
                          <div className="text-sm font-bold mono mt-0.5">${(q as any).price?.toFixed(2)}</div>
                          <div className={`text-[11px] font-bold mono ${isUp ? "text-emerald-400" : "text-rose-400"}`}>
                            {isUp ? "+" : ""}{pct.toFixed(2)}%
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
                <div className="card">
                  <h3 className="text-sm font-bold mb-3">Portfolio</h3>
                  <p className="text-[11px] mb-4" style={{ color: "var(--text-muted)" }}>{a.portfolio?.description}</p>
                  <div className="space-y-3">
                    <MiniStat label="ETF Positions" value={`${Object.keys(a.portfolio?.positions ?? {}).filter((k: string) => k !== "CASH").length}`} />
                    <MiniStat label="Commission" value={`$${(a.portfolio?.totalCommissionUsd ?? 0).toFixed(2)}`} />
                    <MiniStat label="Orders" value={`${(a.orders ?? []).length} trades`} />
                  </div>
                  <div className="mt-4 grid grid-cols-3 gap-2">
                    <AssetDot label="Equity" color="var(--accent)" positions={a.portfolio?.positions} tickers={["SPY","VT","XLK","XLF","XLE","XLV","EFA","EEM","IWM"]} />
                    <AssetDot label="Bonds" color="var(--green)" positions={a.portfolio?.positions} tickers={["BND","TLT","TIP"]} />
                    <AssetDot label="Real" color="var(--yellow)" positions={a.portfolio?.positions} tickers={["GLD","VNQ","DBC"]} />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ═══ DAILY ROUTINE TAB ═══ */}
          {activeTab === "daily" && (
            <div className="space-y-4 fade-in">
              {dailyLoading ? (
                <Loader text="Running multi-market daily analysis (US, EU, IL)..." />
              ) : !dailyData ? (
                <EmptyState onClick={fetchDaily} label="Run Daily Routine" desc="Analyze US, European, and Israeli markets" />
              ) : dailyData.error ? (
                <ErrorCard message={dailyData.error} />
              ) : (
                <>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    <StatCard label="Markets Analyzed" value={`${(dailyData.marketSummaries ?? []).length}`} sub="US + EU + IL" />
                    <StatCard label="Total Signals" value={`${dailyData.globalSignalCount?.total ?? 0}`} sub={`${dailyData.globalSignalCount?.bullish ?? 0} bullish / ${dailyData.globalSignalCount?.bearish ?? 0} bearish`} />
                    <StatCard label="USD/ILS" value={dailyData.fxRates?.["USD/ILS"]?.toFixed(4) ?? "—"} sub="FX Rate" />
                    <StatCard label="EUR/USD" value={dailyData.fxRates?.["EUR/USD"]?.toFixed(4) ?? "—"} sub="FX Rate" />
                  </div>

                  {/* Market Summaries */}
                  {(dailyData.marketSummaries as any[])?.map((ms: any) => (
                    <div key={ms.market} className="card">
                      <div className="flex items-center justify-between mb-3">
                        <div className="flex items-center gap-2">
                          <span className={`w-2.5 h-2.5 rounded-full ${ms.isOpen ? "bg-emerald-400 animate-pulse" : "bg-gray-500"}`} />
                          <h3 className="text-sm font-bold">{ms.label}</h3>
                          <span className="badge-neutral text-[10px]">{ms.tickerCount} tickers</span>
                        </div>
                        <SentimentBadge sentiment={ms.marketSentiment} />
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                          <div className="text-[10px] font-semibold uppercase tracking-widest mb-2" style={{ color: "var(--green)" }}>Top Picks</div>
                          <div className="space-y-1">
                            {(ms.topPicks as any[])?.map((s: any) => (
                              <div key={s.ticker} className="flex items-center justify-between py-1">
                                <span className="text-xs font-bold">{s.ticker}</span>
                                <div className="flex items-center gap-2">
                                  <TrendBadge trend={s.trend} />
                                  <span className="mono text-xs font-bold text-emerald-400">+{s.signalScore?.toFixed(3)}</span>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] font-semibold uppercase tracking-widest mb-2" style={{ color: "var(--red)" }}>Bottom Picks</div>
                          <div className="space-y-1">
                            {(ms.bottomPicks as any[])?.map((s: any) => (
                              <div key={s.ticker} className="flex items-center justify-between py-1">
                                <span className="text-xs font-bold">{s.ticker}</span>
                                <div className="flex items-center gap-2">
                                  <TrendBadge trend={s.trend} />
                                  <span className="mono text-xs font-bold text-rose-400">{s.signalScore?.toFixed(3)}</span>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}

                  {/* Recommendations */}
                  {dailyData.recommendations?.length > 0 && (
                    <div className="card">
                      <h3 className="text-sm font-bold mb-3">Daily Recommendations</h3>
                      <div className="space-y-2">
                        {(dailyData.recommendations as string[]).map((r, i) => (
                          <div key={i} className="flex items-start gap-2 text-xs" style={{ color: "var(--text-secondary)" }}>
                            <span className="text-[var(--accent)] mt-0.5">-</span>
                            <span>{r}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* ═══ VIRTUAL PORTFOLIO TAB ═══ */}
          {activeTab === "portfolio" && (
            <div className="space-y-4 fade-in">
              <PortfolioManager tier={tier} />
            </div>
          )}

          {/* ═══ IL SCREENER TAB ═══ */}
          {activeTab === "screener" && (
            <div className="space-y-4 fade-in">
              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
                <h3 className="text-sm font-bold">Israeli Market Screener</h3>
                <div className="flex gap-1.5 flex-wrap">
                  {["all","etf","stock","bond","bullish","bearish","oversold","overbought"].map((f) => (
                    <button key={f} onClick={() => { setScreenerFilter(f); setScreenerData(null); }}
                      className={screenerFilter === f ? "tab-pill-active !text-[10px] !px-2.5 !py-1" : "tab-pill !text-[10px] !px-2.5 !py-1"}>
                      {f.charAt(0).toUpperCase() + f.slice(1)}
                    </button>
                  ))}
                </div>
                <div className="flex gap-1.5 ml-auto">
                  {["score","change","rsi","volume"].map((s) => (
                    <button key={s} onClick={() => { setScreenerSort(s); setScreenerData(null); }}
                      className={`text-[10px] px-2 py-1 rounded ${screenerSort === s ? "bg-[var(--accent)] text-white" : "text-[var(--text-muted)] hover:text-white"}`}>
                      {s.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>

              {screenerLoading ? (
                <Loader text="Screening TASE assets..." />
              ) : !screenerData ? (
                <EmptyState onClick={fetchScreener} label="Run Screener" desc="Screen Israeli ETFs, stocks, and bonds" />
              ) : screenerData.error ? (
                <ErrorCard message={screenerData.error} />
              ) : (
                <>
                  <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                    <StatCard label="Total Assets" value={`${screenerData.summary?.total ?? 0}`} sub="TASE listed" />
                    <StatCard label="Bullish" value={`${screenerData.summary?.bullish ?? 0}`} sub="Positive trend" />
                    <StatCard label="Bearish" value={`${screenerData.summary?.bearish ?? 0}`} sub="Negative trend" />
                    <StatCard label="Neutral" value={`${screenerData.summary?.neutral ?? 0}`} sub="Mixed signals" />
                    <StatCard label="Avg Score" value={screenerData.summary?.avgScore?.toFixed(3) ?? "0"} sub="Market sentiment" accent />
                  </div>

                  <div className="card overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr>
                          <th className="table-header pb-3">Ticker</th>
                          <th className="table-header pb-3">Name</th>
                          <th className="table-header pb-3">Type</th>
                          <th className="table-header pb-3 text-right">Price</th>
                          <th className="table-header pb-3 text-right">Change</th>
                          <th className="table-header pb-3 text-right">RSI</th>
                          <th className="table-header pb-3 text-right">Score</th>
                          <th className="table-header pb-3">Signal</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(screenerData.results as any[])?.map((r: any) => (
                          <tr key={r.ticker} className="border-t hover:bg-white/[0.02] transition-colors" style={{ borderColor: "var(--border)" }}>
                            <td className="py-2 font-bold text-xs">{r.ticker}</td>
                            <td className="py-2 text-xs truncate max-w-[150px]" style={{ color: "var(--text-secondary)" }}>{r.name}</td>
                            <td className="py-2"><span className="badge-neutral text-[10px]">{r.type?.replace("_", " ")}</span></td>
                            <td className="py-2 text-right mono text-xs font-bold">{r.price?.toFixed(2)}</td>
                            <td className={`py-2 text-right mono text-xs font-bold ${r.changePct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                              {r.changePct >= 0 ? "+" : ""}{r.changePct?.toFixed(2)}%
                            </td>
                            <td className={`py-2 text-right mono text-xs ${r.rsi > 70 ? "text-rose-400" : r.rsi < 30 ? "text-emerald-400" : ""}`}>
                              {r.rsi?.toFixed(1)}
                            </td>
                            <td className={`py-2 text-right mono text-xs font-bold ${r.signalScore > 0 ? "text-emerald-400" : r.signalScore < 0 ? "text-rose-400" : ""}`}>
                              {r.signalScore > 0 ? "+" : ""}{r.signalScore?.toFixed(3)}
                            </td>
                            <td className="py-2">
                              <span className={
                                r.recommendation?.includes("BUY") ? "badge-green" :
                                r.recommendation?.includes("SELL") ? "badge-red" : "badge-neutral"
                              }>
                                {r.recommendation}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}

          {/* ═══ ALLOCATION TAB ═══ */}
          {activeTab === "allocation" && a?.portfolio && (
            <div className="space-y-5 fade-in">
              <div className="card overflow-x-auto">
                <h3 className="text-sm font-bold mb-4">Target Allocation</h3>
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
                        <tr key={ticker} className="border-t hover:bg-white/[0.02]" style={{ borderColor: "var(--border)" }}>
                          <td className="py-2.5 font-bold text-sm">{ticker}</td>
                          <td className="py-2.5 text-right mono text-xs">{((pos as any).actualWeight * 100).toFixed(1)}%</td>
                          <td className="py-2.5 text-right mono text-xs">{(pos as any).shares}</td>
                          <td className="py-2.5 text-right mono text-xs">${(pos as any).price?.toFixed(2)}</td>
                          <td className="py-2.5 text-right mono text-xs font-bold">${fmtNum((pos as any).marketValue)}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <AssetClassCard title="Equities" positions={a.portfolio.positions} tickers={["SPY","VT","XLK","XLF","XLE","XLV","EFA","EEM","IWM"]} color="var(--accent)" />
                <AssetClassCard title="Fixed Income" positions={a.portfolio.positions} tickers={["BND","TLT","TIP"]} color="var(--green)" />
                <AssetClassCard title="Real Assets" positions={a.portfolio.positions} tickers={["GLD","VNQ","DBC"]} color="var(--yellow)" />
              </div>
            </div>
          )}

          {/* ═══ SIGNALS TAB ═══ */}
          {activeTab === "signals" && a?.signals && (
            <div className="card overflow-x-auto fade-in">
              <h3 className="text-sm font-bold mb-4">Technical Signals</h3>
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
                    <tr key={s.ticker} className="border-t hover:bg-white/[0.02]" style={{ borderColor: "var(--border)" }}>
                      <td className="py-2.5 font-bold">{s.ticker}</td>
                      <td className="py-2.5"><TrendBadge trend={s.trend} /></td>
                      <td className="py-2.5"><span className={s.momentum === "strong" ? "badge-green" : "badge-neutral"}>{s.momentum}</span></td>
                      <td className={`py-2.5 text-right mono text-xs font-bold ${s.signalScore > 0 ? "text-emerald-400" : s.signalScore < 0 ? "text-rose-400" : ""}`}>
                        {s.signalScore > 0 ? "+" : ""}{s.signalScore?.toFixed(3)}
                      </td>
                      <td className={`py-2.5 text-right mono text-xs ${s.rsi > 70 ? "text-rose-400" : s.rsi < 30 ? "text-emerald-400" : ""}`}>{s.rsi?.toFixed(1)}</td>
                      <td className="py-2.5 text-right mono text-xs">{s.macdHistogram?.toFixed(4)}</td>
                      <td className="py-2.5 text-right mono text-xs">{s.stochK?.toFixed(1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* ═══ BACKTEST TAB ═══ */}
          {activeTab === "backtest" && (
            <div className="space-y-4 fade-in">
              {backtestLoading ? <Loader text="Running 5-year backtest across all tiers..." /> :
               !b ? <EmptyState onClick={fetchBacktest} label="Run Backtest" desc="5-year historical simulation" /> :
               b.error ? <ErrorCard message={b.error} /> : (
                <div className="card">
                  <h3 className="text-sm font-bold mb-1">5-Year Backtest</h3>
                  <p className="text-[11px] mb-4 mono" style={{ color: "var(--text-muted)" }}>{b.period?.start} to {b.period?.end} | {b.dataPoints} data points</p>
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
                        <tr key={r.tier} className="border-t" style={{ borderColor: "var(--border)", background: r.tier === tier ? "var(--accent-glow)" : undefined }}>
                          <td className="py-2.5 font-bold">{r.tier}</td>
                          <td className={`py-2.5 text-right mono text-xs font-bold ${r.metrics.totalReturnPct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                            {r.metrics.totalReturnPct >= 0 ? "+" : ""}{r.metrics.totalReturnPct.toFixed(1)}%
                          </td>
                          <td className="py-2.5 text-right mono text-xs">{r.metrics.annualReturnPct.toFixed(1)}%</td>
                          <td className="py-2.5 text-right mono text-xs">{r.metrics.annualVolPct.toFixed(1)}%</td>
                          <td className="py-2.5 text-right mono text-xs font-bold">{r.metrics.sharpeRatio.toFixed(2)}</td>
                          <td className="py-2.5 text-right mono text-xs">{r.metrics.sortinoRatio.toFixed(2)}</td>
                          <td className="py-2.5 text-right mono text-xs text-rose-400">{r.metrics.maxDrawdownPct.toFixed(1)}%</td>
                          <td className="py-2.5 text-right mono text-xs font-bold">${fmtNum(r.metrics.finalValueUsd)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* ═══ CURRENCY TAB ═══ */}
          {activeTab === "currency" && a?.currency && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 fade-in">
              <div className="card">
                <h3 className="text-sm font-bold mb-4">Currency Strategy</h3>
                <div className="space-y-3 text-sm">
                  <Row label="Total ILS" value={`${(a.currency as any).totalIls?.toLocaleString()} ILS`} />
                  <Row label="USD Equivalent" value={`$${fmtNum((a.currency as any).totalUsdEquivalent)}`} />
                  <Row label="Convert to USD" value={`$${fmtNum((a.currency as any).usdToConvert)}`} />
                  <Row label="Keep as ILS" value={`${(a.currency as any).ilsToKeep?.toLocaleString()} ILS`} />
                  <Row label="FX Cost" value={`$${(a.currency as any).fxCost?.toFixed(2)}`} />
                </div>
                <div className="mt-4 p-3 rounded-lg text-xs" style={{ background: "rgba(255,255,255,0.03)", color: "var(--text-secondary)" }}>
                  {(a.currency as any).recommendation}
                </div>
              </div>
              {a.loan && (
                <div className="card">
                  <h3 className="text-sm font-bold mb-4">Loan Optimization</h3>
                  <div className="space-y-3 text-sm">
                    <Row label="USD Interest/Yr" value={`$${(a.loan as any).usdAnnualInterest?.toFixed(2)}`} />
                    <Row label="ILS Interest/Yr" value={`$${(a.loan as any).ilsAnnualInterestUsd?.toFixed(2)}`} />
                    <Row label="Total Interest" value={`$${(a.loan as any).totalAnnualInterestUsd?.toFixed(2)}`} />
                  </div>
                  <div className="mt-4 p-3 rounded-lg text-xs" style={{ background: "rgba(255,255,255,0.03)", color: "var(--text-secondary)" }}>
                    {(a.loan as any).optimization}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ═══ TLV / ILS TAB ═══ */}
          {activeTab === "tlv" && (
            <div className="space-y-4 fade-in">
              {tlvLoading ? <Loader text="Fetching TLV market data..." /> :
               !tlvData ? <EmptyState onClick={fetchTlv} label="Load TLV Portfolio" desc="TASE analysis with ILS allocation" /> :
               tlvData.error ? <ErrorCard message={tlvData.error} /> : (
                <>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    <StatCard label="ILS Capital" value={`${fmtNum(tlvData.ilsCapital)} ₪`} sub="Local allocation" />
                    <StatCard label="ILS Weight" value={`${tlvData.ilsAllocationPct}%`} sub="Of total portfolio" />
                    <StatCard label="Hedged US" value={`${tlvData.plan?.hedgedUsExposurePct?.toFixed(1)}%`} sub="ILS-hedged ETFs" accent />
                    <StatCard label="Local" value={`${tlvData.plan?.localExposurePct?.toFixed(1)}%`} sub="TASE instruments" />
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <ExposureCard title="Hedged US ETFs" value={`${tlvData.plan?.hedgedUsExposurePct?.toFixed(1)}%`} desc="NASDAQ/S&P hedged to ILS" color="var(--accent)" />
                    <ExposureCard title="Israeli Local" value={`${tlvData.plan?.localExposurePct?.toFixed(1)}%`} desc="TA-35, TA-125, stocks" color="var(--green)" />
                    <ExposureCard title="Israeli Bonds" value={`${tlvData.plan?.bondExposurePct?.toFixed(1)}%`} desc="Shahar, Corp, CPI Galil" color="var(--yellow)" />
                  </div>

                  <div className="card overflow-x-auto">
                    <h3 className="text-sm font-bold mb-4">TLV Positions (ILS)</h3>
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
                            <tr key={ticker} className="border-t hover:bg-white/[0.02]" style={{ borderColor: "var(--border)" }}>
                              <td className="py-2 mono text-[11px] font-bold">{ticker}</td>
                              <td className="py-2 text-xs" style={{ color: "var(--text-secondary)" }}>{pos.name}</td>
                              <td className="py-2"><span className={pos.assetType === "hedged_etf" ? "badge-green" : "badge-neutral"}>{pos.assetType?.replace("_", " ")}</span></td>
                              <td className="py-2 text-right mono text-xs">{(pos.actualWeight * 100).toFixed(1)}%</td>
                              <td className="py-2 text-right mono text-xs">{pos.shares}</td>
                              <td className="py-2 text-right mono text-xs">{pos.priceIls?.toLocaleString()}</td>
                              <td className="py-2 text-right mono text-xs font-bold">{fmtNum(pos.marketValueIls)} ₪</td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>

                  {tlvData.signals?.length > 0 && (
                    <div className="card overflow-x-auto">
                      <h3 className="text-sm font-bold mb-4">TLV Signals</h3>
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
                            <tr key={s.ticker} className="border-t hover:bg-white/[0.02]" style={{ borderColor: "var(--border)" }}>
                              <td className="py-2 font-bold">{s.ticker}</td>
                              <td className="py-2"><TrendBadge trend={s.trend} /></td>
                              <td className={`py-2 text-right mono text-xs font-bold ${s.signalScore > 0 ? "text-emerald-400" : s.signalScore < 0 ? "text-rose-400" : ""}`}>
                                {s.signalScore > 0 ? "+" : ""}{s.signalScore?.toFixed(3)}
                              </td>
                              <td className="py-2 text-right mono text-xs">{s.rsi?.toFixed(1)}</td>
                              <td className="py-2 text-right mono text-xs">{s.stochK?.toFixed(1)}</td>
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

          {/* ═══ MULTI-TIMEFRAME TAB ═══ */}
          {activeTab === "mtf" && (
            <div className="space-y-4 fade-in">
              {mtfLoading ? <Loader text="Running multi-timeframe analysis..." /> :
               !mtfData ? <EmptyState onClick={fetchMtf} label="Run Multi-TF Analysis" desc="Daily/Weekly/Monthly composite" /> :
               mtfData.error ? <ErrorCard message={mtfData.error} /> : (
                <>
                  <div className="card overflow-x-auto">
                    <h3 className="text-sm font-bold mb-1">Multi-Timeframe Signals</h3>
                    <p className="text-[11px] mb-4 mono" style={{ color: "var(--text-muted)" }}>{mtfData.dataPoints} pts | {mtfData.period?.start} to {mtfData.period?.end}</p>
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
                          <tr key={s.ticker} className="border-t hover:bg-white/[0.02]" style={{ borderColor: "var(--border)" }}>
                            <td className="py-2 font-bold">{s.ticker}</td>
                            <td className="py-2"><TrendBadge trend={s.daily?.trend} /></td>
                            <td className="py-2 text-right mono text-xs">{s.daily?.score?.toFixed(3)}</td>
                            <td className="py-2"><TrendBadge trend={s.weekly?.trend} /></td>
                            <td className="py-2 text-right mono text-xs">{s.weekly?.score?.toFixed(3)}</td>
                            <td className="py-2"><TrendBadge trend={s.monthly?.trend} /></td>
                            <td className="py-2 text-right mono text-xs">{s.monthly?.score?.toFixed(3)}</td>
                            <td className={`py-2 text-right mono text-xs font-bold ${s.composite > 0 ? "text-emerald-400" : s.composite < 0 ? "text-rose-400" : ""}`}>
                              {s.composite > 0 ? "+" : ""}{s.composite?.toFixed(3)}
                            </td>
                            <td className="py-2">
                              <span className={s.recommendation?.includes("buy") ? "badge-green" : s.recommendation?.includes("sell") ? "badge-red" : "badge-neutral"}>
                                {s.recommendation?.replace("_", " ").toUpperCase()}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="card overflow-x-auto">
                    <h3 className="text-sm font-bold mb-1">Investment Policy Evaluation</h3>
                    <p className="text-[11px] mb-4" style={{ color: "var(--text-muted)" }}>Walk-forward backtest per risk tier</p>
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
                            <td className="py-2 font-bold">{tf.timeframe}</td>
                            <td className={`py-2 text-right mono text-xs font-bold ${tf.metrics?.annualReturnPct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                              {tf.metrics?.annualReturnPct?.toFixed(1)}%
                            </td>
                            <td className="py-2 text-right mono text-xs">{tf.metrics?.annualVolPct?.toFixed(1)}%</td>
                            <td className="py-2 text-right mono text-xs font-bold">{tf.metrics?.sharpeRatio?.toFixed(2)}</td>
                            <td className="py-2 text-right mono text-xs">{tf.metrics?.sortinoRatio?.toFixed(2)}</td>
                            <td className="py-2 text-right mono text-xs text-rose-400">{tf.metrics?.maxDrawdownPct?.toFixed(1)}%</td>
                            <td className="py-2"><span className="badge-green">{tf.bestTier}</span></td>
                            <td className="py-2"><span className="badge-red">{tf.worstTier}</span></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}

          {/* ═══ ALGO INDICATORS TAB ═══ */}
          {activeTab === "algo" && (
            <div className="space-y-4 fade-in">
              {mtfLoading ? <Loader text="Computing algo indicators..." /> :
               !mtfData?.algoIndicators ? <EmptyState onClick={fetchMtf} label="Load Algo Indicators" desc="ATR, ADX, Ichimoku, Bollinger, CCI" /> : (
                <>
                  <div className="card overflow-x-auto">
                    <h3 className="text-sm font-bold mb-1">Algo Trading Indicators</h3>
                    <p className="text-[11px] mb-4" style={{ color: "var(--text-muted)" }}>ATR, ADX, Williams %R, CCI, Ichimoku, Bollinger</p>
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
                          <tr key={ind.ticker} className="border-t hover:bg-white/[0.02]" style={{ borderColor: "var(--border)" }}>
                            <td className="py-2 font-bold">{ind.ticker}</td>
                            <td className="py-2 text-right mono text-xs">{ind.atr14?.toFixed(2)}</td>
                            <td className={`py-2 text-right mono text-xs font-bold ${ind.adx14 > 25 ? "text-emerald-400" : ind.adx14 < 15 ? "text-rose-400" : ""}`}>{ind.adx14?.toFixed(1)}</td>
                            <td className={`py-2 text-right mono text-xs ${ind.williamsR > -20 ? "text-rose-400" : ind.williamsR < -80 ? "text-emerald-400" : ""}`}>{ind.williamsR?.toFixed(1)}</td>
                            <td className={`py-2 text-right mono text-xs ${ind.cci20 > 100 ? "text-rose-400" : ind.cci20 < -100 ? "text-emerald-400" : ""}`}>{ind.cci20?.toFixed(1)}</td>
                            <td className="py-2"><TrendBadge trend={ind.ichimoku?.signal} /></td>
                            <td className={`py-2 text-right mono text-xs ${ind.bollingerBands?.percentB > 0.8 ? "text-rose-400" : ind.bollingerBands?.percentB < 0.2 ? "text-emerald-400" : ""}`}>
                              {(ind.bollingerBands?.percentB * 100)?.toFixed(1)}%
                            </td>
                            <td className="py-2 text-right mono text-xs">{ind.volatility20d?.toFixed(1)}%</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="mt-3 pt-3 border-t grid grid-cols-2 md:grid-cols-4 gap-2 text-[10px]" style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}>
                      <span>ADX &gt;25 strong trend</span>
                      <span>W%R &gt;-20 overbought</span>
                      <span>CCI &gt;100 overbought</span>
                      <span>BB%B &gt;80% upper band</span>
                    </div>
                  </div>

                  <div className="card">
                    <h3 className="text-sm font-bold mb-3">Ichimoku Cloud</h3>
                    <div className="grid grid-cols-3 md:grid-cols-5 gap-2">
                      {(mtfData.algoIndicators as any[])?.map((ind: any) => (
                        <div key={ind.ticker} className="text-center p-3 rounded-lg hover:bg-white/5 transition-colors" style={{ background: "rgba(255,255,255,0.02)" }}>
                          <div className="text-[11px] font-bold tracking-wide" style={{ color: "var(--text-secondary)" }}>{ind.ticker}</div>
                          <div className={`text-sm font-bold mt-1 ${ind.ichimoku?.signal === "bullish" ? "text-emerald-400" : ind.ichimoku?.signal === "bearish" ? "text-rose-400" : ""}`}>
                            {ind.ichimoku?.signal?.toUpperCase()}
                          </div>
                          <div className="text-[10px] mono mt-0.5" style={{ color: "var(--text-muted)" }}>T:{ind.ichimoku?.tenkan?.toFixed(0)} K:{ind.ichimoku?.kijun?.toFixed(0)}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* ═══ RESEARCH TAB ═══ */}
          {activeTab === "research" && <ResearchSection />}

          {/* ═══ TRADES TAB ═══ */}
          {activeTab === "trades" && a?.orders && (
            <div className="space-y-4 fade-in">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold">IBKR Trade Orders</h3>
                <button onClick={copyCommands} className="btn-primary text-xs">{copied ? "Copied!" : "Copy Commands"}</button>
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
                      <tr key={i} className="border-t hover:bg-white/[0.02]" style={{ borderColor: "var(--border)" }}>
                        <td className="py-2"><span className={o.action === "BUY" ? "badge-green" : "badge-red"}>{o.action}</span></td>
                        <td className="py-2 font-bold">{o.ticker}</td>
                        <td className="py-2 text-right mono text-xs">{o.shares}</td>
                        <td className="py-2 text-right mono text-xs">${o.price?.toFixed(2)}</td>
                        <td className="py-2 text-right mono text-xs">${fmtNum(o.notional)}</td>
                        <td className="py-2 text-right mono text-xs">${o.commission?.toFixed(2)}</td>
                        <td className="py-2 mono text-[11px]" style={{ color: "var(--accent-light)" }}>{o.ibkrCommand}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="card">
                <span className="text-[10px] font-semibold uppercase tracking-widest" style={{ color: "var(--text-muted)" }}>Command Block</span>
                <pre className="command-block mt-2">{(a.orders as any[]).map((o: any) => o.ibkrCommand).join("\n")}</pre>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="text-[11px] text-center py-6" style={{ color: "var(--text-muted)" }}>
        Quantitative analysis tool. Not financial advice. Past performance does not equal future results. Data: Yahoo Finance + IBKR.
      </div>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────
   RESEARCH SECTION — papers, strategy insights, conference feed
   ───────────────────────────────────────────────────────────── */

function ResearchSection() {
  const papers = [
    { id: "2503.21422", title: "From Deep Learning to LLMs: AI in Quantitative Investment", date: "2025-03", votes: 260, cat: "ml", insight: "Ensemble of traditional TA + ML signals for robust signal generation", strategy: "Use ensemble of traditional TA + ML signals" },
    { id: "2603.21330", title: "FinRL-X: AI-Native Modular Infrastructure for Quantitative Trading", date: "2026-03", votes: 30, cat: "framework", insight: "Modular pipeline: data processing, strategy construction, backtesting, broker execution", strategy: "Adopt modular pipeline: data -> signals -> portfolio -> execution" },
    { id: "2611.24845", title: "Vibe-Trading: Agent-Native Trading", date: "2026-11", votes: 12, cat: "framework", insight: "LLM agents for multi-step trading workflows with autonomous decision-making", strategy: "Use LLM-based agents for trade reasoning and risk assessment" },
    { id: "2605.23007", title: "MadEvolve: Evolutionary Optimization of Trading Systems", date: "2026-05", votes: 21, cat: "signals", insight: "LLM-driven evolutionary optimization for strategy parameters", strategy: "Evolve indicator weights and thresholds" },
    { id: "2610.27751", title: "Market Regime-Based Multi-Asset Portfolio Optimization", date: "2026-10", votes: 8, cat: "portfolio", insight: "Regime detection + Nested Clustered Optimization for tactical allocation", strategy: "Implement regime detection to dynamically adjust tier allocations" },
    { id: "2503.04662", title: "RATPO: Risk-aware Trading Portfolio Optimization", date: "2025-03", votes: 63, cat: "risk", insight: "Explicitly constrains drawdown and tail risk during portfolio construction", strategy: "Add CVaR constraint to portfolio optimizer" },
    { id: "2608.27076", title: "Cross-Regime Bayesian Optimisation for Algorithmic Trading", date: "2026-08", votes: 8, cat: "signals", insight: "Cross-regime signal generation using tabular deep learning + Bayesian optimization", strategy: "Cross-validate across market regimes when backtesting" },
    { id: "2607.21170", title: "Portfolio Optimization via TDA and News Sentiments", date: "2026-07", votes: 9, cat: "portfolio", insight: "Sentiment-adjusted framework for diversification and risk reduction", strategy: "Incorporate news sentiment overlay for position sizing" },
  ];

  const strategies = [
    { source: "FinRL-X + RATPO", insight: "Modular pipeline with risk-aware optimization outperforms static allocation", confidence: "high" as const, notes: "Already implemented via multi-tier allocation with vol targeting. Add CVaR constraint next." },
    { source: "Regime-Based Optimization", insight: "Dynamic regime detection improves risk-adjusted returns by 15-30%", confidence: "medium" as const, notes: "Use 50/200 SMA crossover + VIX level as simple regime indicator." },
    { source: "MadEvolve + Cross-Regime", insight: "LLM-evolved signal weights adapt better to regime changes", confidence: "medium" as const, notes: "Periodically re-optimize RSI/MACD/Stoch thresholds via walk-forward." },
    { source: "TDA + News Sentiments", insight: "Sentiment overlay reduces drawdown during crisis periods", confidence: "low" as const, notes: "Approximate with VIX + put/call ratio." },
  ];

  const catColors: Record<string, string> = { ml: "var(--accent)", framework: "var(--cyan)", signals: "var(--green)", portfolio: "var(--yellow)", risk: "var(--red)" };

  return (
    <div className="space-y-5 fade-in">
      <div className="card">
        <h3 className="text-sm font-bold mb-1">Strategy Insights from Research</h3>
        <p className="text-[11px] mb-4" style={{ color: "var(--text-muted)" }}>Actionable strategies derived from latest academic papers</p>
        <div className="space-y-3">
          {strategies.map((s, i) => (
            <div key={i} className="p-3 rounded-lg border" style={{ borderColor: "var(--border)", background: "rgba(255,255,255,0.02)" }}>
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs font-bold">{s.source}</span>
                <span className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                  s.confidence === "high" ? "bg-emerald-500/15 text-emerald-400" :
                  s.confidence === "medium" ? "bg-amber-500/15 text-amber-400" : "bg-gray-500/15 text-gray-400"
                }`}>{s.confidence}</span>
              </div>
              <p className="text-xs" style={{ color: "var(--text-secondary)" }}>{s.insight}</p>
              <p className="text-[11px] mt-1" style={{ color: "var(--text-muted)" }}>{s.notes}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="card">
        <h3 className="text-sm font-bold mb-1">Research Papers</h3>
        <p className="text-[11px] mb-4" style={{ color: "var(--text-muted)" }}>Latest from NeurIPS, ICML, AAAI, ICLR and quant finance conferences</p>
        <div className="space-y-2">
          {papers.map((p) => (
            <div key={p.id} className="flex items-start gap-3 p-2.5 rounded-lg hover:bg-white/[0.03] transition-colors">
              <div className="flex flex-col items-center shrink-0 w-10">
                <span className="text-xs font-bold" style={{ color: "var(--accent-light)" }}>{p.votes}</span>
                <span className="text-[9px]" style={{ color: "var(--text-muted)" }}>votes</span>
              </div>
              <div className="flex-1 min-w-0">
                <a href={`https://www.alphaxiv.org/abs/${p.id}?utm_source=alphaxiv-mcp&utm_medium=mcp`}
                  target="_blank" rel="noopener noreferrer"
                  className="text-xs font-bold hover:underline" style={{ color: "var(--text)" }}>
                  {p.title}
                </a>
                <div className="flex items-center gap-2 mt-1">
                  <span className="text-[10px] px-1.5 py-0.5 rounded font-semibold" style={{ background: `${catColors[p.cat]}20`, color: catColors[p.cat] }}>{p.cat}</span>
                  <span className="text-[10px] mono" style={{ color: "var(--text-muted)" }}>{p.date}</span>
                </div>
                <p className="text-[11px] mt-1" style={{ color: "var(--text-muted)" }}>{p.insight}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────
   VIRTUAL PORTFOLIO MANAGER — Google Finance style
   ───────────────────────────────────────────────────────────── */

function PortfolioManager({ tier }: { tier: RiskTier }) {
  const [portfolio, setPortfolio] = useState<any>(null);
  const [metrics, setMetrics] = useState<any>(null);
  const [allocation, setAllocation] = useState<any[]>([]);
  const [addTicker, setAddTicker] = useState("");
  const [addShares, setAddShares] = useState("");
  const [addCost, setAddCost] = useState("");
  const [addMarket, setAddMarket] = useState("US");
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    try {
      const saved = localStorage.getItem("virtual-portfolio");
      if (saved) setPortfolio(JSON.parse(saved));
    } catch {}
  }, []);

  const save = (p: any) => {
    setPortfolio(p);
    try { localStorage.setItem("virtual-portfolio", JSON.stringify(p)); } catch {}
  };

  const createNew = async () => {
    const res = await fetch("/api/virtual-portfolio", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "create", name: "My Portfolio" }),
    });
    const data = await res.json();
    save(data.portfolio);
  };

  const addPosition = async () => {
    if (!addTicker || !addShares || !addCost || !portfolio) return;
    const res = await fetch("/api/virtual-portfolio", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "add",
        portfolio: JSON.stringify(portfolio),
        ticker: addTicker.toUpperCase(),
        shares: parseFloat(addShares),
        costBasis: parseFloat(addCost),
        market: addMarket,
      }),
    });
    const data = await res.json();
    save(data.portfolio);
    setAddTicker(""); setAddShares(""); setAddCost("");
  };

  const removePosition = async (ticker: string) => {
    if (!portfolio) return;
    const res = await fetch("/api/virtual-portfolio", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "remove", portfolio: JSON.stringify(portfolio), ticker }),
    });
    const data = await res.json();
    save(data.portfolio);
  };

  const refreshPrices = async () => {
    if (!portfolio || portfolio.positions.length === 0) return;
    setRefreshing(true);
    try {
      const res = await fetch("/api/virtual-portfolio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "refresh", portfolio: JSON.stringify(portfolio) }),
      });
      const data = await res.json();
      save(data.portfolio);
      if (data.metrics) setMetrics(data.metrics);
      if (data.allocation) setAllocation(data.allocation);
    } catch {}
    setRefreshing(false);
  };

  if (!portfolio) {
    return (
      <div className="text-center py-16">
        <h3 className="text-lg font-bold mb-2">Virtual Portfolio</h3>
        <p className="text-xs mb-6" style={{ color: "var(--text-muted)" }}>Track positions like Google Finance. Add tickers, monitor P&L, and compare to target allocation.</p>
        <button onClick={createNew} className="btn-primary">Create Portfolio</button>
      </div>
    );
  }

  return (
    <>
      {/* Portfolio Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <StatCard label="Total Value" value={`$${fmtNum(portfolio.totalValue)}`} sub={`Cost: $${fmtNum(portfolio.totalCost)}`} />
        <StatCard label="Total P&L" value={`${portfolio.totalPnl >= 0 ? "+" : ""}$${fmtNum(Math.abs(portfolio.totalPnl))}`}
          sub={`${portfolio.totalPnlPct >= 0 ? "+" : ""}${portfolio.totalPnlPct?.toFixed(2)}%`}
          accent={portfolio.totalPnl >= 0} />
        <StatCard label="Positions" value={`${portfolio.positions.length}`} sub={portfolio.name} />
        <div className="card flex items-center justify-center">
          <button onClick={refreshPrices} disabled={refreshing} className="btn-primary text-xs">
            {refreshing ? "Refreshing..." : "Refresh Prices"}
          </button>
        </div>
      </div>

      {/* Add Position Form */}
      <div className="card">
        <h3 className="text-sm font-bold mb-3">Add Position</h3>
        <div className="flex flex-wrap gap-2">
          <input value={addTicker} onChange={(e) => setAddTicker(e.target.value)} placeholder="Ticker"
            className="bg-white/5 border rounded px-3 py-1.5 text-xs font-bold w-24 focus:outline-none focus:border-[var(--accent)]" style={{ borderColor: "var(--border)" }} />
          <input value={addShares} onChange={(e) => setAddShares(e.target.value)} placeholder="Shares" type="number"
            className="bg-white/5 border rounded px-3 py-1.5 text-xs w-20 focus:outline-none focus:border-[var(--accent)]" style={{ borderColor: "var(--border)" }} />
          <input value={addCost} onChange={(e) => setAddCost(e.target.value)} placeholder="Cost/Share" type="number" step="0.01"
            className="bg-white/5 border rounded px-3 py-1.5 text-xs w-24 focus:outline-none focus:border-[var(--accent)]" style={{ borderColor: "var(--border)" }} />
          <select value={addMarket} onChange={(e) => setAddMarket(e.target.value)}
            className="bg-white/5 border rounded px-3 py-1.5 text-xs focus:outline-none focus:border-[var(--accent)]" style={{ borderColor: "var(--border)" }}>
            <option value="US">US</option>
            <option value="EU">EU</option>
            <option value="IL">IL</option>
          </select>
          <button onClick={addPosition} className="btn-primary text-xs">Add</button>
        </div>
      </div>

      {/* Positions Table */}
      {portfolio.positions.length > 0 && (
        <div className="card overflow-x-auto">
          <h3 className="text-sm font-bold mb-3">Positions</h3>
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className="table-header pb-3">Ticker</th>
                <th className="table-header pb-3">Market</th>
                <th className="table-header pb-3 text-right">Shares</th>
                <th className="table-header pb-3 text-right">Avg Cost</th>
                <th className="table-header pb-3 text-right">Price</th>
                <th className="table-header pb-3 text-right">Value</th>
                <th className="table-header pb-3 text-right">P&L</th>
                <th className="table-header pb-3 text-right">P&L %</th>
                <th className="table-header pb-3"></th>
              </tr>
            </thead>
            <tbody>
              {portfolio.positions.map((p: any) => (
                <tr key={p.ticker} className="border-t hover:bg-white/[0.02]" style={{ borderColor: "var(--border)" }}>
                  <td className="py-2 font-bold text-xs">{p.ticker}</td>
                  <td className="py-2"><span className="badge-neutral text-[10px]">{p.market}</span></td>
                  <td className="py-2 text-right mono text-xs">{p.shares}</td>
                  <td className="py-2 text-right mono text-xs">${p.avgCostBasis?.toFixed(2)}</td>
                  <td className="py-2 text-right mono text-xs font-bold">${p.currentPrice?.toFixed(2)}</td>
                  <td className="py-2 text-right mono text-xs font-bold">${fmtNum(p.marketValue)}</td>
                  <td className={`py-2 text-right mono text-xs font-bold ${p.unrealizedPnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                    {p.unrealizedPnl >= 0 ? "+" : ""}${Math.abs(p.unrealizedPnl)?.toFixed(2)}
                  </td>
                  <td className={`py-2 text-right mono text-xs font-bold ${p.unrealizedPnlPct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                    {p.unrealizedPnlPct >= 0 ? "+" : ""}{p.unrealizedPnlPct?.toFixed(2)}%
                  </td>
                  <td className="py-2 text-right">
                    <button onClick={() => removePosition(p.ticker)} className="text-rose-400 hover:text-rose-300 text-xs">x</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Allocation Breakdown */}
      {allocation.length > 0 && (
        <div className="card">
          <h3 className="text-sm font-bold mb-3">Allocation</h3>
          <div className="space-y-2">
            {allocation.map((a: any) => (
              <div key={a.ticker} className="flex items-center gap-3">
                <span className="text-xs font-bold w-12">{a.ticker}</span>
                <div className="flex-1 h-2 rounded-full overflow-hidden" style={{ background: "rgba(255,255,255,0.05)" }}>
                  <div className="h-full rounded-full" style={{ width: `${(a.weight * 100).toFixed(1)}%`, background: "var(--accent)" }} />
                </div>
                <span className="text-xs mono font-bold w-14 text-right">{(a.weight * 100).toFixed(1)}%</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

/* ─── Shared Components ─── */

function StatCard({ label, value, sub, accent }: { label: string; value: string; sub?: string; accent?: boolean }) {
  return (
    <div className="card">
      <div className="stat-label">{label}</div>
      <div className="stat-value" style={accent ? { color: "var(--accent-light)" } : undefined}>{value}</div>
      {sub && <div className="text-[10px] mt-0.5" style={{ color: "var(--text-muted)" }}>{sub}</div>}
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between py-1.5 border-b" style={{ borderColor: "rgba(255,255,255,0.04)" }}>
      <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>{label}</span>
      <span className="mono text-xs font-bold">{value}</span>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between items-center py-1 border-b" style={{ borderColor: "rgba(255,255,255,0.03)" }}>
      <span className="text-xs" style={{ color: "var(--text-muted)" }}>{label}</span>
      <span className="mono text-xs font-bold">{value}</span>
    </div>
  );
}

function TrendBadge({ trend }: { trend: string }) {
  return <span className={trend === "bullish" ? "badge-green" : trend === "bearish" ? "badge-red" : "badge-neutral"}>{trend}</span>;
}

function SentimentBadge({ sentiment }: { sentiment: string }) {
  return (
    <span className={`text-[11px] font-bold px-2.5 py-1 rounded-full ${
      sentiment === "bullish" ? "bg-emerald-500/15 text-emerald-400" :
      sentiment === "bearish" ? "bg-rose-500/15 text-rose-400" : "bg-gray-500/15 text-gray-400"
    }`}>{sentiment.toUpperCase()}</span>
  );
}

function ExposureCard({ title, value, desc, color }: { title: string; value: string; desc: string; color: string }) {
  return (
    <div className="card">
      <div className="flex items-center gap-2 mb-2">
        <div className="w-2.5 h-2.5 rounded-full" style={{ background: color }} />
        <span className="text-sm font-bold">{title}</span>
      </div>
      <div className="text-2xl font-bold tracking-tight">{value}</div>
      <p className="text-[11px] mt-1" style={{ color: "var(--text-muted)" }}>{desc}</p>
    </div>
  );
}

function AssetDot({ label, color, positions, tickers }: { label: string; color: string; positions: Record<string, any>; tickers: string[] }) {
  const weight = tickers.reduce((s, t) => s + ((positions?.[t] as any)?.actualWeight ?? 0), 0);
  return (
    <div className="text-center">
      <div className="w-3 h-3 rounded-full mx-auto mb-1" style={{ background: color }} />
      <div className="text-[10px] font-bold">{(weight * 100).toFixed(0)}%</div>
      <div className="text-[9px]" style={{ color: "var(--text-muted)" }}>{label}</div>
    </div>
  );
}

function Loader({ text }: { text: string }) {
  return (
    <div className="text-center py-16" style={{ color: "var(--text-muted)" }}>
      <div className="spinner h-8 w-8 mb-3" style={{ borderColor: "var(--accent)", borderTopColor: "transparent" }} />
      <p className="text-xs">{text}</p>
    </div>
  );
}

function EmptyState({ onClick, label, desc }: { onClick: () => void; label: string; desc?: string }) {
  return (
    <div className="text-center py-16">
      {desc && <p className="text-xs mb-3" style={{ color: "var(--text-muted)" }}>{desc}</p>}
      <button onClick={onClick} className="btn-primary text-sm">{label}</button>
    </div>
  );
}

function ErrorCard({ message }: { message: string }) {
  return <div className="card" style={{ borderColor: "rgba(244,63,94,0.3)" }}><span className="text-rose-400 text-xs">Error: {String(message)}</span></div>;
}

function AssetClassCard({ title, positions, tickers, color }: { title: string; positions: Record<string, any>; tickers: string[]; color: string }) {
  const total = tickers.reduce((s, t) => s + ((positions[t] as any)?.marketValue ?? 0), 0);
  const weight = tickers.reduce((s, t) => s + ((positions[t] as any)?.actualWeight ?? 0), 0);
  return (
    <div className="card">
      <div className="flex items-center gap-2 mb-2">
        <div className="w-2.5 h-2.5 rounded-full" style={{ background: color }} />
        <span className="text-sm font-bold">{title}</span>
        <span className="text-xs mono ml-auto" style={{ color: "var(--text-muted)" }}>{(weight * 100).toFixed(0)}%</span>
      </div>
      <div className="text-xl font-bold">${fmtNum(total)}</div>
      <div className="text-[11px] mt-1" style={{ color: "var(--text-muted)" }}>{tickers.filter(t => positions[t]?.shares > 0).join(", ")}</div>
    </div>
  );
}

function fmtNum(n: number): string {
  if (n == null || isNaN(n)) return "0";
  return n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 });
}
