"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import type { RiskTier } from "@/lib/types";
import { getTradingViewChartUrl, getGoogleFinanceUrl } from "@/lib/data-sources";

type D = Record<string, any> | null;

interface AssetDetail {
  ticker: string;
  price: number;
  changePct: number;
  volume: number;
  high52: number | null;
  low52: number | null;
  avg50: number | null;
  avg200: number | null;
  signal: { trend: string; momentum: string; signalScore: number; rsi: number; macdHistogram: number; stochK: number } | null;
  sparkline: number[];
}

export default function Dashboard() {
  const [tier, setTier] = useState<RiskTier>("moderate");
  const [tab, setTab] = useState("markets");
  const [analysis, setAnalysis] = useState<D>(null);
  const [screener, setScreener] = useState<D>(null);
  const [research, setResearch] = useState<D>(null);
  const [backtest, setBacktest] = useState<D>(null);
  const [mtf, setMtf] = useState<D>(null);
  const [loading, setLoading] = useState<Record<string, boolean>>({});
  const [chartTicker, setChartTicker] = useState<string | null>(null);
  const [chartMarket, setChartMarket] = useState("us");
  const [assetDetail, setAssetDetail] = useState<AssetDetail | null>(null);
  const [screenerFilter, setScreenerFilter] = useState("all");
  const [portfolio, setPortfolio] = useState<D>(null);
  const [addForm, setAddForm] = useState({ ticker: "", shares: "", cost: "", market: "US" });
  const fetched = useRef<Set<string>>(new Set());

  const load = useCallback(async (key: string, url: string, setter: (d: any) => void) => {
    if (fetched.current.has(key)) return;
    fetched.current.add(key);
    setLoading((p) => ({ ...p, [key]: true }));
    try {
      const r = await fetch(url);
      setter(await r.json());
    } catch { /* ignore */ }
    setLoading((p) => ({ ...p, [key]: false }));
  }, []);

  const reload = useCallback(async (key: string, url: string, setter: (d: any) => void) => {
    fetched.current.delete(key);
    setter(null);
    load(key, url, setter);
  }, [load]);

  // Auto-fetch on tab switch
  useEffect(() => {
    if (tab === "markets") load("analysis", `/api/analysis?tier=${tier}`, setAnalysis);
    if (tab === "israel") load("screener", `/api/il-screener?filter=${screenerFilter}&sort=score`, setScreener);
    if (tab === "research") load("research", "/api/algo-compare", setResearch);
    if (tab === "analysis") {
      load("backtest", "/api/backtest", setBacktest);
      load("mtf", "/api/multi-timeframe", setMtf);
    }
  }, [tab, tier, screenerFilter, load]);

  // Refetch screener on filter change
  useEffect(() => {
    if (tab === "israel" && screener) {
      reload("screener", `/api/il-screener?filter=${screenerFilter}&sort=score`, setScreener);
    }
  }, [screenerFilter]);

  // Load portfolio from localStorage
  useEffect(() => {
    try { const s = localStorage.getItem("vp"); if (s) setPortfolio(JSON.parse(s)); } catch {}
  }, []);
  const saveP = (p: any) => { setPortfolio(p); try { localStorage.setItem("vp", JSON.stringify(p)); } catch {} };

  const a = analysis as Record<string, any>;
  const isLoading = (k: string) => loading[k] ?? false;

  const openChart = async (ticker: string, market = "us") => {
    setChartTicker(ticker);
    setChartMarket(market);
    setAssetDetail(null);
    setLoading((p) => ({ ...p, assetDetail: true }));
    try {
      const r = await fetch(`/api/asset-detail?ticker=${encodeURIComponent(ticker)}`);
      const d = await r.json();
      if (!d.error) setAssetDetail(d);
    } catch { /* ignore */ }
    setLoading((p) => ({ ...p, assetDetail: false }));
  };
  const closeChart = () => { setChartTicker(null); setAssetDetail(null); };

  const tabs = [
    { id: "markets", label: "Markets" },
    { id: "portfolio", label: "Portfolio" },
    { id: "israel", label: "Israel" },
    { id: "analysis", label: "Analysis" },
    { id: "research", label: "Research & Algo" },
  ];

  return (
    <div className="space-y-4 fade-in">
      {/* ── Top Bar ── */}
      <div className="flex items-center gap-3 flex-wrap">
        <div className="flex rounded-lg overflow-hidden border" style={{ borderColor: "var(--border)" }}>
          {(["conservative", "moderate", "aggressive"] as RiskTier[]).map((t) => (
            <button key={t} onClick={() => { setTier(t); fetched.current.delete("analysis"); setAnalysis(null); }}
              className={`px-3 py-1.5 text-[11px] font-semibold transition-all ${tier === t ? "text-white" : "text-[var(--text-muted)] hover:text-white"}`}
              style={tier === t ? { background: "linear-gradient(135deg, var(--accent), #6366f1)" } : {}}>
              {t.charAt(0).toUpperCase() + t.slice(1)}
            </button>
          ))}
        </div>
        <div className="flex gap-1 ml-auto">
          {tabs.map((t) => (
            <button key={t.id} onClick={() => { setTab(t.id); closeChart(); }}
              className={tab === t.id ? "tab-pill-active" : "tab-pill"}>
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* ── Inline Asset Detail Panel (Google Finance style + TradingView chart) ── */}
      {chartTicker && (
        <div className="space-y-3 fade-in">
          {/* Header */}
          <div className="card !p-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <span className="text-lg font-bold">{chartTicker}</span>
                {assetDetail && (
                  <>
                    <span className="text-lg mono font-bold">${assetDetail.price?.toFixed(2)}</span>
                    <span className={`text-sm mono font-bold px-2 py-0.5 rounded ${assetDetail.changePct >= 0 ? "bg-emerald-500/15 text-emerald-400" : "bg-rose-500/15 text-rose-400"}`}>
                      {assetDetail.changePct >= 0 ? "+" : ""}{assetDetail.changePct?.toFixed(2)}%
                    </span>
                  </>
                )}
                {isLoading("assetDetail") && <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>Loading...</span>}
              </div>
              <div className="flex items-center gap-2">
                <a href={getGoogleFinanceUrl(chartTicker, chartMarket)} target="_blank" rel="noopener noreferrer"
                  className="text-[10px] px-2 py-1 rounded bg-blue-500/15 text-blue-400 hover:bg-blue-500/25 transition-colors">
                  Research on Google Finance
                </a>
                <button onClick={closeChart} className="text-[var(--text-muted)] hover:text-white text-lg leading-none px-1">&times;</button>
              </div>
            </div>
          </div>

          {/* Two-column: Chart + Detail */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            {/* TradingView Chart (2/3) */}
            <div className="lg:col-span-2 card !p-0 overflow-hidden" style={{ height: "420px" }}>
              <iframe src={getTradingViewChartUrl(chartTicker, chartMarket)} className="w-full h-full" style={{ border: "none" }} />
            </div>

            {/* Asset Detail Panel (1/3) */}
            <div className="space-y-3">
              {assetDetail && (
                <>
                  {/* Sparkline */}
                  {assetDetail.sparkline?.length > 1 && (
                    <div className="card !p-3">
                      <div className="text-[9px] font-semibold uppercase tracking-widest mb-1.5" style={{ color: "var(--text-muted)" }}>30-Day Trend</div>
                      <Sparkline data={assetDetail.sparkline} />
                    </div>
                  )}

                  {/* Key Stats */}
                  <div className="card !p-3">
                    <div className="text-[9px] font-semibold uppercase tracking-widest mb-2" style={{ color: "var(--text-muted)" }}>Key Stats</div>
                    <div className="space-y-1.5 text-[11px]">
                      <KV label="Volume" value={assetDetail.volume ? fmtVol(assetDetail.volume) : "—"} />
                      <KV label="52W High" value={assetDetail.high52 ? `$${assetDetail.high52.toFixed(2)}` : "—"} />
                      <KV label="52W Low" value={assetDetail.low52 ? `$${assetDetail.low52.toFixed(2)}` : "—"} />
                      {assetDetail.high52 && assetDetail.low52 && (
                        <div className="pt-1">
                          <RangeBar low={assetDetail.low52} high={assetDetail.high52} current={assetDetail.price} />
                        </div>
                      )}
                      <KV label="SMA 50" value={assetDetail.avg50 ? `$${assetDetail.avg50.toFixed(2)}` : "—"} />
                      <KV label="SMA 200" value={assetDetail.avg200 ? `$${assetDetail.avg200.toFixed(2)}` : "—"} />
                    </div>
                  </div>

                  {/* Signal */}
                  {assetDetail.signal && (
                    <div className="card !p-3">
                      <div className="text-[9px] font-semibold uppercase tracking-widest mb-2" style={{ color: "var(--text-muted)" }}>Signals</div>
                      <div className="space-y-1.5 text-[11px]">
                        <div className="flex justify-between items-center">
                          <span style={{ color: "var(--text-muted)" }}>Trend</span>
                          <Badge trend={assetDetail.signal.trend} />
                        </div>
                        <KV label="RSI" value={assetDetail.signal.rsi?.toFixed(1)} />
                        <KV label="MACD" value={assetDetail.signal.macdHistogram?.toFixed(4)} />
                        <KV label="Stoch K" value={assetDetail.signal.stochK?.toFixed(1)} />
                        <div className="flex justify-between items-center pt-1">
                          <span style={{ color: "var(--text-muted)" }}>Score</span>
                          <span className={`mono font-bold ${assetDetail.signal.signalScore > 0 ? "text-emerald-400" : assetDetail.signal.signalScore < 0 ? "text-rose-400" : ""}`}>
                            {assetDetail.signal.signalScore > 0 ? "+" : ""}{assetDetail.signal.signalScore.toFixed(3)}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}
              {isLoading("assetDetail") && <Loader text="Loading asset data..." />}
            </div>
          </div>
        </div>
      )}

      {/* ═══════════ MARKETS TAB ═══════════ */}
      {tab === "markets" && !chartTicker && (
        <div className="space-y-4 fade-in">
          {isLoading("analysis") ? <Loader text="Loading market data..." /> : !a ? (
            <Loader text="Loading market data..." />
          ) : a.error ? <Err msg={a.error} /> : (
            <>
              {/* Stats Row */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <Stat label="Net Liquidation" value={`$${fmt(a.totalUsd)}`} sub={`${fmt(a.totalUsd * (a.fxRate ?? 3.33))} ILS`} />
                <Stat label="USD/ILS" value={a.fxRate?.toFixed(4) ?? "—"} />
                <Stat label="Risk Tier" value={tier.charAt(0).toUpperCase() + tier.slice(1)} accent />
                <Stat label="Positions" value={`${Object.keys(a.portfolio?.positions ?? {}).filter((k: string) => k !== "CASH").length}`} sub={`${(a.orders ?? []).length} orders`} />
              </div>

              {/* Ticker Tape */}
              <div className="card !p-2.5">
                <div className="flex gap-5 overflow-x-auto scrollbar-hide">
                  {a.quotes && Object.entries(a.quotes as Record<string, any>).slice(0, 15).map(([t, q]) => {
                    const pct = (q as any).changePct ?? 0;
                    return (
                      <button key={t} onClick={() => openChart(t, "us")} className="flex items-center gap-1.5 shrink-0 hover:opacity-80 transition-opacity">
                        <span className="text-[11px] font-bold" style={{ color: "var(--text-secondary)" }}>{t}</span>
                        <span className="text-[11px] mono font-bold">${(q as any).price?.toFixed(2)}</span>
                        <span className={`text-[10px] mono font-bold px-1 py-0.5 rounded ${pct >= 0 ? "bg-emerald-500/15 text-emerald-400" : "bg-rose-500/15 text-rose-400"}`}>
                          {pct >= 0 ? "+" : ""}{pct.toFixed(2)}%
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Asset Grid */}
              <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-8 gap-2">
                {a.quotes && Object.entries(a.quotes as Record<string, any>).map(([t, q]) => {
                  const pct = (q as any).changePct ?? 0;
                  const sig = a.signals?.find((s: any) => s.ticker === t);
                  return (
                    <button key={t} onClick={() => openChart(t, "us")}
                      className="card !p-2.5 text-center hover:border-[var(--accent)] transition-colors cursor-pointer group">
                      <div className="text-[11px] font-bold tracking-wide" style={{ color: "var(--text-secondary)" }}>{t}</div>
                      <div className="text-sm font-bold mono mt-0.5">${(q as any).price?.toFixed(2)}</div>
                      <div className={`text-[10px] font-bold mono ${pct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                        {pct >= 0 ? "+" : ""}{pct.toFixed(2)}%
                      </div>
                      {sig && (
                        <div className={`text-[9px] mt-1 font-semibold ${sig.trend === "bullish" ? "text-emerald-400" : sig.trend === "bearish" ? "text-rose-400" : "text-gray-400"}`}>
                          {sig.trend?.toUpperCase()}
                        </div>
                      )}
                      <div className="text-[8px] mt-0.5 opacity-0 group-hover:opacity-100 transition-opacity text-[var(--accent-light)]">click to view</div>
                    </button>
                  );
                })}
              </div>

              {/* Signals Summary + Orders */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {a.signals && (
                  <div className="card">
                    <h3 className="text-xs font-bold mb-2">Signal Summary</h3>
                    <div className="space-y-1 max-h-64 overflow-y-auto">
                      {(a.signals as any[]).slice(0, 15).map((s: any) => (
                        <div key={s.ticker} className="flex items-center justify-between py-1 text-xs">
                          <button onClick={() => openChart(s.ticker, "us")} className="font-bold hover:text-[var(--accent-light)] transition-colors">{s.ticker}</button>
                          <div className="flex items-center gap-2">
                            <Badge trend={s.trend} />
                            <span className={`mono text-[11px] font-bold ${s.signalScore > 0 ? "text-emerald-400" : s.signalScore < 0 ? "text-rose-400" : ""}`}>
                              {s.signalScore > 0 ? "+" : ""}{s.signalScore?.toFixed(3)}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {a.orders && (
                  <div className="card">
                    <div className="flex items-center justify-between mb-2">
                      <h3 className="text-xs font-bold">Trade Orders</h3>
                      <button onClick={() => { const c = (a.orders as any[]).map((o: any) => o.ibkrCommand).join("\n"); navigator.clipboard.writeText(c); }}
                        className="btn-outline !text-[10px] !px-2 !py-0.5">Copy</button>
                    </div>
                    <div className="space-y-1 max-h-64 overflow-y-auto">
                      {(a.orders as any[]).map((o: any, i: number) => (
                        <div key={i} className="flex items-center justify-between py-1 text-xs">
                          <div className="flex items-center gap-2">
                            <span className={o.action === "BUY" ? "badge-green" : "badge-red"}>{o.action}</span>
                            <span className="font-bold">{o.ticker}</span>
                          </div>
                          <span className="mono text-[11px]">{o.shares} @ ${o.price?.toFixed(2)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* FX + Currency */}
              {a.currency && (
                <div className="card">
                  <h3 className="text-xs font-bold mb-2">Currency & FX</h3>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                    <KV label="Total ILS" value={`${(a.currency as any).totalIls?.toLocaleString()} ₪`} />
                    <KV label="Convert to USD" value={`$${fmt((a.currency as any).usdToConvert)}`} />
                    <KV label="Keep ILS" value={`${(a.currency as any).ilsToKeep?.toLocaleString()} ₪`} />
                    <KV label="FX Cost" value={`$${(a.currency as any).fxCost?.toFixed(2)}`} />
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ═══════════ PORTFOLIO TAB ═══════════ */}
      {tab === "portfolio" && !chartTicker && (
        <div className="space-y-4 fade-in">
          {a?.portfolio && (
            <div className="card">
              <h3 className="text-xs font-bold mb-3">IBKR Allocation</h3>
              <div className="grid grid-cols-3 md:grid-cols-5 lg:grid-cols-8 gap-2">
                {Object.entries(a.portfolio.positions as Record<string, any>)
                  .filter(([k]) => k !== "CASH")
                  .sort(([, a], [, b]) => (b as any).marketValue - (a as any).marketValue)
                  .map(([ticker, pos]) => (
                    <button key={ticker} onClick={() => openChart(ticker, "us")} className="text-center p-2 rounded-lg hover:bg-white/5 transition-colors cursor-pointer">
                      <div className="text-[11px] font-bold">{ticker}</div>
                      <div className="text-xs mono font-bold">{((pos as any).actualWeight * 100).toFixed(1)}%</div>
                      <div className="text-[10px] mono" style={{ color: "var(--text-muted)" }}>${fmt((pos as any).marketValue)}</div>
                    </button>
                  ))}
              </div>
            </div>
          )}

          <div className="card">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-xs font-bold">Virtual Portfolio</h3>
              <div className="flex gap-2">
                {!portfolio && (
                  <button onClick={async () => {
                    const r = await fetch("/api/virtual-portfolio", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "create", name: "My Portfolio" }) });
                    saveP((await r.json()).portfolio);
                  }} className="btn-primary !text-[10px] !px-2 !py-1">Create</button>
                )}
                {portfolio?.positions?.length > 0 && (
                  <button onClick={async () => {
                    setLoading((p) => ({ ...p, vp: true }));
                    const r = await fetch("/api/virtual-portfolio", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "refresh", portfolio: JSON.stringify(portfolio) }) });
                    const d = await r.json();
                    saveP(d.portfolio);
                    setLoading((p) => ({ ...p, vp: false }));
                  }} className="btn-outline !text-[10px] !px-2 !py-1">{isLoading("vp") ? "..." : "Refresh Prices"}</button>
                )}
              </div>
            </div>

            {portfolio && (
              <>
                <div className="grid grid-cols-3 gap-3 mb-3">
                  <Stat label="Value" value={`$${fmt(portfolio.totalValue)}`} />
                  <Stat label="P&L" value={`${portfolio.totalPnl >= 0 ? "+" : ""}$${fmt(Math.abs(portfolio.totalPnl))}`} accent={portfolio.totalPnl >= 0} />
                  <Stat label="Positions" value={`${portfolio.positions?.length ?? 0}`} />
                </div>

                <div className="flex gap-1.5 flex-wrap mb-3">
                  <input value={addForm.ticker} onChange={(e) => setAddForm({ ...addForm, ticker: e.target.value })} placeholder="Ticker"
                    className="bg-white/5 border rounded px-2 py-1 text-[11px] font-bold w-20" style={{ borderColor: "var(--border)" }} />
                  <input value={addForm.shares} onChange={(e) => setAddForm({ ...addForm, shares: e.target.value })} placeholder="Qty" type="number"
                    className="bg-white/5 border rounded px-2 py-1 text-[11px] w-16" style={{ borderColor: "var(--border)" }} />
                  <input value={addForm.cost} onChange={(e) => setAddForm({ ...addForm, cost: e.target.value })} placeholder="Cost" type="number" step="0.01"
                    className="bg-white/5 border rounded px-2 py-1 text-[11px] w-20" style={{ borderColor: "var(--border)" }} />
                  <select value={addForm.market} onChange={(e) => setAddForm({ ...addForm, market: e.target.value })}
                    className="bg-white/5 border rounded px-2 py-1 text-[11px]" style={{ borderColor: "var(--border)" }}>
                    <option value="US">US</option><option value="EU">EU</option><option value="IL">IL</option>
                  </select>
                  <button onClick={async () => {
                    if (!addForm.ticker || !addForm.shares || !addForm.cost) return;
                    const r = await fetch("/api/virtual-portfolio", { method: "POST", headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ action: "add", portfolio: JSON.stringify(portfolio), ticker: addForm.ticker.toUpperCase(), shares: +addForm.shares, costBasis: +addForm.cost, market: addForm.market }) });
                    saveP((await r.json()).portfolio);
                    setAddForm({ ticker: "", shares: "", cost: "", market: "US" });
                  }} className="btn-primary !text-[10px] !px-2 !py-1">Add</button>
                </div>

                {portfolio.positions?.length > 0 && (
                  <div className="space-y-1">
                    {portfolio.positions.map((p: any) => (
                      <div key={p.ticker} className="flex items-center justify-between py-1.5 border-b" style={{ borderColor: "rgba(255,255,255,0.04)" }}>
                        <button onClick={() => openChart(p.ticker, p.market?.toLowerCase() ?? "us")} className="text-xs font-bold hover:text-[var(--accent-light)]">{p.ticker}</button>
                        <div className="flex items-center gap-3 text-[11px] mono">
                          <span>{p.shares}sh</span>
                          <span>${p.currentPrice?.toFixed(2)}</span>
                          <span className={`font-bold ${p.unrealizedPnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                            {p.unrealizedPnl >= 0 ? "+" : ""}{p.unrealizedPnlPct?.toFixed(1)}%
                          </span>
                          <button onClick={async () => {
                            const r = await fetch("/api/virtual-portfolio", { method: "POST", headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ action: "remove", portfolio: JSON.stringify(portfolio), ticker: p.ticker }) });
                            saveP((await r.json()).portfolio);
                          }} className="text-rose-400/60 hover:text-rose-400">&times;</button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* ═══════════ ISRAEL TAB (auto-fetches) ═══════════ */}
      {tab === "israel" && !chartTicker && (
        <div className="space-y-4 fade-in">
          <div className="flex gap-1.5 flex-wrap">
            {["all", "etf", "stock", "bond", "bullish", "bearish", "oversold", "overbought"].map((f) => (
              <button key={f} onClick={() => setScreenerFilter(f)}
                className={screenerFilter === f ? "tab-pill-active !text-[10px] !px-2 !py-1" : "tab-pill !text-[10px] !px-2 !py-1"}>
                {f.charAt(0).toUpperCase() + f.slice(1)}
              </button>
            ))}
          </div>

          {isLoading("screener") ? <Loader text="Screening TASE assets..." /> : !screener ? <Loader text="Loading..." /> : screener.error ? <Err msg={screener.error} /> : (
            <>
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                <Stat label="Total" value={`${screener.summary?.total ?? 0}`} />
                <Stat label="Bullish" value={`${screener.summary?.bullish ?? 0}`} />
                <Stat label="Bearish" value={`${screener.summary?.bearish ?? 0}`} />
                <Stat label="Neutral" value={`${screener.summary?.neutral ?? 0}`} />
                <Stat label="Avg Score" value={screener.summary?.avgScore?.toFixed(3) ?? "0"} accent />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2">
                {(screener.results as any[])?.map((r: any) => (
                  <button key={r.ticker} onClick={() => openChart(r.ticker, "il")}
                    className="card !p-2.5 text-left hover:border-[var(--accent)] transition-colors cursor-pointer group">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold">{r.ticker}</span>
                      <span className={`text-[9px] font-semibold px-1 py-0.5 rounded ${
                        r.recommendation?.includes("BUY") ? "bg-emerald-500/15 text-emerald-400" :
                        r.recommendation?.includes("SELL") ? "bg-rose-500/15 text-rose-400" : "bg-gray-500/15 text-gray-400"
                      }`}>{r.recommendation}</span>
                    </div>
                    <div className="text-[10px] truncate mt-0.5" style={{ color: "var(--text-muted)" }}>{r.name}</div>
                    <div className="flex items-center justify-between mt-1">
                      <span className="text-xs mono font-bold">{r.price?.toFixed(2)}</span>
                      <span className={`text-[10px] mono font-bold ${r.changePct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                        {r.changePct >= 0 ? "+" : ""}{r.changePct?.toFixed(2)}%
                      </span>
                    </div>
                    <div className="flex items-center justify-between mt-1 text-[9px]">
                      <span style={{ color: "var(--text-muted)" }}>RSI {r.rsi?.toFixed(0)}</span>
                      <span className={r.signalScore > 0 ? "text-emerald-400" : r.signalScore < 0 ? "text-rose-400" : ""}>
                        Score: {r.signalScore?.toFixed(3)}
                      </span>
                    </div>
                    <div className="text-[8px] mt-1 opacity-0 group-hover:opacity-100 transition-opacity text-[var(--accent-light)]">click to view</div>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* ═══════════ ANALYSIS TAB ═══════════ */}
      {tab === "analysis" && !chartTicker && (
        <div className="space-y-4 fade-in">
          {isLoading("backtest") ? <Loader text="Running backtest..." /> : backtest?.error ? <Err msg={backtest.error} /> : backtest && (
            <div className="card">
              <h3 className="text-xs font-bold mb-1">5-Year Backtest</h3>
              <p className="text-[10px] mono mb-3" style={{ color: "var(--text-muted)" }}>{backtest.period?.start} — {backtest.period?.end}</p>
              <div className="space-y-1">
                {(backtest.results as any[])?.map((r: any) => (
                  <div key={r.tier} className={`flex items-center justify-between py-1.5 px-2 rounded text-xs ${r.tier === tier ? "bg-[var(--accent)]/10" : ""}`}>
                    <span className="font-bold w-24">{r.tier}</span>
                    <span className={`mono font-bold ${r.metrics.totalReturnPct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                      {r.metrics.totalReturnPct >= 0 ? "+" : ""}{r.metrics.totalReturnPct.toFixed(1)}%
                    </span>
                    <span className="mono text-[11px]">Ann {r.metrics.annualReturnPct.toFixed(1)}%</span>
                    <span className="mono text-[11px]">Sharpe {r.metrics.sharpeRatio.toFixed(2)}</span>
                    <span className="mono text-[11px] text-rose-400">DD {r.metrics.maxDrawdownPct.toFixed(1)}%</span>
                    <span className="mono text-[11px] font-bold">${fmt(r.metrics.finalValueUsd)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {isLoading("mtf") ? <Loader text="Multi-timeframe analysis..." /> : mtf?.error ? <Err msg={mtf.error} /> : mtf && (
            <>
              <div className="card">
                <h3 className="text-xs font-bold mb-2">Multi-Timeframe Signals</h3>
                <div className="space-y-1 max-h-80 overflow-y-auto">
                  {(mtf.multiTimeframeSignals as any[])?.map((s: any) => (
                    <div key={s.ticker} className="flex items-center justify-between py-1 text-xs">
                      <button onClick={() => openChart(s.ticker, "us")} className="font-bold w-12 hover:text-[var(--accent-light)]">{s.ticker}</button>
                      <Badge trend={s.daily?.trend} />
                      <Badge trend={s.weekly?.trend} />
                      <Badge trend={s.monthly?.trend} />
                      <span className={`mono text-[11px] font-bold w-16 text-right ${s.composite > 0 ? "text-emerald-400" : s.composite < 0 ? "text-rose-400" : ""}`}>
                        {s.composite > 0 ? "+" : ""}{s.composite?.toFixed(3)}
                      </span>
                      <span className={`text-[10px] px-1.5 py-0.5 rounded ${s.recommendation?.includes("buy") ? "bg-emerald-500/15 text-emerald-400" : s.recommendation?.includes("sell") ? "bg-rose-500/15 text-rose-400" : "bg-gray-500/15 text-gray-400"}`}>
                        {s.recommendation?.replace("_", " ").toUpperCase()}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {mtf.algoIndicators && (
                <div className="card">
                  <h3 className="text-xs font-bold mb-2">Algo Indicators</h3>
                  <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-8 gap-2">
                    {(mtf.algoIndicators as any[])?.map((ind: any) => (
                      <button key={ind.ticker} onClick={() => openChart(ind.ticker, "us")}
                        className="text-center p-2 rounded-lg hover:bg-white/5 transition-colors cursor-pointer">
                        <div className="text-[10px] font-bold">{ind.ticker}</div>
                        <div className={`text-[11px] font-bold ${ind.ichimoku?.signal === "bullish" ? "text-emerald-400" : ind.ichimoku?.signal === "bearish" ? "text-rose-400" : ""}`}>
                          {ind.ichimoku?.signal?.toUpperCase()}
                        </div>
                        <div className="text-[9px] mono" style={{ color: "var(--text-muted)" }}>ADX {ind.adx14?.toFixed(0)}</div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ═══════════ RESEARCH & ALGO TAB ═══════════ */}
      {tab === "research" && !chartTicker && (
        <div className="space-y-4 fade-in">
          {isLoading("research") ? <Loader text="Running 4 algo strategies across 15 assets..." /> : !research ? <Loader text="Loading..." /> : research.error ? <Err msg={research.error} /> : (
            <>
              {/* Regime + Risk Header */}
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                <div className="card !p-2.5">
                  <div className="text-[9px] font-semibold uppercase tracking-widest" style={{ color: "var(--text-muted)" }}>Regime</div>
                  <div className={`text-sm font-bold mt-0.5 ${
                    research.regime === "bull" ? "text-emerald-400" :
                    research.regime === "bear" ? "text-rose-400" :
                    research.regime === "crisis" ? "text-red-500" : "text-amber-400"
                  }`}>{research.regime?.toUpperCase()}</div>
                  <div className="text-[9px]" style={{ color: "var(--text-muted)" }}>{((research.regimeConfidence ?? 0) * 100).toFixed(0)}% confidence</div>
                </div>
                <div className="card !p-2.5">
                  <div className="text-[9px] font-semibold uppercase tracking-widest" style={{ color: "var(--text-muted)" }}>VIX Proxy</div>
                  <div className={`text-sm font-bold mt-0.5 ${(research.vixProxy ?? 0) > 25 ? "text-rose-400" : (research.vixProxy ?? 0) > 18 ? "text-amber-400" : "text-emerald-400"}`}>
                    {(research.vixProxy ?? 0).toFixed(1)}
                  </div>
                </div>
                <div className="card !p-2.5">
                  <div className="text-[9px] font-semibold uppercase tracking-widest" style={{ color: "var(--text-muted)" }}>Beta to SPY</div>
                  <div className="text-sm font-bold mt-0.5">{research.riskMetrics?.betaToSPY?.toFixed(2) ?? "—"}</div>
                </div>
                <div className="card !p-2.5">
                  <div className="text-[9px] font-semibold uppercase tracking-widest" style={{ color: "var(--text-muted)" }}>Diversification</div>
                  <div className="text-sm font-bold mt-0.5" style={{ color: "var(--accent-light)" }}>{((research.riskMetrics?.diversificationScore ?? 0) * 100).toFixed(0)}%</div>
                </div>
                <div className="card !p-2.5">
                  <div className="text-[9px] font-semibold uppercase tracking-widest" style={{ color: "var(--text-muted)" }}>Papers</div>
                  <div className="text-sm font-bold mt-0.5">{research.papers}</div>
                </div>
              </div>

              {/* Strategy Comparison Table */}
              <div className="card">
                <h3 className="text-xs font-bold mb-3">Strategy Comparison</h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-[11px]">
                    <thead>
                      <tr className="border-b" style={{ borderColor: "var(--border)" }}>
                        <th className="text-left py-1.5 font-semibold" style={{ color: "var(--text-muted)" }}>Strategy</th>
                        <th className="text-right py-1.5 font-semibold" style={{ color: "var(--text-muted)" }}>Sharpe</th>
                        <th className="text-right py-1.5 font-semibold" style={{ color: "var(--text-muted)" }}>Sortino</th>
                        <th className="text-right py-1.5 font-semibold" style={{ color: "var(--text-muted)" }}>Win%</th>
                        <th className="text-right py-1.5 font-semibold" style={{ color: "var(--text-muted)" }}>MaxDD</th>
                        <th className="text-right py-1.5 font-semibold" style={{ color: "var(--text-muted)" }}>Eq%</th>
                        <th className="text-right py-1.5 font-semibold" style={{ color: "var(--text-muted)" }}>Bond%</th>
                        <th className="text-right py-1.5 font-semibold" style={{ color: "var(--text-muted)" }}>Real%</th>
                        <th className="text-right py-1.5 font-semibold" style={{ color: "var(--text-muted)" }}>Turnover</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(research.strategies as any[])?.map((s: any) => (
                        <tr key={s.id} className="border-b hover:bg-white/[0.02]" style={{ borderColor: "rgba(255,255,255,0.04)" }}>
                          <td className="py-1.5">
                            <div className="font-bold">{s.name}</div>
                            <div className="text-[9px]" style={{ color: "var(--text-muted)" }}>{s.source}</div>
                          </td>
                          <td className={`text-right mono font-bold ${s.backtest.sharpe > 0 ? "text-emerald-400" : "text-rose-400"}`}>{s.backtest.sharpe.toFixed(2)}</td>
                          <td className={`text-right mono font-bold ${s.backtest.sortino > 0 ? "text-emerald-400" : "text-rose-400"}`}>{s.backtest.sortino.toFixed(2)}</td>
                          <td className="text-right mono">{s.backtest.winRate}%</td>
                          <td className="text-right mono text-rose-400">{s.backtest.maxDrawdown.toFixed(1)}%</td>
                          <td className="text-right mono">{s.metadata.equityWeight.toFixed(0)}%</td>
                          <td className="text-right mono">{s.metadata.bondWeight.toFixed(0)}%</td>
                          <td className="text-right mono">{s.metadata.realAssetWeight.toFixed(0)}%</td>
                          <td className="text-right mono">{(s.metadata.turnover * 100).toFixed(0)}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Strategy Hypothesis Cards */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {(research.strategies as any[])?.map((s: any) => (
                  <div key={s.id} className="card">
                    <div className="flex items-center justify-between mb-2">
                      <h4 className="text-xs font-bold">{s.name}</h4>
                      <span className={`text-[9px] font-bold px-2 py-0.5 rounded-full ${
                        s.backtest.sharpe > 1 ? "bg-emerald-500/15 text-emerald-400" :
                        s.backtest.sharpe > 0 ? "bg-amber-500/15 text-amber-400" : "bg-rose-500/15 text-rose-400"
                      }`}>Sharpe {s.backtest.sharpe.toFixed(2)}</span>
                    </div>
                    <p className="text-[10px] mb-2 italic" style={{ color: "var(--accent-light)" }}>{s.hypothesis}</p>
                    <div className="text-[10px] space-y-0.5 mb-2">
                      {s.rules?.slice(0, 3).map((r: string, i: number) => (
                        <div key={i} className="flex items-start gap-1" style={{ color: "var(--text-muted)" }}>
                          <span className="text-[var(--accent)]">-</span><span>{r}</span>
                        </div>
                      ))}
                    </div>
                    {/* Allocation bars */}
                    <div className="space-y-1 mt-2 pt-2 border-t" style={{ borderColor: "var(--border)" }}>
                      {(s.allocations as any[])?.slice(0, 8).map((alloc: any) => (
                        <div key={alloc.ticker} className="flex items-center gap-2 text-[10px]">
                          <button onClick={() => openChart(alloc.ticker, "us")} className="font-bold w-10 text-left hover:text-[var(--accent-light)]">{alloc.ticker}</button>
                          <div className="flex-1 h-3 rounded-full overflow-hidden" style={{ background: "rgba(255,255,255,0.06)" }}>
                            <div className="h-full rounded-full" style={{
                              width: `${Math.min(100, alloc.weight)}%`,
                              background: alloc.action === "sell" ? "#fb7185" : alloc.action === "overweight" ? "#34d399" : alloc.action === "underweight" ? "#fbbf24" : "var(--accent)"
                            }} />
                          </div>
                          <span className="mono font-bold w-12 text-right">{alloc.weight.toFixed(1)}%</span>
                          <span className={`text-[9px] font-semibold px-1 py-0.5 rounded w-20 text-center ${
                            alloc.action === "overweight" || alloc.action === "buy" ? "bg-emerald-500/15 text-emerald-400" :
                            alloc.action === "sell" ? "bg-rose-500/15 text-rose-400" :
                            alloc.action === "underweight" ? "bg-amber-500/15 text-amber-400" : "bg-gray-500/10 text-gray-400"
                          }`}>{alloc.action}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              {/* Consensus Portfolio */}
              {research.consensus?.length > 0 && (
                <div className="card">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-xs font-bold">Consensus Portfolio (All Strategies Averaged)</h3>
                    <span className="text-[9px] px-2 py-0.5 rounded-full bg-[var(--accent)]/15" style={{ color: "var(--accent-light)" }}>
                      Top-5 concentration: {research.riskMetrics?.concentrationRisk?.toFixed(1)}%
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {(research.consensus as any[]).map((c: any) => (
                      <div key={c.ticker} className="flex items-center gap-2 text-[11px]">
                        <button onClick={() => openChart(c.ticker, "us")} className="font-bold w-12 text-left hover:text-[var(--accent-light)]">{c.ticker}</button>
                        <div className="flex-1 h-4 rounded-full overflow-hidden" style={{ background: "rgba(255,255,255,0.06)" }}>
                          <div className="h-full rounded-full flex items-center justify-end pr-1" style={{
                            width: `${Math.min(100, c.weight)}%`,
                            background: c.action === "sell" ? "linear-gradient(90deg, #fb7185, #e11d48)" :
                              c.action === "overweight" ? "linear-gradient(90deg, #34d399, #059669)" :
                              c.action === "underweight" ? "linear-gradient(90deg, #fbbf24, #d97706)" :
                              "linear-gradient(90deg, var(--accent), #6366f1)"
                          }}>
                            {c.weight > 5 && <span className="text-[8px] font-bold text-white/90">{c.weight.toFixed(1)}%</span>}
                          </div>
                        </div>
                        <span className="mono font-bold w-14 text-right">{c.weight.toFixed(1)}%</span>
                        <span className={`text-[9px] font-semibold px-1.5 py-0.5 rounded w-20 text-center ${
                          c.action === "overweight" || c.action === "buy" ? "bg-emerald-500/15 text-emerald-400" :
                          c.action === "sell" ? "bg-rose-500/15 text-rose-400" :
                          c.action === "underweight" ? "bg-amber-500/15 text-amber-400" : "bg-gray-500/10 text-gray-400"
                        }`}>{c.action}</span>
                        <div className="flex items-center gap-1 w-24 justify-end">
                          <span className="text-[9px]" style={{ color: "var(--text-muted)" }}>RSI {c.rsi?.toFixed(0)}</span>
                          <Badge trend={c.trend} />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Research Sources */}
              <div className="card">
                <h3 className="text-xs font-bold mb-2">Research Sources ({research.papers} papers)</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {(research.insights as any[])?.map((ins: any, i: number) => (
                    <div key={i} className="p-2 rounded-lg" style={{ background: "rgba(255,255,255,0.02)" }}>
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[11px] font-bold">{ins.source}</span>
                        <span className={`text-[9px] px-1.5 py-0.5 rounded-full font-semibold ${
                          ins.confidence === "high" ? "bg-emerald-500/15 text-emerald-400" :
                          ins.confidence === "medium" ? "bg-amber-500/15 text-amber-400" : "bg-gray-500/15 text-gray-400"
                        }`}>{ins.confidence}</span>
                      </div>
                      <p className="text-[10px]" style={{ color: "var(--text-secondary)" }}>{ins.insight}</p>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      <div className="text-[10px] text-center py-4" style={{ color: "var(--text-muted)" }}>
        Data: Yahoo Finance + IBKR | Charts: TradingView | Not financial advice
      </div>
    </div>
  );
}

/* ── Shared Components ── */

function Sparkline({ data }: { data: number[] }) {
  const min = Math.min(...data);
  const max = Math.max(...data);
  const range = max - min || 1;
  const h = 48;
  const w = 200;
  const points = data.map((v, i) => `${(i / (data.length - 1)) * w},${h - ((v - min) / range) * h}`).join(" ");
  const up = data[data.length - 1] >= data[0];
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full" style={{ height: "48px" }}>
      <polyline points={points} fill="none" stroke={up ? "#34d399" : "#fb7185"} strokeWidth="1.5" />
    </svg>
  );
}

function RangeBar({ low, high, current }: { low: number; high: number; current: number }) {
  const pct = Math.min(100, Math.max(0, ((current - low) / (high - low)) * 100));
  return (
    <div>
      <div className="flex justify-between text-[9px] mono mb-0.5" style={{ color: "var(--text-muted)" }}>
        <span>${low.toFixed(2)}</span>
        <span>${high.toFixed(2)}</span>
      </div>
      <div className="h-1.5 rounded-full overflow-hidden" style={{ background: "rgba(255,255,255,0.08)" }}>
        <div className="h-full rounded-full" style={{ width: `${pct}%`, background: "linear-gradient(90deg, var(--accent), #6366f1)" }} />
      </div>
    </div>
  );
}

function Stat({ label, value, sub, accent }: { label: string; value: string; sub?: string; accent?: boolean }) {
  return (
    <div className="card !p-2.5">
      <div className="text-[9px] font-semibold uppercase tracking-widest" style={{ color: "var(--text-muted)" }}>{label}</div>
      <div className="text-sm font-bold mt-0.5" style={accent ? { color: "var(--accent-light)" } : undefined}>{value}</div>
      {sub && <div className="text-[9px]" style={{ color: "var(--text-muted)" }}>{sub}</div>}
    </div>
  );
}

function KV({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between">
      <span style={{ color: "var(--text-muted)" }}>{label}</span>
      <span className="mono font-bold">{value}</span>
    </div>
  );
}

function Badge({ trend }: { trend: string }) {
  return <span className={`text-[9px] font-semibold px-1 py-0.5 rounded ${
    trend === "bullish" ? "bg-emerald-500/15 text-emerald-400" :
    trend === "bearish" ? "bg-rose-500/15 text-rose-400" : "bg-gray-500/10 text-gray-400"
  }`}>{trend ?? "—"}</span>;
}

function Loader({ text }: { text: string }) {
  return (
    <div className="text-center py-12" style={{ color: "var(--text-muted)" }}>
      <div className="spinner h-6 w-6 mb-2" style={{ borderColor: "var(--accent)", borderTopColor: "transparent" }} />
      <p className="text-[11px]">{text}</p>
    </div>
  );
}

function Err({ msg }: { msg: string }) {
  return <div className="card" style={{ borderColor: "rgba(244,63,94,0.3)" }}><span className="text-rose-400 text-xs">{msg}</span></div>;
}

function fmt(n: number): string {
  if (n == null || isNaN(n)) return "0";
  return n.toLocaleString("en-US", { maximumFractionDigits: 0 });
}

function fmtVol(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(0)}K`;
  return String(n);
}
