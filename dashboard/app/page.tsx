"use client";

import React, { useState, useEffect, useCallback } from "react";
import { api } from "@/lib/engine";
import dynamic from "next/dynamic";

const Loading = () => (
  <div className="flex items-center justify-center py-20">
    <div className="spinner w-6 h-6" style={{ borderColor: "var(--accent)", borderTopColor: "transparent" }} />
  </div>
);

const PortfolioView = dynamic(() => import("./components/PortfolioView"), { ssr: false, loading: Loading });
const StrategiesView = dynamic(() => import("./components/StrategiesView"), { ssr: false, loading: Loading });
const BacktestView = dynamic(() => import("./components/BacktestView"), { ssr: false, loading: Loading });
const TrackView = dynamic(() => import("./components/TrackView"), { ssr: false, loading: Loading });

type Tab = "portfolio" | "strategies" | "backtest" | "track";

const TABS: { id: Tab; label: string; icon: React.ReactNode }[] = [
  {
    id: "portfolio", label: "Portfolio",
    icon: <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M21 12a9 9 0 1 1-9-9"/><path d="M21 3v9h-9"/></svg>,
  },
  {
    id: "strategies", label: "Strategies",
    icon: <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><rect x="3" y="14" width="4" height="7" rx="1"/><rect x="10" y="9" width="4" height="12" rx="1"/><rect x="17" y="4" width="4" height="17" rx="1"/></svg>,
  },
  {
    id: "backtest", label: "Backtest",
    icon: <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>,
  },
  {
    id: "track", label: "Track",
    icon: <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>,
  },
];

interface TickerQuote { ticker: string; price: number; change: number; changePct: number; source?: string }

const TICKER_NAMES: Record<string, string> = { SPY: "S&P 500", QQQ: "Nasdaq", "^VIX": "VIX", "GC=F": "Gold", "USDILS=X": "USD/ILS" };

export default function Dashboard() {
  const [tab, setTab] = useState<Tab>("portfolio");
  const [tickers, setTickers] = useState<TickerQuote[]>([]);
  const [systemOk, setSystemOk] = useState<boolean | null>(null);

  const fetchTickers = useCallback(async () => {
    try {
      const data = await api(`market-data?tickers=${encodeURIComponent("SPY,QQQ,^VIX,GC=F,USDILS=X")}`);
      const quotes: TickerQuote[] = data?.quotes ? Object.values(data.quotes) : [];
      setTickers(quotes.filter((q) => q && q.source !== "unavailable" && typeof q.price === "number" && q.price > 0));
    } catch { setTickers([]); }
  }, []);

  useEffect(() => {
    api("health").then((h) => setSystemOk(h?.status === "ok")).catch(() => setSystemOk(false));
  }, []);

  useEffect(() => {
    fetchTickers();
    const iv = setInterval(fetchTickers, 60_000);
    return () => clearInterval(iv);
  }, [fetchTickers]);

  return (
    <div className="min-h-screen flex flex-col" style={{ background: "var(--bg)" }}>
      {/* Header */}
      <header className="sticky top-0 z-50 border-b" style={{ background: "var(--bg-nav)", borderColor: "var(--border)", backdropFilter: "blur(12px)" }}>
        <div className="max-w-6xl mx-auto px-4 flex items-center justify-between h-12">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg flex items-center justify-center" style={{ background: "linear-gradient(135deg, var(--accent), #6366f1)" }}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="white" strokeWidth="2"><path d="M2 12l4-5 3 3 5-7" /></svg>
            </div>
            <span className="text-sm font-bold tracking-tight hidden sm:inline">AutoTrader</span>
          </div>

          {/* Desktop tabs */}
          <nav className="hidden md:flex items-center gap-1">
            {TABS.map((t) => (
              <button key={t.id} onClick={() => setTab(t.id)}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all"
                style={tab === t.id ? { background: "var(--accent)", color: "#fff" } : { color: "var(--text-muted)" }}>
                {t.label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <div className="w-2 h-2 rounded-full" style={{ background: systemOk ? "var(--green)" : systemOk === false ? "var(--red)" : "var(--text-muted)" }} />
            <span className="text-[10px] font-medium" style={{ color: "var(--text-muted)" }}>{systemOk ? "Live" : "Offline"}</span>
          </div>
        </div>

        {/* Ticker strip */}
        {tickers.length > 0 && (
          <div className="border-t" style={{ borderColor: "var(--border)" }}>
            <div className="max-w-6xl mx-auto px-4 flex items-center gap-6 h-7 overflow-x-auto scrollbar-none">
              {tickers.map((q) => (
                <div key={q.ticker} className="flex items-center gap-2 shrink-0">
                  <span className="text-[10px] font-medium" style={{ color: "var(--text-muted)" }}>{TICKER_NAMES[q.ticker] ?? q.ticker}</span>
                  <span className="text-[11px] font-bold mono">{q.price?.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                  <span className="text-[10px] font-semibold mono" style={{ color: q.changePct >= 0 ? "var(--green)" : "var(--red)" }}>
                    {q.changePct >= 0 ? "+" : ""}{q.changePct?.toFixed(2)}%
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </header>

      {/* Content */}
      <main className="flex-1 max-w-6xl mx-auto w-full px-4 py-5 pb-24 md:pb-5">
        {tab === "portfolio" && <PortfolioView />}
        {tab === "strategies" && <StrategiesView />}
        {tab === "backtest" && <BacktestView />}
        {tab === "track" && <TrackView />}
      </main>

      {/* Mobile bottom nav */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-50 border-t safe-bottom" style={{ background: "var(--bg-nav)", borderColor: "var(--border)", backdropFilter: "blur(16px)" }}>
        <div className="flex items-center justify-around h-16 max-w-md mx-auto px-2">
          {TABS.map((t) => (
            <button key={t.id} onClick={() => setTab(t.id)}
              className="flex flex-col items-center gap-0.5 py-1.5 px-3 rounded-xl transition-all"
              style={{ color: tab === t.id ? "var(--accent-light)" : "var(--text-muted)" }}>
              {t.icon}
              <span className="text-[9px] font-semibold">{t.label}</span>
            </button>
          ))}
        </div>
      </nav>
    </div>
  );
}
