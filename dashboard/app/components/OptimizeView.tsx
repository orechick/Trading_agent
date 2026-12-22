"use client";

import { useCallback, useEffect, useState } from "react";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { api, pct, num } from "@/lib/engine";
import { Spinner, signColor, PALETTE, WeightsBars } from "./ui";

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

interface Candidate { id: number; rank: number; strategy: string; strategyKey: string; weights: Record<string, number>; metrics: any; explain?: any }

export default function OptimizeView({ onSelectPortfolio }: { onSelectPortfolio?: (id: number) => void }) {
  const [risk, setRisk] = useState(5);
  const [loading, setLoading] = useState(false);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [strategies, setStrategies] = useState<any[]>([]);
  const [selectedStrat, setSelectedStrat] = useState("");
  const [err, setErr] = useState("");
  const [expanded, setExpanded] = useState<number | null>(null);

  useEffect(() => {
    api("strategies").then((d) => {
      const list = Array.isArray(d) ? d : d?.strategies ?? [];
      setStrategies(list);
    }).catch(() => {});
    // Load latest scenarios as candidates
    loadLatest();
  }, []);

  const loadLatest = async () => {
    try {
      const d = await api("target/history");
      const targets = d?.targets ?? [];
      if (targets.length) {
        const top3 = targets.slice(0, 3).map((t: any, i: number) => ({
          id: t.id, rank: i + 1, strategy: t.strategy_name ?? t.strategy_key ?? "—",
          strategyKey: t.strategy_key, weights: {}, metrics: { cagr: t.test_cagr },
          explain: { committeeScore: t.committee_score },
        }));
        setCandidates(top3);
      }
    } catch {}
  };

  const optimize = useCallback(async () => {
    setLoading(true); setErr(""); setCandidates([]);
    try {
      const body: any = { riskLevel: risk, fresh: true };
      if (selectedStrat) body.strategyKey = selectedStrat;
      const d = await api("optimize", { method: "POST", body });
      const t = d?.target;
      if (t) {
        // Build top-3 from the target + history
        const main: Candidate = {
          id: t.id, rank: 1, strategy: t.explain?.strategy?.name ?? t.strategyKey ?? "Best",
          strategyKey: t.strategyKey ?? "", weights: t.weights ?? {}, metrics: t.metrics ?? {},
          explain: t.explain,
        };
        // Fetch recent targets for 2nd/3rd place
        const hist = await api("target/history");
        const others = (hist?.targets ?? []).filter((h: any) => h.id !== t.id).slice(0, 2).map((h: any, i: number) => ({
          id: h.id, rank: i + 2, strategy: h.strategy_name ?? h.strategy_key ?? "—",
          strategyKey: h.strategy_key, weights: {}, metrics: { cagr: h.test_cagr },
          explain: { committeeScore: h.committee_score },
        }));
        setCandidates([main, ...others]);
      }
    } catch (e: any) { setErr(e.message ?? "Optimization failed"); }
    setLoading(false);
  }, [risk, selectedStrat]);

  const MEDALS = ["🥇", "🥈", "🥉"];

  return (
    <div className="space-y-4 fade-in">
      <div className="flex items-center gap-2">
        <span className="text-lg font-extrabold">Optimize</span>
        <FlowTip text="The optimizer tests all strategies against your risk profile and ranks the top 3 portfolios. Pick one to view in detail, backtest, or track." />
      </div>

      {/* Controls */}
      <div className="card">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
          <div>
            <label className="text-[9px] uppercase tracking-wider block mb-1" style={{ color: "var(--text-muted)" }}>Strategy (optional)</label>
            <div className="relative">
              <select value={selectedStrat} onChange={(e) => setSelectedStrat(e.target.value)}
                className="w-full rounded-lg text-xs px-3 py-2 appearance-none"
                style={{ background: "rgba(0,0,0,0.3)", border: "1px solid var(--border)", color: "var(--text)" }}>
                <option value="">All strategies (auto-select best)</option>
                {strategies.map((s, i) => {
                  const cagr = s.lastCagr ?? s.best_cagr;
                  const label = `${s.name ?? s.key ?? s.family}${cagr != null ? ` (${(cagr * 100).toFixed(1)}%)` : ""}`;
                  return <option key={s.key ?? i} value={s.key ?? s.family}>{label}</option>;
                })}
              </select>
              {selectedStrat && strategies.find(s => (s.key ?? s.family) === selectedStrat)?.lastCagr != null && (
                <span className="absolute right-8 top-1/2 -translate-y-1/2 text-[9px] font-bold mono"
                  style={{ color: signColor(strategies.find(s => (s.key ?? s.family) === selectedStrat)!.lastCagr) }}>
                  {((strategies.find(s => (s.key ?? s.family) === selectedStrat)!.lastCagr as number) * 100).toFixed(1)}%
                </span>
              )}
            </div>
          </div>
          <div>
            <label className="text-[9px] uppercase tracking-wider block mb-1" style={{ color: "var(--text-muted)" }}>Risk Level</label>
            <div className="flex items-center gap-2">
              <input type="range" min={1} max={10} value={risk} onChange={(e) => setRisk(+e.target.value)}
                className="flex-1 h-1 rounded-full appearance-none cursor-pointer"
                style={{ background: `linear-gradient(to right, var(--green), var(--accent), var(--red))` }} />
              <span className="text-sm font-bold mono w-6 text-center" style={{ color: "var(--accent-light)" }}>{risk}</span>
            </div>
          </div>
          <div>
            <button onClick={optimize} disabled={loading} className="btn-primary w-full py-2.5 text-xs font-bold">
              {loading ? <><Spinner size={12} /> Running...</> : "Run Optimizer"}
            </button>
          </div>
        </div>
      </div>

      {err && <div className="text-xs px-4 py-2 rounded-lg" style={{ background: "rgba(239,68,68,0.08)", color: "var(--red)" }}>{err}</div>}

      {loading && (
        <div className="text-center py-10">
          <Spinner size={24} />
          <p className="text-[11px] mt-3" style={{ color: "var(--text-muted)" }}>Testing strategies and building portfolios...</p>
        </div>
      )}

      {/* Results — Top 3 candidates */}
      {!loading && candidates.length > 0 && (
        <div className="space-y-3">
          <p className="text-sm font-bold">Top Portfolios</p>
          {candidates.map((c) => {
            const isExpanded = expanded === c.id;
            const m = c.metrics ?? {};
            const wEntries = Object.entries(c.weights ?? {}).filter(([, v]) => (v as number) > 0.005).sort((a, b) => (b[1] as number) - (a[1] as number));
            const pie = wEntries.map(([name, value]) => ({ name, value: Math.round((value as number) * 1000) / 10 }));
            return (
              <div key={c.id} className="card cursor-pointer transition-all"
                style={{ border: isExpanded ? "1px solid var(--accent)" : undefined }}
                onClick={() => setExpanded(isExpanded ? null : c.id)}>
                <div className="flex items-center gap-3">
                  <span className="text-xl">{MEDALS[c.rank - 1] ?? `#${c.rank}`}</span>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-bold">{c.strategy}</p>
                    <div className="flex gap-3 mt-0.5">
                      {m.cagr != null && <span className="text-[10px] mono" style={{ color: signColor(m.cagr) }}>CAGR {pct(m.cagr)}</span>}
                      {m.sharpe != null && <span className="text-[10px] mono" style={{ color: "var(--accent-light)" }}>Sharpe {num(m.sharpe)}</span>}
                      {m.maxDrawdown != null && <span className="text-[10px] mono" style={{ color: "var(--red)" }}>DD {pct(m.maxDrawdown)}</span>}
                      {c.explain?.committeeScore != null && <span className="text-[10px] mono" style={{ color: "var(--cyan)" }}>Score {c.explain.committeeScore}</span>}
                    </div>
                  </div>
                  <button onClick={(e) => { e.stopPropagation(); onSelectPortfolio?.(c.id); }}
                    className="btn-primary text-[10px] px-3 py-1.5 shrink-0">Select</button>
                </div>

                {/* Expanded detail */}
                {isExpanded && pie.length > 0 && (
                  <div className="mt-4 grid md:grid-cols-2 gap-3 border-t pt-4" style={{ borderColor: "var(--border)" }}>
                    <div className="flex justify-center">
                      <ResponsiveContainer width="100%" height={180}>
                        <PieChart>
                          <Pie data={pie} cx="50%" cy="50%" innerRadius={50} outerRadius={78} dataKey="value" paddingAngle={1} stroke="none">
                            {pie.map((_, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} />)}
                          </Pie>
                          <Tooltip contentStyle={{ background: "#14161f", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 8, fontSize: 11, color: "#e5e7eb" }}
                            formatter={(v: number) => `${v.toFixed(1)}%`} />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>
                    <div className="overflow-y-auto" style={{ maxHeight: 180 }}>
                      <WeightsBars weights={c.weights} />
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {!loading && candidates.length === 0 && !err && (
        <div className="text-center py-16">
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" strokeWidth="1.2" strokeLinecap="round" opacity="0.3">
            <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
          </svg>
          <p className="text-xs mt-3" style={{ color: "var(--text-muted)" }}>Set your risk level and run the optimizer</p>
        </div>
      )}
    </div>
  );
}
