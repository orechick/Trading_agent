"use client";

import React, { useState, useEffect, useCallback } from "react";
import { api } from "@/lib/engine";
import dynamic from "next/dynamic";

const L = () => <div className="flex items-center justify-center py-20"><div className="spinner w-5 h-5" style={{ borderColor: "var(--accent)", borderTopColor: "transparent" }} /></div>;

const PortfolioView = dynamic(() => import("./components/PortfolioView"), { ssr: false, loading: L });
const BacktestView  = dynamic(() => import("./components/BacktestView"),  { ssr: false, loading: L });
const TrackView     = dynamic(() => import("./components/TrackView"),     { ssr: false, loading: L });

type Tab = "portfolio" | "backtest" | "track";

const TABS: { id: Tab; label: string; d: string }[] = [
  { id: "portfolio", label: "Portfolio", d: "M21 12a9 9 0 1 1-9-9M21 3v9h-9" },
  { id: "backtest",  label: "Backtest",  d: "M22 12 18 12 15 21 9 3 6 12 2 12" },
  { id: "track",     label: "Track",     d: "M3 3v18h18M7 16l4-4 4 4 5-6" },
];

interface Tick { ticker: string; price: number; changePct: number }
const TN: Record<string, string> = { SPY: "S&P", QQQ: "NDQ", "^VIX": "VIX", "GC=F": "Gold", "USDILS=X": "₪/$" };

export default function Dashboard() {
  const [tab, setTab] = useState<Tab>("portfolio");
  const [ticks, setTicks] = useState<Tick[]>([]);
  const [ok, setOk] = useState<boolean | null>(null);

  const fetchT = useCallback(async () => {
    try {
      const d = await api(`market-data?tickers=${encodeURIComponent("SPY,QQQ,^VIX,GC=F,USDILS=X")}`);
      const q: Tick[] = d?.quotes ? Object.values(d.quotes) : [];
      setTicks(q.filter((t) => t && t.price > 0));
    } catch { setTicks([]); }
  }, []);

  useEffect(() => { api("health").then((h) => setOk(h?.status === "ok")).catch(() => setOk(false)); }, []);
  useEffect(() => { fetchT(); const iv = setInterval(fetchT, 60_000); return () => clearInterval(iv); }, [fetchT]);

  return (
    <div className="min-h-screen flex flex-col" style={{ background: "var(--bg)" }}>
      {/* Minimal header */}
      <header className="sticky top-0 z-50 border-b" style={{ background: "var(--bg-nav)", borderColor: "var(--border)", backdropFilter: "blur(12px)" }}>
        <div className="max-w-5xl mx-auto px-4 flex items-center h-11">
          {/* Logo */}
          <div className="flex items-center gap-2 mr-auto">
            <div className="w-6 h-6 rounded-md flex items-center justify-center" style={{ background: "linear-gradient(135deg, var(--accent), #6366f1)" }}>
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="white" strokeWidth="2.2"><path d="M2 12l4-5 3 3 5-7" /></svg>
            </div>
            <span className="text-xs font-bold tracking-tight hidden sm:inline" style={{ color: "var(--text-secondary)" }}>AutoTrader</span>
          </div>

          {/* Desktop tabs */}
          <nav className="hidden md:flex items-center gap-0.5">
            {TABS.map((t) => (
              <button key={t.id} onClick={() => setTab(t.id)}
                className="px-3 py-1 rounded-md text-[11px] font-semibold transition-all"
                style={tab === t.id ? { background: "var(--accent)", color: "#fff" } : { color: "var(--text-muted)" }}>
                {t.label}
              </button>
            ))}
          </nav>

          {/* Status + tickers */}
          <div className="flex items-center gap-3 ml-auto">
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
        {tab === "portfolio" && <PortfolioView />}
        {tab === "backtest" && <BacktestView />}
        {tab === "track" && <TrackView />}
      </main>

      {/* Mobile bottom nav */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-50 border-t" style={{ background: "var(--bg-nav)", borderColor: "var(--border)", backdropFilter: "blur(16px)" }}>
        <div className="flex items-center justify-around h-14 max-w-sm mx-auto">
          {TABS.map((t) => (
            <button key={t.id} onClick={() => setTab(t.id)}
              className="flex flex-col items-center gap-0.5 py-1 px-4 rounded-xl transition-all"
              style={{ color: tab === t.id ? "var(--accent-light)" : "var(--text-muted)" }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                {t.id === "backtest" ? <polyline points={t.d} /> : <path d={t.d} />}
              </svg>
              <span className="text-[9px] font-semibold">{t.label}</span>
            </button>
          ))}
        </div>
      </nav>
    </div>
  );
}
