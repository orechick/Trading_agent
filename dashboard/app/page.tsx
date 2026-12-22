"use client";

import React, { useState, useEffect, useCallback } from "react";
import { api } from "@/lib/engine";
import dynamic from "next/dynamic";

const L = () => <div className="flex items-center justify-center py-20"><div className="spinner w-5 h-5" style={{ borderColor: "var(--accent)", borderTopColor: "transparent" }} /></div>;

const MarketView    = dynamic(() => import("./components/MarketView"),    { ssr: false, loading: L });
const OptimizeView  = dynamic(() => import("./components/OptimizeView"),  { ssr: false, loading: L });
const PortfolioView = dynamic(() => import("./components/PortfolioView"), { ssr: false, loading: L });
const BacktestView  = dynamic(() => import("./components/BacktestView"),  { ssr: false, loading: L });
const TrackView     = dynamic(() => import("./components/TrackView"),     { ssr: false, loading: L });

type Tab = "market" | "optimize" | "portfolio" | "backtest" | "track";

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: "market",    label: "Market",    icon: "M3 3v18h18M9 17V9m4 8V5m4 12v-4" },
  { id: "optimize",  label: "Optimize",  icon: "M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" },
  { id: "portfolio", label: "Portfolio",  icon: "M21 12a9 9 0 1 1-9-9M21 3v9h-9" },
  { id: "backtest",  label: "Backtest",  icon: "M22 12 18 12 15 21 9 3 6 12 2 12" },
  { id: "track",     label: "Track",     icon: "M3 3v18h18M7 16l4-4 4 4 5-6" },
];

interface Tick { ticker: string; price: number; changePct: number }
const TN: Record<string, string> = { SPY: "S&P", QQQ: "NDQ", "^VIX": "VIX", "GC=F": "Gold", "USDILS=X": "₪/$" };

export default function Dashboard() {
  const [tab, setTab] = useState<Tab>("market");
  const [ticks, setTicks] = useState<Tick[]>([]);
  const [ok, setOk] = useState<boolean | null>(null);

  // Cross-tab state
  const [selectedTargetId, setSelectedTargetId] = useState<number | null>(null);
  const [btStrategy, setBtStrategy] = useState<string>("");
  const [btRisk, setBtRisk] = useState<number>(5);

  const fetchT = useCallback(async () => {
    try {
      const d = await api(`market-data?tickers=${encodeURIComponent("SPY,QQQ,^VIX,GC=F,USDILS=X")}`);
      const q: Tick[] = d?.quotes ? Object.values(d.quotes) : [];
      setTicks(q.filter((t) => t && t.price > 0));
    } catch { setTicks([]); }
  }, []);

  useEffect(() => { api("health").then((h) => setOk(h?.status === "ok")).catch(() => setOk(false)); }, []);
  useEffect(() => { fetchT(); const iv = setInterval(fetchT, 60_000); return () => clearInterval(iv); }, [fetchT]);

  const handleSelectPortfolio = (id: number) => {
    setSelectedTargetId(id);
    setTab("portfolio");
  };

  const handleBacktest = (stratKey: string, risk: number) => {
    setBtStrategy(stratKey);
    setBtRisk(risk);
    setTab("backtest");
  };

  const handleTrack = () => {
    setTab("track");
  };

  return (
    <div className="min-h-screen flex flex-col" style={{ background: "var(--bg)" }}>
      {/* Minimal header */}
      <header className="sticky top-0 z-50 border-b" style={{ background: "var(--bg-nav)", borderColor: "var(--border)", backdropFilter: "blur(12px)" }}>
        <div className="max-w-5xl mx-auto px-4 flex items-center h-11">
          <div className="flex items-center gap-2 mr-4 shrink-0">
            <div className="w-6 h-6 rounded-md flex items-center justify-center" style={{ background: "linear-gradient(135deg, var(--accent), #6366f1)" }}>
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="white" strokeWidth="2.2"><path d="M2 12l4-5 3 3 5-7" /></svg>
            </div>
            <span className="text-xs font-bold tracking-tight hidden sm:inline" style={{ color: "var(--text-secondary)" }}>AutoTrader</span>
          </div>

          {/* Desktop tabs */}
          <nav className="hidden md:flex items-center gap-0.5 flex-1 justify-center">
            {TABS.map((t) => (
              <button key={t.id} onClick={() => setTab(t.id)}
                className="px-3 py-1 rounded-md text-[11px] font-semibold transition-all"
                style={tab === t.id ? { background: "var(--accent)", color: "#fff" } : { color: "var(--text-muted)" }}>
                {t.label}
              </button>
            ))}
          </nav>

          {/* Status + tickers */}
          <div className="flex items-center gap-3 ml-auto shrink-0">
            {ticks.slice(0, 3).map((q) => (
              <div key={q.ticker} className="hidden lg:flex items-center gap-1">
                <span className="text-[9px]" style={{ color: "var(--text-muted)" }}>{TN[q.ticker] ?? q.ticker}</span>
                <span className="text-[10px] font-bold mono" style={{ color: q.changePct >= 0 ? "var(--green)" : "var(--red)" }}>
                  {q.changePct >= 0 ? "+" : ""}{q.changePct?.toFixed(1)}%
                </span>
              </div>
            ))}
            <div className="w-1.5 h-1.5 rounded-full" style={{ background: ok ? "var(--green)" : ok === false ? "var(--red)" : "var(--text-muted)" }} />
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-5xl mx-auto w-full px-4 py-4 pb-20 md:pb-4">
        {tab === "market"    && <MarketView onBacktestSymbol={(sym: string) => { setBtStrategy(""); setBtRisk(5); setTab("backtest"); }} />}
        {tab === "optimize"  && <OptimizeView onSelectPortfolio={handleSelectPortfolio} />}
        {tab === "portfolio" && <PortfolioView selectedTargetId={selectedTargetId} onBacktest={handleBacktest} onTrack={handleTrack} />}
        {tab === "backtest"  && <BacktestView initialStrategy={btStrategy} initialRisk={btRisk} />}
        {tab === "track"     && <TrackView />}
      </main>

      {/* Mobile bottom nav */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-50 border-t" style={{ background: "var(--bg-nav)", borderColor: "var(--border)", backdropFilter: "blur(16px)" }}>
        <div className="flex items-center justify-around h-14 max-w-md mx-auto">
          {TABS.map((t) => (
            <button key={t.id} onClick={() => setTab(t.id)}
              className="flex flex-col items-center gap-0.5 py-1 px-2 rounded-xl transition-all"
              style={{ color: tab === t.id ? "var(--accent-light)" : "var(--text-muted)" }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                {t.id === "backtest" || t.id === "market"
                  ? <polyline points={t.icon} />
                  : <path d={t.icon} />}
              </svg>
              <span className="text-[8px] font-semibold">{t.label}</span>
            </button>
          ))}
        </div>
      </nav>
    </div>
  );
}
