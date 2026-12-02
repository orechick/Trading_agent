"use client";

import { useState } from "react";
import type { RiskTier } from "@/lib/types";
import dynamic from "next/dynamic";

const USPortfolio = dynamic(() => import("./components/USPortfolio"), { ssr: false });
const ILPortfolio = dynamic(() => import("./components/ILPortfolio"), { ssr: false });
const StrategyLab = dynamic(() => import("./components/StrategyLab"), { ssr: false });

type View = "us" | "il" | "lab";

const VIEWS: { id: View; label: string; desc: string }[] = [
  { id: "us", label: "US Portfolio", desc: "S&P, Nasdaq, bonds, commodities" },
  { id: "il", label: "IL Portfolio", desc: "TASE stocks, ETFs, bonds" },
  { id: "lab", label: "Strategy Lab", desc: "Algo comparison & research" },
];

export default function Dashboard() {
  const [view, setView] = useState<View>("us");
  const [tier, setTier] = useState<RiskTier>("moderate");

  return (
    <div className="min-h-screen" style={{ background: "var(--bg)" }}>
      {/* Top Navigation */}
      <nav className="sticky top-0 z-50 border-b" style={{ background: "var(--bg-nav)", borderColor: "var(--border)", backdropFilter: "blur(12px)" }}>
        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="flex items-center justify-between h-14">
            {/* Logo + View Tabs */}
            <div className="flex items-center gap-6">
              <span className="text-base font-extrabold tracking-tight">AutoTrader</span>
              <div className="hidden sm:flex items-center gap-1">
                {VIEWS.map((v) => (
                  <button key={v.id} onClick={() => setView(v.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                      view === v.id ? "text-white" : "hover:bg-white/5"
                    }`}
                    style={view === v.id ? { background: "var(--accent)" } : { color: "var(--text-muted)" }}
                    title={v.desc}>
                    {v.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Right: Risk Tier + Status */}
            <div className="flex items-center gap-3">
              {view !== "lab" && (
                <div className="flex items-center gap-1 p-0.5 rounded-lg" style={{ background: "rgba(255,255,255,0.04)" }}>
                  {(["conservative", "moderate", "aggressive"] as RiskTier[]).map((t) => (
                    <button key={t} onClick={() => setTier(t)}
                      className={`px-2.5 py-1 rounded-md text-[10px] font-bold uppercase tracking-wider transition-all ${
                        tier === t ? "text-white shadow" : ""
                      }`}
                      style={tier === t ? { background: "var(--accent)" } : { color: "var(--text-muted)" }}>
                      {t.slice(0, 3)}
                    </button>
                  ))}
                </div>
              )}
              <div className="flex items-center gap-1.5">
                <div className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                <span className="text-[10px] font-medium" style={{ color: "var(--text-muted)" }}>IBKR</span>
              </div>
            </div>
          </div>

          {/* Mobile view selector */}
          <div className="sm:hidden flex items-center gap-1 pb-2">
            {VIEWS.map((v) => (
              <button key={v.id} onClick={() => setView(v.id)}
                className={`flex-1 px-2 py-1.5 rounded-lg text-xs font-semibold text-center transition-all ${
                  view === v.id ? "text-white" : ""
                }`}
                style={view === v.id ? { background: "var(--accent)" } : { color: "var(--text-muted)" }}>
                {v.label}
              </button>
            ))}
          </div>
        </div>
      </nav>

      {/* Main Content */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
        {view === "us" && <USPortfolio tier={tier} onTierChange={(t) => setTier(t as RiskTier)} />}
        {view === "il" && <ILPortfolio tier={tier} onTierChange={(t) => setTier(t as RiskTier)} />}
        {view === "lab" && <StrategyLab />}
      </main>
    </div>
  );
}
