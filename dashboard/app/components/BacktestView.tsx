"use client";

import { useCallback, useEffect, useState } from "react";
import { api, pct, num } from "@/lib/engine";
import { Spinner, EquityChart, signColor, PALETTE, RobustnessBlock, InvestorBlock } from "./ui";

function FlowTip({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative inline-block">
      <button onClick={() => setOpen(!open)} className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold"
        style={{ background: "var(--accent-glow)", color: "var(--accent-light)" }}>i</button>
      {open && (
        <div className="absolute left-0 top-7 z-30 px-3 py-2 rounded-lg text-[11px] leading-relaxed w-72 shadow-lg"
          style={{ background: "var(--bg-card)", border: "1px solid var(--border)", color: "var(--text-secondary)" }}>{text}
          <button onClick={() => setOpen(false)} className="block mt-1 text-[10px]" style={{ color: "var(--accent-light)" }}>Got it</button>
        </div>
      )}
    </div>
  );
}

interface Props {
  initialStrategy?: string;
  initialRisk?: number;
}

export default function BacktestView({ initialStrategy, initialRisk }: Props) {
  const [strategies, setStrategies] = useState<any[]>([]);
  const [stratKey, setStratKey] = useState(initialStrategy ?? "");
  const [risk, setRisk] = useState(initialRisk ?? 5);
  const [period, setPeriod] = useState(3);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    api("strategies").then((d) => {
      const list = Array.isArray(d) ? d : d?.strategies ?? [];
      setStrategies(list);
      if (list.length && !stratKey) setStratKey(list[0]?.key ?? list[0]?.family ?? "");
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (initialStrategy) { setStratKey(initialStrategy); }
    if (initialRisk) { setRisk(initialRisk); }
  }, [initialStrategy, initialRisk]);

  const run = useCallback(async () => {
    if (!stratKey) return;
    setLoading(true); setErr(""); setResult(null);
    try {
      const end = new Date().toISOString().slice(0, 10);
      const start = new Date(Date.now() - period * 365.25 * 86400000).toISOString().slice(0, 10);
      const data = await api("backtest/run", {
        method: "POST",
        body: { strategyKey: stratKey, riskLevel: risk, start, end, horizonDays: Math.round(period * 365) },
      });
      setResult(data);
    } catch (e: any) { setErr(e.message ?? "Backtest failed"); }
    setLoading(false);
  }, [stratKey, risk, period]);

  // Auto-run if passed initial strategy
  useEffect(() => {
    if (initialStrategy && stratKey) run();
  }, [initialStrategy]);

  const m = result?.metrics ?? result?.result?.metrics ?? {};
  const eq = result?.equityCurve ?? result?.equity ?? result?.result?.equityCurve;
  const bmEq = result?.benchmarkCurve ?? result?.result?.benchmarkCurve;
  const series: any[] = [];
  if (eq?.length) series.push({ name: stratKey || "Portfolio", color: PALETTE[0], points: eq.map((p: any) => ({ date: p.date ?? p.d, value: p.value ?? p.v ?? p.equity })) });
  if (bmEq?.length) series.push({ name: "Benchmark", color: "#64748b", points: bmEq });

  const PERIODS = [{ label: "1Y", y: 1 }, { label: "3Y", y: 3 }, { label: "5Y", y: 5 }, { label: "10Y", y: 10 }];

  return (
    <div className="space-y-4 fade-in">
      <div className="flex items-center gap-2">
        <span className="text-lg font-extrabold">Backtest</span>
        <FlowTip text="Test how a strategy would have performed historically. Pick a strategy, period and risk level, then run." />
      </div>

      {/* Controls */}
      <div className="card">
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
          <div className="sm:col-span-2">
            <label className="text-[9px] uppercase tracking-wider block mb-1" style={{ color: "var(--text-muted)" }}>Strategy</label>
            <select value={stratKey} onChange={(e) => setStratKey(e.target.value)}
              className="w-full rounded-lg text-xs px-3 py-2 mono"
              style={{ background: "rgba(0,0,0,0.3)", border: "1px solid var(--border)", color: "var(--text)" }}>
              {strategies.map((s, i) => (
                <option key={s.key ?? s.family ?? i} value={s.key ?? s.family}>{s.label ?? s.key ?? s.family}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-[9px] uppercase tracking-wider block mb-1" style={{ color: "var(--text-muted)" }}>Period</label>
            <div className="flex gap-1">
              {PERIODS.map((p) => (
                <button key={p.label} onClick={() => setPeriod(p.y)}
                  className="flex-1 text-[10px] font-semibold py-1.5 rounded-md transition-all"
                  style={period === p.y ? { background: "var(--accent)", color: "#fff" } : { background: "rgba(255,255,255,0.05)", color: "var(--text-muted)" }}>
                  {p.label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <button onClick={run} disabled={loading || !stratKey} className="btn-primary w-full py-2 text-xs">
              {loading ? <Spinner size={12} /> : "Run"}
            </button>
          </div>
        </div>
        <div className="flex items-center gap-2 mt-3">
          <span className="text-[9px] font-semibold" style={{ color: "var(--text-muted)" }}>Risk</span>
          <input type="range" min={1} max={10} value={risk} onChange={(e) => setRisk(+e.target.value)}
            className="flex-1 h-1 rounded-full appearance-none cursor-pointer"
            style={{ background: `linear-gradient(to right, var(--green), var(--accent), var(--red))` }} />
          <span className="text-sm font-bold mono w-6 text-center" style={{ color: "var(--accent-light)" }}>{risk}</span>
        </div>
      </div>

      {err && <div className="text-xs px-4 py-2 rounded-lg" style={{ background: "rgba(239,68,68,0.08)", color: "var(--red)" }}>{err}</div>}

      {m && Object.keys(m).length > 0 && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {[
              { l: "CAGR", v: pct(m.cagr), c: signColor(m.cagr) },
              { l: "Sharpe", v: num(m.sharpe), c: "var(--accent-light)" },
              { l: "Volatility", v: pct(m.vol ?? m.volatility), c: "var(--yellow)" },
              { l: "Max DD", v: pct(m.maxDrawdown ?? m.maxDD), c: "var(--red)" },
              { l: "Win Rate", v: pct(m.winRate), c: "var(--green)" },
            ].map((s) => (
              <div key={s.l} className="card text-center !py-3">
                <p className="text-[9px] uppercase tracking-wider mb-0.5" style={{ color: "var(--text-muted)" }}>{s.l}</p>
                <p className="text-lg font-extrabold mono" style={{ color: s.c }}>{s.v}</p>
              </div>
            ))}
          </div>

          {series.length > 0 && (
            <div className="card">
              <EquityChart series={series} height={280} />
            </div>
          )}

          {result?.robustness && <RobustnessBlock r={result.robustness} method={result.method} />}
          {result?.investorView && <InvestorBlock v={result.investorView} preTaxCagr={m.cagr} />}
        </>
      )}

      {!result && !loading && !err && (
        <div className="text-center py-16">
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" strokeWidth="1.2" strokeLinecap="round" opacity="0.3">
            <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
          </svg>
          <p className="text-xs mt-3" style={{ color: "var(--text-muted)" }}>Select a strategy and period, then hit Run</p>
        </div>
      )}
    </div>
  );
}
