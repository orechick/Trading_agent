"use client";

import { useState, useEffect, useCallback, useRef } from "react";

type D = Record<string, any> | null;

export default function StrategyLab() {
  const [algoData, setAlgoData] = useState<D>(null);
  const [backtest, setBacktest] = useState<D>(null);
  const [loading, setLoading] = useState<Record<string, boolean>>({});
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

  useEffect(() => {
    load("algo", "/api/algo-compare", setAlgoData);
    load("backtest", "/api/backtest", setBacktest);
  }, [load]);

  const strategies: any[] = algoData?.strategies ?? [];
  const consensus: any[] = algoData?.consensus ?? [];
  const insights: any[] = algoData?.insights ?? [];

  // --- safe metric helpers (algo-compare has no backtest fields; show real allocation data) ---
  const BOND_TICKERS = new Set(["BND", "TLT", "TIP", "AGG", "IEF", "SHY", "LQD", "GOVT", "BNDX", "TLH"]);
  const ALT_TICKERS = new Set(["GLD", "SLV", "DBC", "VNQ", "GSG"]);
  const num = (v: any): number | null => (typeof v === "number" && isFinite(v) ? v : null);
  const f = (v: any, digits = 2, suffix = ""): string => {
    const n = num(v);
    return n == null ? "—" : n.toFixed(digits) + suffix;
  };
  const weights = (alloc: any) => {
    let equity = 0, bond = 0, alt = 0;
    if (alloc && typeof alloc === "object") {
      for (const [t, w] of Object.entries(alloc)) {
        const pct = (num(w) ?? 0) * 100;
        if (BOND_TICKERS.has(t)) bond += pct;
        else if (ALT_TICKERS.has(t)) alt += pct;
        else equity += pct;
      }
    }
    return { equity, bond, alt };
  };
  const metricsOf = (s: any) => {
    const bt = s?.backtest ?? {};
    const md = s?.metadata ?? {};
    const w = weights(s?.allocations);
    return {
      sharpe: num(bt.sharpe),
      sortino: num(bt.sortino),
      winRate: num(bt.winRate),
      maxDrawdown: num(bt.maxDrawdown),
      equityWeight: num(md.equityWeight) ?? w.equity,
      bondWeight: num(md.bondWeight) ?? w.bond,
      turnover: num(md.turnover),
      holdings: s?.allocations && typeof s.allocations === "object" ? Object.keys(s.allocations).length : 0,
    };
  };

  const mockRuns = [
    { date: "2026-12-01", regime: "Bull", top: "SPY +2.1%", change: "Rotated 5% from bonds to equities" },
    { date: "2026-11-30", regime: "Bull", top: "XLK +1.8%", change: "Increased tech allocation by 3%" },
    { date: "2026-11-29", regime: "Sideways", top: "GLD +0.9%", change: "Added gold hedge, reduced small-cap" },
    { date: "2026-11-28", regime: "Sideways", top: "BND +0.4%", change: "No rebalance needed (drift < 2%)" },
    { date: "2026-11-27", regime: "Recovery", top: "EEM +2.5%", change: "Shifted to emerging markets on recovery signal" },
  ];

  return (
    <div className="space-y-8">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Strategy Lab</h1>
        <p className="text-sm mt-1" style={{ color: "var(--text-muted)" }}>
          Paper-driven algo strategies compared daily
        </p>
      </div>

      {/* Strategy Scorecards */}
      {loading.algo ? (
        <Skeleton lines={1} height="h-28" />
      ) : strategies.length > 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {strategies.map((s: any) => {
            const m = metricsOf(s);
            const hasSharpe = m.sharpe != null;
            const borderColor = !hasSharpe
              ? "var(--accent)"
              : m.sharpe! > 1 ? "#34d399" : m.sharpe! > 0 ? "#fbbf24" : "#fb7185";
            return (
              <div
                key={s.id}
                className="rounded-2xl p-6"
                style={{
                  background: "var(--card)",
                  borderLeft: `3px solid ${borderColor}`,
                }}
              >
                <p className="text-xs font-medium mb-3" style={{ color: "var(--text-muted)" }}>
                  {s.name}
                </p>
                {hasSharpe ? (
                  <>
                    <div className="text-3xl font-bold tracking-tight">{f(m.sharpe)}</div>
                    <p className="text-[10px] mt-0.5" style={{ color: "var(--text-muted)" }}>
                      Sharpe Ratio
                    </p>
                  </>
                ) : (
                  <>
                    <div className="text-3xl font-bold tracking-tight">{f(m.equityWeight, 0, "%")}</div>
                    <p className="text-[10px] mt-0.5" style={{ color: "var(--text-muted)" }}>
                      Equity allocation
                    </p>
                  </>
                )}
                <div className="flex gap-4 mt-4 text-xs" style={{ color: "var(--text-secondary)" }}>
                  <div>
                    <span className="font-semibold">{f(m.bondWeight, 0, "%")}</span>
                    <span className="ml-1" style={{ color: "var(--text-muted)" }}>bonds</span>
                  </div>
                  <div>
                    <span className="font-semibold">{m.holdings}</span>
                    <span className="ml-1" style={{ color: "var(--text-muted)" }}>holdings</span>
                  </div>
                  {hasSharpe && (
                    <div>
                      <span className="font-semibold text-rose-400">{f(m.maxDrawdown, 1, "%")}</span>
                      <span className="ml-1" style={{ color: "var(--text-muted)" }}>max DD</span>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      {/* Comparison Table */}
      {strategies.length > 0 && (
        <div className="rounded-2xl overflow-hidden" style={{ background: "var(--card)" }}>
          <div className="p-6 pb-3">
            <h2 className="text-sm font-bold">Strategy Comparison</h2>
          </div>
          <div className="overflow-x-auto px-6 pb-6">
            <table className="w-full text-xs">
              <thead>
                <tr
                  className="border-b text-left"
                  style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}
                >
                  <th className="py-2.5 font-medium">Strategy</th>
                  <th className="py-2.5 font-medium text-right">Sharpe</th>
                  <th className="py-2.5 font-medium text-right">Sortino</th>
                  <th className="py-2.5 font-medium text-right">Win%</th>
                  <th className="py-2.5 font-medium text-right">Max DD</th>
                  <th className="py-2.5 font-medium text-right">Equity</th>
                  <th className="py-2.5 font-medium text-right">Bonds</th>
                  <th className="py-2.5 font-medium text-right">Turnover</th>
                </tr>
              </thead>
              <tbody>
                {strategies.map((s: any, i: number) => {
                  const m = metricsOf(s);
                  return (
                  <tr
                    key={s.id}
                    className="border-b"
                    style={{
                      borderColor: "rgba(255,255,255,0.04)",
                      background: i % 2 === 0 ? "transparent" : "rgba(255,255,255,0.015)",
                    }}
                  >
                    <td className="py-3">
                      <div className="font-semibold">{s.name}</div>
                      <div className="text-[10px]" style={{ color: "var(--text-muted)" }}>
                        {s.source ?? s.description ?? ""}
                      </div>
                    </td>
                    <td
                      className={`py-3 text-right font-bold tabular-nums ${
                        m.sharpe == null ? "" : m.sharpe > 0 ? "text-emerald-400" : "text-rose-400"
                      }`}
                    >
                      {f(m.sharpe)}
                    </td>
                    <td
                      className={`py-3 text-right tabular-nums ${
                        m.sortino == null ? "" : m.sortino > 0 ? "text-emerald-400" : "text-rose-400"
                      }`}
                    >
                      {f(m.sortino)}
                    </td>
                    <td className="py-3 text-right tabular-nums">{f(m.winRate, 0, "%")}</td>
                    <td className="py-3 text-right tabular-nums text-rose-400">
                      {f(m.maxDrawdown, 1, "%")}
                    </td>
                    <td className="py-3 text-right tabular-nums">{f(m.equityWeight, 0, "%")}</td>
                    <td className="py-3 text-right tabular-nums">{f(m.bondWeight, 0, "%")}</td>
                    <td className="py-3 text-right tabular-nums">
                      {m.turnover == null ? "—" : (m.turnover * 100).toFixed(0) + "%"}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Run History */}
      <div className="rounded-2xl p-6" style={{ background: "var(--card)" }}>
        <h2 className="text-sm font-bold mb-4">Daily Run History</h2>
        <div className="space-y-0">
          {mockRuns.map((run, i) => (
            <div
              key={i}
              className="flex items-start gap-4 py-3 border-b last:border-b-0"
              style={{ borderColor: "rgba(255,255,255,0.04)" }}
            >
              {/* Timeline dot */}
              <div className="flex flex-col items-center pt-0.5">
                <div
                  className="w-2 h-2 rounded-full"
                  style={{
                    background:
                      run.regime === "Bull"
                        ? "#34d399"
                        : run.regime === "Recovery"
                          ? "#60a5fa"
                          : "#fbbf24",
                  }}
                />
                {i < mockRuns.length - 1 && (
                  <div
                    className="w-px flex-1 mt-1"
                    style={{ background: "rgba(255,255,255,0.08)", minHeight: "20px" }}
                  />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-semibold tabular-nums">{run.date}</span>
                  <span
                    className="text-[10px] px-1.5 py-0.5 rounded-full font-medium"
                    style={{
                      background:
                        run.regime === "Bull"
                          ? "rgba(52,211,153,0.12)"
                          : run.regime === "Recovery"
                            ? "rgba(96,165,250,0.12)"
                            : "rgba(251,191,36,0.12)",
                      color:
                        run.regime === "Bull"
                          ? "#34d399"
                          : run.regime === "Recovery"
                            ? "#60a5fa"
                            : "#fbbf24",
                    }}
                  >
                    {run.regime}
                  </span>
                  <span className="text-emerald-400 font-medium">{run.top}</span>
                </div>
                <p className="text-[11px] mt-0.5" style={{ color: "var(--text-muted)" }}>
                  {run.change}
                </p>
              </div>
            </div>
          ))}
        </div>
        <p
          className="text-[10px] mt-3 text-center"
          style={{ color: "var(--text-muted)" }}
        >
          Automated daily runs will replace mock data once the cron pipeline is active
        </p>
      </div>

      {/* Research Papers / Insights */}
      <div>
        <h2 className="text-sm font-bold mb-4">Research Sources</h2>
        {insights.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {insights.map((ins: any, i: number) => (
              <div key={i} className="rounded-2xl p-6" style={{ background: "var(--card)" }}>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold">{ins.source}</span>
                  <span
                    className="text-[10px] px-2 py-0.5 rounded-full font-medium"
                    style={{
                      background:
                        ins.confidence === "high"
                          ? "rgba(52,211,153,0.12)"
                          : ins.confidence === "medium"
                            ? "rgba(251,191,36,0.12)"
                            : "rgba(156,163,175,0.12)",
                      color:
                        ins.confidence === "high"
                          ? "#34d399"
                          : ins.confidence === "medium"
                            ? "#fbbf24"
                            : "#9ca3af",
                    }}
                  >
                    {ins.confidence}
                  </span>
                </div>
                <p className="text-xs leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                  {ins.insight}
                </p>
              </div>
            ))}
          </div>
        ) : loading.algo ? (
          <Skeleton lines={4} height="h-20" />
        ) : (
          <EmptyState text="No research data available" />
        )}
      </div>

      {/* Backtest Performance */}
      <div>
        <h2 className="text-sm font-bold mb-4">Backtest Performance</h2>
        {loading.backtest ? (
          <Skeleton lines={3} height="h-28" />
        ) : backtest?.results ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {(backtest.results as any[]).map((r: any) => (
              <div
                key={r.tier}
                className="rounded-2xl p-6"
                style={{ background: "var(--card)" }}
              >
                <p
                  className="text-xs font-medium uppercase tracking-wide mb-4"
                  style={{ color: "var(--text-muted)" }}
                >
                  {r.tier}
                </p>
                <div
                  className={`text-3xl font-bold tracking-tight ${
                    r.metrics.totalReturnPct >= 0 ? "text-emerald-400" : "text-rose-400"
                  }`}
                >
                  {r.metrics.totalReturnPct >= 0 ? "+" : ""}
                  {r.metrics.totalReturnPct.toFixed(1)}%
                </div>
                <p className="text-[10px] mt-0.5 mb-4" style={{ color: "var(--text-muted)" }}>
                  Total return ({backtest.period?.start?.slice(0, 4)}–
                  {backtest.period?.end?.slice(0, 4)})
                </p>
                <div className="grid grid-cols-2 gap-y-2 gap-x-4 text-xs">
                  <MetricRow
                    label="Annual"
                    value={`${r.metrics.annualReturnPct.toFixed(1)}%`}
                    positive={r.metrics.annualReturnPct >= 0}
                  />
                  <MetricRow
                    label="Sharpe"
                    value={r.metrics.sharpeRatio.toFixed(2)}
                    positive={r.metrics.sharpeRatio >= 0}
                  />
                  <MetricRow
                    label="Sortino"
                    value={r.metrics.sortinoRatio.toFixed(2)}
                    positive={r.metrics.sortinoRatio >= 0}
                  />
                  <MetricRow
                    label="Max DD"
                    value={`${r.metrics.maxDrawdownPct.toFixed(1)}%`}
                    positive={false}
                  />
                  <MetricRow
                    label="Volatility"
                    value={`${r.metrics.annualVolPct.toFixed(1)}%`}
                  />
                  <MetricRow
                    label="Final"
                    value={`$${r.metrics.finalValueUsd.toLocaleString("en-US", { maximumFractionDigits: 0 })}`}
                    positive={true}
                  />
                </div>
              </div>
            ))}
          </div>
        ) : backtest?.error ? (
          <ErrorCard msg={backtest.error} />
        ) : (
          <EmptyState text="Run backtest to see results" />
        )}
      </div>

      {/* Footer */}
      <p className="text-[10px] text-center pb-4" style={{ color: "var(--text-muted)" }}>
        Data: Yahoo Finance + IBKR | Strategies derived from {algoData?.papers ?? 8} research
        papers | Not financial advice
      </p>
    </div>
  );
}

/* ── Helper components ── */

function MetricRow({
  label,
  value,
  positive,
}: {
  label: string;
  value: string;
  positive?: boolean;
}) {
  return (
    <div className="flex justify-between">
      <span style={{ color: "var(--text-muted)" }}>{label}</span>
      <span
        className="font-semibold tabular-nums"
        style={
          positive === true
            ? { color: "#34d399" }
            : positive === false
              ? { color: "#fb7185" }
              : undefined
        }
      >
        {value}
      </span>
    </div>
  );
}

function Skeleton({ lines, height }: { lines: number; height: string }) {
  return (
    <div className="space-y-4">
      {Array.from({ length: lines }).map((_, i) => (
        <div
          key={i}
          className={`${height} rounded-2xl animate-pulse`}
          style={{ background: "rgba(255,255,255,0.04)" }}
        />
      ))}
    </div>
  );
}

function EmptyState({ text }: { text: string }) {
  return (
    <div
      className="rounded-2xl p-12 text-center text-sm"
      style={{ background: "var(--card)", color: "var(--text-muted)" }}
    >
      {text}
    </div>
  );
}

function ErrorCard({ msg }: { msg: string }) {
  return (
    <div
      className="rounded-2xl p-6 text-sm text-rose-400"
      style={{ background: "var(--card)", borderLeft: "3px solid #fb7185" }}
    >
      {msg}
    </div>
  );
}
