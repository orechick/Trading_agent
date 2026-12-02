"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { getTradingViewChartUrl } from "@/lib/data-sources";

type D = Record<string, any> | null;

interface ILPortfolioProps {
  tier: "conservative" | "moderate" | "aggressive";
  onTierChange: (tier: string) => void;
}

type ILTab = "watchlist" | "algo";

export default function ILPortfolio({ tier, onTierChange }: ILPortfolioProps) {
  const [tab, setTab] = useState<ILTab>("watchlist");
  const [data, setData] = useState<D>(null);
  const [watchlistData, setWatchlistData] = useState<D>(null);
  const [loading, setLoading] = useState(false);
  const [wlLoading, setWlLoading] = useState(false);
  const [chartTicker, setChartTicker] = useState<string | null>(null);
  const [selectedStrategy, setSelectedStrategy] = useState<string | null>(null);
  const fetched = useRef(false);
  const wlFetched = useRef(false);

  const fetchAlgo = useCallback(async () => {
    if (fetched.current) return;
    fetched.current = true;
    setLoading(true);
    try {
      const r = await fetch("/api/il-portfolio");
      setData(await r.json());
    } catch { /* ignore */ }
    setLoading(false);
  }, []);

  const fetchWatchlist = useCallback(async () => {
    if (wlFetched.current) return;
    wlFetched.current = true;
    setWlLoading(true);
    try {
      const r = await fetch("/api/portfolio-track");
      setWatchlistData(await r.json());
    } catch { /* ignore */ }
    setWlLoading(false);
  }, []);

  useEffect(() => {
    if (tab === "algo") fetchAlgo();
    else fetchWatchlist();
  }, [tab, fetchAlgo, fetchWatchlist]);

  const refreshWl = () => { wlFetched.current = false; setWatchlistData(null); fetchWatchlist(); };
  const refreshAlgo = () => { fetched.current = false; setData(null); fetchAlgo(); };

  return (
    <div className="space-y-6 fade-in">
      {/* Tab Selector */}
      <div className="flex gap-2">
        <button onClick={() => setTab("watchlist")}
          className={`px-5 py-2.5 rounded-xl text-sm font-semibold transition-all ${tab === "watchlist" ? "text-white shadow-lg" : "hover:bg-white/5"}`}
          style={tab === "watchlist" ? { background: "linear-gradient(135deg, var(--accent), #6366f1)" } : { color: "var(--text-muted)" }}>
          My Portfolio (85K)
        </button>
        <button onClick={() => setTab("algo")}
          className={`px-5 py-2.5 rounded-xl text-sm font-semibold transition-all ${tab === "algo" ? "text-white shadow-lg" : "hover:bg-white/5"}`}
          style={tab === "algo" ? { background: "linear-gradient(135deg, var(--accent), #6366f1)" } : { color: "var(--text-muted)" }}>
          Algo Strategies
        </button>
      </div>

      {tab === "watchlist" ? (
        <WatchlistView data={watchlistData} loading={wlLoading} refresh={refreshWl} chartTicker={chartTicker} setChartTicker={setChartTicker} />
      ) : (
        <AlgoView data={data} loading={loading} refresh={refreshAlgo} chartTicker={chartTicker} setChartTicker={setChartTicker}
          selectedStrategy={selectedStrategy} setSelectedStrategy={setSelectedStrategy} />
      )}
    </div>
  );
}

/* ─── Watchlist View ─── */
function WatchlistView({ data, loading, refresh, chartTicker, setChartTicker }: {
  data: D; loading: boolean; refresh: () => void;
  chartTicker: string | null; setChartTicker: (t: string | null) => void;
}) {
  if (loading || !data) {
    return (
      <div className="flex flex-col items-center justify-center py-20 fade-in">
        <div className="spinner h-8 w-8 mb-4" style={{ borderColor: "var(--accent)", borderTopColor: "transparent" }} />
        <p className="text-sm" style={{ color: "var(--text-muted)" }}>Loading portfolio watchlist...</p>
      </div>
    );
  }

  const portfolio = (data.portfolio ?? []) as any[];
  const hedging = data.hedging ?? {};
  const indicators = data.indicators ?? {};
  const activeTriggers = (indicators.activeTriggers ?? []) as any[];
  const allTriggers = (indicators.triggers ?? []) as any[];
  const entryStrategy = data.entryStrategy;
  const sectorAlloc = data.sectorAllocation ?? {};
  const totalIls = data.totalIls ?? 85000;
  const expectedDiv = data.expectedDividends ?? 0;

  return (
    <div className="space-y-6">
      {/* Hero */}
      <div className="rounded-2xl p-8" style={{ background: "linear-gradient(135deg, rgba(16,16,28,0.8), rgba(22,22,38,0.6))", border: "1px solid var(--border)" }}>
        <div className="flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="text-center md:text-left">
            <p className="text-xs font-medium uppercase tracking-widest mb-2" style={{ color: "var(--text-muted)" }}>
              IL Portfolio Watchlist
            </p>
            <div className="text-4xl font-extrabold tracking-tight mb-1" style={{ fontFeatureSettings: "'tnum'" }}>
              {totalIls.toLocaleString()} &#8362;
            </div>
            <p className="text-sm" style={{ color: "var(--text-muted)" }}>
              {portfolio.length} securities &middot; Est. dividends ~{Math.round(expectedDiv).toLocaleString()} &#8362;/yr
            </p>
          </div>
          <div className="flex items-center gap-4">
            {activeTriggers.length > 0 && (
              <span className="text-xs font-bold px-3 py-1.5 rounded-full bg-amber-500/15 text-amber-400 animate-pulse">
                {activeTriggers.length} Alert{activeTriggers.length > 1 ? "s" : ""} Active
              </span>
            )}
            <button onClick={refresh} className="text-xs px-3 py-1.5 rounded-lg transition-colors hover:bg-white/5" style={{ color: "var(--accent-light)" }}>
              Refresh
            </button>
          </div>
        </div>

        {/* Hedging breakdown */}
        <div className="flex gap-4 mt-4 justify-center md:justify-start">
          <div className="text-center">
            <div className="text-lg font-bold" style={{ color: "var(--cyan)" }}>{hedging.unhedgedUsd ?? 0}%</div>
            <div className="text-[10px] uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>USD Unhedged</div>
          </div>
          <div className="text-center">
            <div className="text-lg font-bold" style={{ color: "var(--accent-light)" }}>{hedging.hedged ?? 0}%</div>
            <div className="text-[10px] uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>Hedged</div>
          </div>
          <div className="text-center">
            <div className="text-lg font-bold" style={{ color: "var(--green)" }}>{hedging.pureIls ?? 0}%</div>
            <div className="text-[10px] uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>Pure ILS</div>
          </div>
        </div>
      </div>

      {/* Active Alerts */}
      {activeTriggers.length > 0 && (
        <div className="rounded-2xl p-5" style={{ background: "rgba(245,158,11,0.06)", border: "1px solid rgba(245,158,11,0.2)" }}>
          <h3 className="text-sm font-bold mb-3 text-amber-400">Active Alerts</h3>
          <div className="space-y-2">
            {activeTriggers.map((t: any) => (
              <div key={t.id} className="flex items-center gap-3 text-sm">
                <span className={`w-2 h-2 rounded-full flex-shrink-0 ${t.type === "buy_signal" ? "bg-emerald-400" : t.type === "sell_signal" ? "bg-rose-400" : "bg-amber-400"}`} />
                <span className="font-semibold flex-shrink-0">{t.name}</span>
                <span className="mono text-xs" style={{ color: "var(--text-secondary)" }}>
                  {t.currentValue?.toFixed(2)} {t.condition} {typeof t.triggerValue === "number" ? t.triggerValue : ""}
                </span>
                <span className="ml-auto text-xs text-right" style={{ color: "var(--text-muted)" }}>{t.actionHe}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Holdings Table */}
      <div className="rounded-2xl p-6" style={{ background: "var(--bg-card)", border: "1px solid var(--border)" }}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-bold">Holdings</h3>
          <span className="text-[11px] px-3 py-1 rounded-full" style={{ background: "var(--accent-glow)", color: "var(--accent-light)" }}>
            {portfolio.length} positions
          </span>
        </div>

        <div className="space-y-2">
          {portfolio.map((h: any) => (
            <div key={h.ticker} className="flex items-center gap-3">
              <button onClick={() => setChartTicker(chartTicker === h.ticker ? null : h.ticker)}
                className="font-bold text-xs w-28 text-left hover:text-[var(--accent-light)] transition-colors truncate"
                title={h.nameHe}>
                {h.name.length > 20 ? h.name.slice(0, 18) + "..." : h.name}
              </button>
              <div className="flex-1 h-5 rounded-full overflow-hidden" style={{ background: "rgba(255,255,255,0.04)" }}>
                <div className="h-full rounded-full flex items-center pl-2 transition-all duration-500" style={{
                  width: `${Math.max(2, h.targetPct)}%`,
                  background: h.hedging === "hedged"
                    ? "linear-gradient(90deg, var(--accent), #6366f1)"
                    : h.hedging === "ils"
                    ? "linear-gradient(90deg, #34d399, #059669)"
                    : h.type === "bond"
                    ? "linear-gradient(90deg, #60a5fa, #3b82f6)"
                    : "linear-gradient(90deg, #f59e0b, #d97706)"
                }}>
                  {h.targetPct > 7 && <span className="text-[9px] font-bold text-white/90">{h.targetPct}%</span>}
                </div>
              </div>
              <span className="mono text-xs font-bold w-10 text-right">{h.targetPct}%</span>
              <span className="mono text-xs w-16 text-right" style={{ color: "var(--text-secondary)" }}>
                {(h.amountIls / 1000).toFixed(1)}K
              </span>
              <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full w-20 text-center ${
                h.hedging === "hedged" ? "bg-purple-500/15 text-purple-400" :
                h.hedging === "ils" ? "bg-emerald-500/15 text-emerald-400" :
                h.hedging === "natural_usd" ? "bg-amber-500/15 text-amber-400" :
                "bg-cyan-500/15 text-cyan-400"
              }`}>
                {h.hedging === "unhedged" ? "USD" : h.hedging === "hedged" ? "Hedged" : h.hedging === "ils" ? "ILS" : "USD Nat"}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Sector Allocation */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {Object.entries(sectorAlloc).sort(([,a]: any, [,b]: any) => b - a).map(([sector, pct]: any) => (
          <div key={sector} className="rounded-2xl p-4" style={{ background: "var(--bg-card)", border: "1px solid var(--border)" }}>
            <div className="text-[10px] font-medium uppercase tracking-widest mb-1" style={{ color: "var(--text-muted)" }}>{sector}</div>
            <div className="text-lg font-bold">{pct}%</div>
          </div>
        ))}
      </div>

      {/* Indicator Watchlist */}
      <div className="rounded-2xl p-6" style={{ background: "var(--bg-card)", border: "1px solid var(--border)" }}>
        <h3 className="text-sm font-bold mb-4">Indicator Monitor</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {allTriggers.map((t: any) => (
            <div key={t.id} className="flex items-center gap-3 p-3 rounded-xl transition-all" style={{
              background: t.triggered ? (t.type === "buy_signal" ? "rgba(16,185,129,0.08)" : "rgba(244,63,94,0.08)") : "rgba(255,255,255,0.02)",
              border: `1px solid ${t.triggered ? (t.type === "buy_signal" ? "rgba(16,185,129,0.25)" : "rgba(244,63,94,0.25)") : "var(--border)"}`,
            }}>
              <span className={`w-2 h-2 rounded-full flex-shrink-0 ${
                t.triggered ? (t.type === "buy_signal" ? "bg-emerald-400" : t.type === "sell_signal" ? "bg-rose-400" : "bg-amber-400")
                : "bg-gray-600"
              }`} />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold truncate">{t.name}</span>
                  <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full ${
                    t.priority === "high" ? "bg-rose-500/15 text-rose-400" :
                    t.priority === "medium" ? "bg-amber-500/15 text-amber-400" :
                    "bg-gray-500/10 text-gray-400"
                  }`}>{t.priority}</span>
                </div>
                <div className="text-[10px] mt-0.5" style={{ color: "var(--text-muted)" }}>
                  {t.currentValue != null ? (
                    <span className="mono">{t.currentValue.toFixed(2)} {t.condition} {typeof t.triggerValue === "number" ? t.triggerValue : ""}</span>
                  ) : (
                    <span>Awaiting data</span>
                  )}
                  <span className="mx-1">&middot;</span>
                  <span>{t.actionHe}</span>
                </div>
              </div>
              <span className={`text-[9px] font-bold px-2 py-0.5 rounded-full ${
                t.type === "buy_signal" ? "bg-emerald-500/15 text-emerald-400" :
                t.type === "sell_signal" ? "bg-rose-500/15 text-rose-400" :
                "bg-amber-500/15 text-amber-400"
              }`}>
                {t.type === "buy_signal" ? "BUY" : t.type === "sell_signal" ? "SELL" : "REBAL"}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Entry Strategy */}
      {entryStrategy && (
        <div className="rounded-2xl p-6" style={{ background: "var(--bg-card)", border: "1px solid var(--border)" }}>
          <h3 className="text-sm font-bold mb-4">Entry Strategy (DCA)</h3>
          <div className="space-y-3">
            {entryStrategy.tranches?.map((tr: any, i: number) => (
              <div key={i} className="flex items-center gap-4">
                <span className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold" style={{ background: "var(--accent-glow)", color: "var(--accent-light)" }}>
                  {i + 1}
                </span>
                <div className="flex-1">
                  <div className="text-sm font-semibold">{tr.month}</div>
                  <div className="text-[11px]" style={{ color: "var(--text-muted)" }}>{tr.items}</div>
                </div>
                <span className="mono text-sm font-bold">{(tr.amountIls / 1000).toFixed(0)}K &#8362;</span>
              </div>
            ))}
          </div>
          <p className="text-[11px] mt-3 p-2 rounded-lg" style={{ background: "rgba(245,158,11,0.06)", color: "var(--yellow)" }}>
            {entryStrategy.rule}
          </p>
        </div>
      )}

      {/* TradingView Chart */}
      {chartTicker && (
        <div className="rounded-2xl overflow-hidden fade-in" style={{ border: "1px solid var(--border)" }}>
          <div className="flex items-center justify-between px-4 py-2" style={{ background: "var(--bg-card)" }}>
            <span className="text-sm font-bold">{chartTicker}</span>
            <button onClick={() => setChartTicker(null)} className="text-lg leading-none px-2 hover:text-white" style={{ color: "var(--text-muted)" }}>&times;</button>
          </div>
          <iframe src={getTradingViewChartUrl(chartTicker, "il")} className="w-full" style={{ height: "400px", border: "none" }} />
        </div>
      )}
    </div>
  );
}

/* ─── Algo Strategies View ─── */
function AlgoView({ data, loading, refresh, chartTicker, setChartTicker, selectedStrategy, setSelectedStrategy }: {
  data: D; loading: boolean; refresh: () => void;
  chartTicker: string | null; setChartTicker: (t: string | null) => void;
  selectedStrategy: string | null; setSelectedStrategy: (s: string | null) => void;
}) {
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

  return (
    <div className="space-y-6">
      {/* Hero Section */}
      <div className="rounded-2xl p-8 text-center" style={{ background: "linear-gradient(135deg, rgba(16,16,28,0.8), rgba(22,22,38,0.6))", border: "1px solid var(--border)" }}>
        <p className="text-xs font-medium uppercase tracking-widest mb-2" style={{ color: "var(--text-muted)" }}>
          Israel Portfolio — TASE Algo Engine
        </p>
        <div className="text-4xl font-extrabold tracking-tight mb-1" style={{ fontFeatureSettings: "'tnum'" }}>
          {tickerCount} Assets Scanned
        </div>
        <p className="text-sm mb-4" style={{ color: "var(--text-muted)" }}>
          {strategies.length} strategies &middot; {consensus.length} positions in consensus
        </p>
        <div className="flex items-center justify-center gap-3">
          <span className={`text-xs font-bold px-3 py-1 rounded-full ${
            regime.includes("bull") ? "bg-emerald-500/15 text-emerald-400" :
            regime === "bear" ? "bg-rose-500/15 text-rose-400" :
            "bg-amber-500/15 text-amber-400"
          }`}>
            {regime.toUpperCase().replace("_", " ")}
          </span>
          {data.vixProxy != null && (
            <span className="text-xs" style={{ color: "var(--text-muted)" }}>Vol: {data.vixProxy}%</span>
          )}
          <button onClick={refresh} className="text-xs px-3 py-1 rounded-lg transition-colors hover:bg-white/5" style={{ color: "var(--accent-light)" }}>
            Refresh
          </button>
        </div>
      </div>

      {/* Strategy Selector */}
      <div className="flex gap-2 flex-wrap">
        <button onClick={() => setSelectedStrategy(null)}
          className={`px-4 py-2 rounded-xl text-xs font-semibold transition-all ${!selectedStrategy ? "text-white shadow-lg" : "hover:bg-white/5"}`}
          style={!selectedStrategy ? { background: "linear-gradient(135deg, var(--accent), #6366f1)" } : { color: "var(--text-muted)" }}>
          Consensus
        </button>
        {strategies.map((s: any) => (
          <button key={s.id} onClick={() => setSelectedStrategy(s.id)}
            className={`px-4 py-2 rounded-xl text-xs font-semibold transition-all ${selectedStrategy === s.id ? "text-white shadow-lg" : "hover:bg-white/5"}`}
            style={selectedStrategy === s.id ? { background: "linear-gradient(135deg, var(--accent), #6366f1)" } : { color: "var(--text-muted)" }}>
            {s.name}
          </button>
        ))}
      </div>

      {/* Strategy Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {strategies.map((s: any) => (
          <div key={s.id} className="rounded-2xl p-5 transition-all cursor-pointer"
            onClick={() => setSelectedStrategy(selectedStrategy === s.id ? null : s.id)}
            style={{ background: "var(--bg-card)", border: `1px solid ${selectedStrategy === s.id ? "var(--accent)" : "var(--border)"}` }}>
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

      {/* Allocation Table */}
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

      {/* Chart */}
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
