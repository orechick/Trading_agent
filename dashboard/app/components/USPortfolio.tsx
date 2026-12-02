"use client";

import { useState, useEffect, useCallback } from "react";
import { getTradingViewChartUrl, getGoogleFinanceUrl } from "@/lib/data-sources";

/* ── types ── */

interface USPortfolioProps {
  tier: "conservative" | "moderate" | "aggressive";
  onTierChange: (tier: string) => void;
}

interface AssetDetail {
  ticker: string;
  price: number;
  changePct: number;
  volume: number;
  high52: number | null;
  low52: number | null;
  avg50: number | null;
  avg200: number | null;
  signal: {
    trend: string;
    momentum: string;
    signalScore: number;
    rsi: number;
    macdHistogram: number;
    stochK: number;
  } | null;
  sparkline: number[];
}

type D = Record<string, unknown> | null;

/* ── component ── */

export default function USPortfolio({ tier, onTierChange }: USPortfolioProps) {
  const [analysis, setAnalysis] = useState<D>(null);
  const [algo, setAlgo] = useState<D>(null);
  const [loading, setLoading] = useState({ analysis: true, algo: true });
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<AssetDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const fetchData = useCallback(async (t: string) => {
    setLoading({ analysis: true, algo: true });
    const [aRes, algoRes] = await Promise.allSettled([
      fetch(`/api/analysis?tier=${t}`).then((r) => r.json()),
      fetch("/api/algo-compare").then((r) => r.json()),
    ]);
    if (aRes.status === "fulfilled") setAnalysis(aRes.value);
    if (algoRes.status === "fulfilled") setAlgo(algoRes.value);
    setLoading({ analysis: false, algo: false });
  }, []);

  useEffect(() => { fetchData(tier); }, [tier, fetchData]);

  const openAsset = async (ticker: string) => {
    setSelected(ticker);
    setDetail(null);
    setDetailLoading(true);
    try {
      const r = await fetch(`/api/asset-detail?ticker=${encodeURIComponent(ticker)}`);
      const d = await r.json();
      if (!d.error) setDetail(d);
    } catch { /* ignore */ }
    setDetailLoading(false);
  };

  const closeAsset = () => { setSelected(null); setDetail(null); };

  const a = analysis as Record<string, unknown> | null;
  const quotes = (a?.quotes ?? {}) as Record<string, Record<string, number>>;
  const signals = (a?.signals ?? []) as Array<Record<string, unknown>>;
  const orders = (a?.orders ?? []) as Array<Record<string, unknown>>;
  const positions = ((a?.portfolio as Record<string, unknown>)?.positions ?? {}) as Record<string, Record<string, number>>;
  const currency = a?.currency as Record<string, number> | undefined;

  const consensus = ((algo as Record<string, unknown>)?.consensus ?? []) as Array<Record<string, unknown>>;
  const strategies = ((algo as Record<string, unknown>)?.strategies ?? []) as Array<Record<string, unknown>>;
  const regime = (algo as Record<string, unknown>)?.regime as string | undefined;
  const vixProxy = (algo as Record<string, unknown>)?.vixProxy as number | undefined;
  const riskMetrics = (algo as Record<string, unknown>)?.riskMetrics as Record<string, number> | undefined;

  /* Allocation breakdown by class */
  const classBreakdown = computeClassBreakdown(positions);

  const totalUsd = (a?.totalUsd as number) ?? 0;
  const fxRate = (a?.fxRate as number) ?? 3.33;
  const dailyChangePct = computeDailyChange(quotes);

  const isLoading = loading.analysis && loading.algo;

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-32">
        <div className="text-center space-y-3">
          <div className="w-8 h-8 border-2 rounded-full animate-spin mx-auto" style={{ borderColor: "var(--accent)", borderTopColor: "transparent" }} />
          <p className="text-sm" style={{ color: "var(--text-muted)" }}>Loading portfolio...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* ── Inline asset view ── */}
      {selected && (
        <div className="space-y-4 animate-in">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-4">
              <button onClick={closeAsset} className="text-sm px-3 py-1.5 rounded-xl hover:bg-white/5 transition-colors" style={{ color: "var(--text-muted)" }}>&larr; Back</button>
              <span className="text-xl font-bold">{selected}</span>
              {detail && (
                <>
                  <span className="text-xl font-bold tabular-nums">${detail.price?.toFixed(2)}</span>
                  <span className={`text-sm font-semibold px-3 py-1 rounded-full ${detail.changePct >= 0 ? "bg-emerald-500/10 text-emerald-400" : "bg-rose-500/10 text-rose-400"}`}>
                    {detail.changePct >= 0 ? "+" : ""}{detail.changePct?.toFixed(2)}%
                  </span>
                </>
              )}
            </div>
            <a href={getGoogleFinanceUrl(selected, "us")} target="_blank" rel="noopener noreferrer"
              className="text-xs px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 transition-colors" style={{ color: "var(--text-muted)" }}>
              Google Finance &rarr;
            </a>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 rounded-2xl overflow-hidden" style={{ background: "var(--card)", height: "440px" }}>
              <iframe src={getTradingViewChartUrl(selected, "us")} className="w-full h-full" style={{ border: "none" }} />
            </div>

            <div className="space-y-4">
              {detailLoading && (
                <div className="rounded-2xl p-6 flex items-center justify-center" style={{ background: "var(--card)", height: "200px" }}>
                  <div className="w-6 h-6 border-2 rounded-full animate-spin" style={{ borderColor: "var(--accent)", borderTopColor: "transparent" }} />
                </div>
              )}
              {detail && (
                <>
                  {/* Sparkline */}
                  {detail.sparkline?.length > 1 && (
                    <div className="rounded-2xl p-5" style={{ background: "var(--card)" }}>
                      <p className="text-xs font-medium mb-3" style={{ color: "var(--text-muted)" }}>30-Day Price</p>
                      <MiniSparkline data={detail.sparkline} />
                    </div>
                  )}

                  {/* Key Stats */}
                  <div className="rounded-2xl p-5" style={{ background: "var(--card)" }}>
                    <p className="text-xs font-medium mb-4" style={{ color: "var(--text-muted)" }}>Key Stats</p>
                    <div className="space-y-3">
                      <StatRow label="Volume" value={detail.volume ? fmtVol(detail.volume) : "—"} />
                      <StatRow label="52W High" value={detail.high52 ? `$${detail.high52.toFixed(2)}` : "—"} />
                      <StatRow label="52W Low" value={detail.low52 ? `$${detail.low52.toFixed(2)}` : "—"} />
                      {detail.high52 && detail.low52 && (
                        <RangeIndicator low={detail.low52} high={detail.high52} current={detail.price} />
                      )}
                      <StatRow label="SMA 50" value={detail.avg50 ? `$${detail.avg50.toFixed(2)}` : "—"} />
                      <StatRow label="SMA 200" value={detail.avg200 ? `$${detail.avg200.toFixed(2)}` : "—"} />
                    </div>
                  </div>

                  {/* Signals */}
                  {detail.signal && (
                    <div className="rounded-2xl p-5" style={{ background: "var(--card)" }}>
                      <p className="text-xs font-medium mb-4" style={{ color: "var(--text-muted)" }}>Signals</p>
                      <div className="space-y-3">
                        <div className="flex justify-between items-center">
                          <span className="text-sm" style={{ color: "var(--text-muted)" }}>Trend</span>
                          <TrendPill trend={detail.signal.trend} />
                        </div>
                        <StatRow label="RSI" value={detail.signal.rsi?.toFixed(1)} />
                        <StatRow label="MACD" value={detail.signal.macdHistogram?.toFixed(4)} />
                        <StatRow label="Stoch K" value={detail.signal.stochK?.toFixed(1)} />
                        <div className="flex justify-between items-center pt-1">
                          <span className="text-sm" style={{ color: "var(--text-muted)" }}>Score</span>
                          <span className={`text-sm font-bold tabular-nums ${detail.signal.signalScore > 0 ? "text-emerald-400" : detail.signal.signalScore < 0 ? "text-rose-400" : ""}`}>
                            {detail.signal.signalScore > 0 ? "+" : ""}{detail.signal.signalScore.toFixed(3)}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Main portfolio view ── */}
      {!selected && (
        <>
          {/* Hero */}
          <HeroValue
            value={totalUsd}
            changePct={dailyChangePct}
            subtext={`${fmtNum(totalUsd * fxRate)} ILS`}
            regime={regime}
            vixProxy={vixProxy}
          />

          {/* Tier selector */}
          <div className="flex justify-center">
            <div className="inline-flex rounded-2xl p-1" style={{ background: "var(--card)" }}>
              {(["conservative", "moderate", "aggressive"] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => onTierChange(t)}
                  className={`px-5 py-2 rounded-xl text-sm font-medium transition-all ${tier === t ? "text-white shadow-lg" : "hover:bg-white/5"}`}
                  style={tier === t ? { background: "var(--accent)", color: "white" } : { color: "var(--text-muted)" }}
                >
                  {t.charAt(0).toUpperCase() + t.slice(1)}
                </button>
              ))}
            </div>
          </div>

          {/* Allocation bar */}
          {classBreakdown.total > 0 && (
            <div className="rounded-2xl p-6" style={{ background: "var(--card)" }}>
              <p className="text-xs font-medium mb-4" style={{ color: "var(--text-muted)" }}>Portfolio Allocation</p>
              <AllocationBar breakdown={classBreakdown} />
            </div>
          )}

          {/* Strategy Comparison */}
          {strategies.length > 0 && (
            <div className="rounded-2xl p-6" style={{ background: "var(--card)" }}>
              <div className="flex items-center justify-between mb-5">
                <p className="text-sm font-semibold">Strategy Comparison</p>
                {riskMetrics && (
                  <span className="text-xs px-3 py-1 rounded-full" style={{ background: "rgba(255,255,255,0.05)", color: "var(--text-muted)" }}>
                    Beta {riskMetrics.betaToSPY?.toFixed(2)} · Diversification {((riskMetrics.diversificationScore ?? 0) * 100).toFixed(0)}%
                  </span>
                )}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {strategies.map((s) => {
                  const bt = s.backtest as Record<string, number>;
                  const meta = s.metadata as Record<string, number>;
                  return (
                    <div key={s.id as string} className="rounded-xl p-5 space-y-3" style={{ background: "rgba(255,255,255,0.02)" }}>
                      <div className="flex items-center justify-between">
                        <p className="text-sm font-semibold">{s.name as string}</p>
                        <span className={`text-xs font-bold px-2.5 py-1 rounded-full ${bt.sharpe > 1 ? "bg-emerald-500/10 text-emerald-400" : bt.sharpe > 0 ? "bg-amber-500/10 text-amber-400" : "bg-rose-500/10 text-rose-400"}`}>
                          Sharpe {bt.sharpe.toFixed(2)}
                        </span>
                      </div>
                      <p className="text-xs italic" style={{ color: "var(--accent-light)" }}>{s.hypothesis as string}</p>
                      <div className="grid grid-cols-4 gap-3 text-center">
                        <MetricCell label="Win %" value={`${bt.winRate}%`} />
                        <MetricCell label="Sortino" value={bt.sortino.toFixed(2)} positive={bt.sortino > 0} />
                        <MetricCell label="Max DD" value={`${bt.maxDrawdown.toFixed(1)}%`} negative />
                        <MetricCell label="Calmar" value={bt.calmar.toFixed(2)} positive={bt.calmar > 0} />
                      </div>
                      <div className="flex gap-3 text-xs" style={{ color: "var(--text-muted)" }}>
                        <span>Eq {meta.equityWeight?.toFixed(0)}%</span>
                        <span>Bond {meta.bondWeight?.toFixed(0)}%</span>
                        <span>Real {meta.realAssetWeight?.toFixed(0)}%</span>
                        {meta.cashWeight > 0 && <span>Cash {meta.cashWeight?.toFixed(0)}%</span>}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Consensus Recommendations */}
          {consensus.length > 0 && (
            <div className="rounded-2xl p-6" style={{ background: "var(--card)" }}>
              <p className="text-sm font-semibold mb-5">Recommended Allocation</p>
              <div className="space-y-2">
                {consensus.slice(0, 12).map((c) => (
                  <RecommendationRow
                    key={c.ticker as string}
                    ticker={c.ticker as string}
                    weight={c.weight as number}
                    action={c.action as string}
                    score={c.score as number}
                    rsi={c.rsi as number}
                    trend={c.trend as string}
                    onClick={() => openAsset(c.ticker as string)}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Asset Grid */}
          {Object.keys(quotes).length > 0 && (
            <div className="rounded-2xl p-6" style={{ background: "var(--card)" }}>
              <p className="text-sm font-semibold mb-5">Market Overview</p>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
                {Object.entries(quotes).map(([ticker, q]) => {
                  const sig = signals.find((s) => s.ticker === ticker);
                  return (
                    <AssetCard
                      key={ticker}
                      ticker={ticker}
                      price={q.price}
                      changePct={q.changePct ?? 0}
                      trend={(sig?.trend as string) ?? ""}
                      onClick={() => openAsset(ticker)}
                    />
                  );
                })}
              </div>
            </div>
          )}

          {/* Trade Orders */}
          {orders.length > 0 && (
            <div className="rounded-2xl p-6" style={{ background: "var(--card)" }}>
              <div className="flex items-center justify-between mb-5">
                <p className="text-sm font-semibold">Trade Orders</p>
                <button
                  onClick={() => { navigator.clipboard.writeText(orders.map((o) => o.ibkrCommand as string).join("\n")); }}
                  className="text-xs px-4 py-2 rounded-xl font-medium transition-colors hover:bg-white/10"
                  style={{ background: "rgba(255,255,255,0.05)", color: "var(--text-muted)" }}
                >
                  Copy All
                </button>
              </div>
              <div className="space-y-2">
                {orders.map((o, i) => (
                  <div key={i} className="flex items-center justify-between py-3 border-b" style={{ borderColor: "rgba(255,255,255,0.04)" }}>
                    <div className="flex items-center gap-3">
                      <span className={`text-xs font-bold px-2.5 py-1 rounded-lg ${o.action === "BUY" ? "bg-emerald-500/10 text-emerald-400" : "bg-rose-500/10 text-rose-400"}`}>
                        {o.action as string}
                      </span>
                      <span className="text-sm font-semibold">{o.ticker as string}</span>
                    </div>
                    <div className="flex items-center gap-4">
                      <span className="text-sm tabular-nums" style={{ color: "var(--text-secondary)" }}>
                        {o.shares as number} @ ${(o.price as number)?.toFixed(2)}
                      </span>
                      <button
                        onClick={() => { navigator.clipboard.writeText(o.ibkrCommand as string); }}
                        className="text-xs px-3 py-1.5 rounded-lg hover:bg-white/10 transition-colors"
                        style={{ background: "rgba(255,255,255,0.03)", color: "var(--accent-light)" }}
                      >
                        Copy
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* News placeholder */}
          <div className="rounded-2xl p-8 text-center" style={{ background: "var(--card)" }}>
            <p className="text-sm font-semibold mb-2">Market Intelligence</p>
            <p className="text-xs" style={{ color: "var(--text-muted)" }}>
              AI-powered news summaries and strategy insights coming soon.
            </p>
          </div>
        </>
      )}
    </div>
  );
}

/* ═══════ Helper components ═══════ */

function HeroValue({ value, changePct, subtext, regime, vixProxy }: {
  value: number; changePct: number; subtext: string; regime?: string; vixProxy?: number;
}) {
  return (
    <div className="rounded-2xl p-8 text-center" style={{ background: "var(--card)" }}>
      <p className="text-xs font-medium mb-2" style={{ color: "var(--text-muted)" }}>Total Portfolio Value</p>
      <p className="text-4xl font-bold tracking-tight tabular-nums">${fmtNum(value)}</p>
      <div className="flex items-center justify-center gap-3 mt-2">
        <span className={`text-lg font-semibold ${changePct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
          {changePct >= 0 ? "+" : ""}{changePct.toFixed(2)}%
        </span>
        <span className="text-sm" style={{ color: "var(--text-muted)" }}>{subtext}</span>
      </div>
      {regime && (
        <div className="flex items-center justify-center gap-3 mt-3">
          <span className={`text-xs font-semibold px-3 py-1 rounded-full ${
            regime === "bull" ? "bg-emerald-500/10 text-emerald-400" :
            regime === "bear" ? "bg-rose-500/10 text-rose-400" :
            regime === "crisis" ? "bg-red-500/10 text-red-400" : "bg-amber-500/10 text-amber-400"
          }`}>{regime.toUpperCase()} regime</span>
          {vixProxy !== undefined && (
            <span className="text-xs" style={{ color: "var(--text-muted)" }}>VIX ~{vixProxy.toFixed(0)}</span>
          )}
        </div>
      )}
    </div>
  );
}

interface ClassBreakdown { equity: number; bond: number; real: number; cash: number; total: number; }

function AllocationBar({ breakdown }: { breakdown: ClassBreakdown }) {
  const { equity, bond, real, cash, total } = breakdown;
  if (total === 0) return null;
  const pct = (v: number) => ((v / total) * 100).toFixed(1);
  const segments = [
    { label: "Equity", value: equity, color: "#818cf8", pctStr: pct(equity) },
    { label: "Bonds", value: bond, color: "#34d399", pctStr: pct(bond) },
    { label: "Real Assets", value: real, color: "#fbbf24", pctStr: pct(real) },
    { label: "Cash", value: cash, color: "#94a3b8", pctStr: pct(cash) },
  ].filter((s) => s.value > 0);

  return (
    <div>
      {/* Bar */}
      <div className="flex h-4 rounded-full overflow-hidden mb-4" style={{ background: "rgba(255,255,255,0.05)" }}>
        {segments.map((s) => (
          <div key={s.label} className="h-full transition-all" style={{ width: `${s.pctStr}%`, background: s.color }} />
        ))}
      </div>
      {/* Legend */}
      <div className="flex flex-wrap gap-5">
        {segments.map((s) => (
          <div key={s.label} className="flex items-center gap-2">
            <div className="w-2.5 h-2.5 rounded-full" style={{ background: s.color }} />
            <span className="text-xs" style={{ color: "var(--text-muted)" }}>{s.label}</span>
            <span className="text-xs font-semibold tabular-nums">{s.pctStr}%</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function AssetCard({ ticker, price, changePct, trend, onClick }: {
  ticker: string; price: number; changePct: number; trend: string; onClick: () => void;
}) {
  return (
    <button onClick={onClick}
      className="rounded-xl p-4 text-left transition-all hover:scale-[1.02] active:scale-[0.98]"
      style={{ background: "rgba(255,255,255,0.02)", border: "1px solid rgba(255,255,255,0.04)" }}
    >
      <div className="flex items-center justify-between mb-2">
        <span className="text-sm font-bold">{ticker}</span>
        {trend && <TrendPill trend={trend} />}
      </div>
      <p className="text-lg font-bold tabular-nums">${price?.toFixed(2)}</p>
      <p className={`text-sm font-semibold tabular-nums ${changePct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
        {changePct >= 0 ? "+" : ""}{changePct.toFixed(2)}%
      </p>
    </button>
  );
}

function RecommendationRow({ ticker, weight, action, score, rsi, trend, onClick }: {
  ticker: string; weight: number; action: string; score: number; rsi: number; trend: string; onClick: () => void;
}) {
  return (
    <button onClick={onClick} className="w-full flex items-center gap-3 py-3 px-2 rounded-xl hover:bg-white/[0.02] transition-colors text-left">
      <span className="text-sm font-bold w-14">{ticker}</span>
      <div className="flex-1 h-2.5 rounded-full overflow-hidden" style={{ background: "rgba(255,255,255,0.05)" }}>
        <div className="h-full rounded-full transition-all" style={{
          width: `${Math.min(100, weight)}%`,
          background: action === "sell" ? "#fb7185" :
            action === "overweight" ? "#34d399" :
            action === "underweight" ? "#fbbf24" : "var(--accent)"
        }} />
      </div>
      <span className="text-sm font-bold tabular-nums w-16 text-right">{weight.toFixed(1)}%</span>
      <span className={`text-xs font-semibold px-2.5 py-1 rounded-lg w-24 text-center ${
        action === "overweight" || action === "buy" ? "bg-emerald-500/10 text-emerald-400" :
        action === "sell" ? "bg-rose-500/10 text-rose-400" :
        action === "underweight" ? "bg-amber-500/10 text-amber-400" : "bg-white/5 text-gray-400"
      }`}>{action}</span>
      <span className="text-xs tabular-nums w-10 text-right" style={{ color: "var(--text-muted)" }}>RSI {rsi?.toFixed(0)}</span>
      <TrendPill trend={trend} />
    </button>
  );
}

function MetricCell({ label, value, positive, negative }: { label: string; value: string; positive?: boolean; negative?: boolean }) {
  return (
    <div>
      <p className="text-[10px]" style={{ color: "var(--text-muted)" }}>{label}</p>
      <p className={`text-sm font-bold tabular-nums ${positive ? "text-emerald-400" : negative ? "text-rose-400" : ""}`}>{value}</p>
    </div>
  );
}

function TrendPill({ trend }: { trend: string }) {
  return (
    <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
      trend === "bullish" ? "bg-emerald-500/10 text-emerald-400" :
      trend === "bearish" ? "bg-rose-500/10 text-rose-400" : "bg-white/5 text-gray-400"
    }`}>{trend || "—"}</span>
  );
}

function MiniSparkline({ data }: { data: number[] }) {
  const min = Math.min(...data);
  const max = Math.max(...data);
  const range = max - min || 1;
  const h = 48, w = 240;
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * w},${h - ((v - min) / range) * h}`).join(" ");
  const up = data[data.length - 1] >= data[0];
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full" style={{ height: "48px" }}>
      <polyline points={pts} fill="none" stroke={up ? "#34d399" : "#fb7185"} strokeWidth="1.5" />
    </svg>
  );
}

function RangeIndicator({ low, high, current }: { low: number; high: number; current: number }) {
  const pct = Math.min(100, Math.max(0, ((current - low) / (high - low)) * 100));
  return (
    <div className="pt-1">
      <div className="flex justify-between text-[10px] tabular-nums mb-1" style={{ color: "var(--text-muted)" }}>
        <span>${low.toFixed(2)}</span>
        <span>${high.toFixed(2)}</span>
      </div>
      <div className="h-2 rounded-full overflow-hidden" style={{ background: "rgba(255,255,255,0.06)" }}>
        <div className="h-full rounded-full" style={{ width: `${pct}%`, background: "var(--accent)" }} />
      </div>
    </div>
  );
}

function StatRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between items-center">
      <span className="text-sm" style={{ color: "var(--text-muted)" }}>{label}</span>
      <span className="text-sm font-semibold tabular-nums">{value}</span>
    </div>
  );
}

/* ═══════ Helpers ═══════ */

const ASSET_CLASSES: Record<string, "equity" | "bond" | "real" | "cash"> = {
  SPY: "equity", VT: "equity", XLK: "equity", XLF: "equity", XLE: "equity",
  XLV: "equity", EFA: "equity", EEM: "equity", IWM: "equity",
  BND: "bond", TLT: "bond", TIP: "bond",
  GLD: "real", VNQ: "real", DBC: "real",
  CASH: "cash",
};

function computeClassBreakdown(positions: Record<string, Record<string, number>>): ClassBreakdown {
  const bd: ClassBreakdown = { equity: 0, bond: 0, real: 0, cash: 0, total: 0 };
  for (const [ticker, pos] of Object.entries(positions)) {
    const mv = pos.marketValue ?? 0;
    const cls = ASSET_CLASSES[ticker] ?? "equity";
    bd[cls] += mv;
    bd.total += mv;
  }
  return bd;
}

function computeDailyChange(quotes: Record<string, Record<string, number>>): number {
  const vals = Object.values(quotes);
  if (vals.length === 0) return 0;
  const avg = vals.reduce((s, q) => s + (q.changePct ?? 0), 0) / vals.length;
  return avg;
}

function fmtNum(n: number): string {
  if (n == null || isNaN(n)) return "0";
  return n.toLocaleString("en-US", { maximumFractionDigits: 0 });
}

function fmtVol(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(0)}K`;
  return String(n);
}
