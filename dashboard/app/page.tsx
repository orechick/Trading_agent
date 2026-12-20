"use client";

import { useState, useEffect, useCallback } from "react";
import { api } from "@/lib/engine";
import dynamic from "next/dynamic";

const LoadingFallback = () => (
  <div className="flex items-center justify-center py-20">
    <div className="spinner w-6 h-6" style={{ borderColor: "var(--accent)", borderTopColor: "transparent" }} />
  </div>
);

const DashboardView = dynamic(() => import("./components/DashboardView"), { ssr: false, loading: LoadingFallback });
const PortfolioView = dynamic(() => import("./components/PortfolioView"), { ssr: false, loading: LoadingFallback });
const ResearchHub = dynamic(() => import("./components/ResearchHub"), { ssr: false, loading: LoadingFallback });
const OrderDesk = dynamic(() => import("./components/OrderDesk"), { ssr: false, loading: LoadingFallback });
const StrategyLab = dynamic(() => import("./components/StrategyLab"), { ssr: false, loading: LoadingFallback });
const LearningView = dynamic(() => import("./components/LearningView"), { ssr: false, loading: LoadingFallback });
const SettingsView = dynamic(() => import("./components/Settings"), { ssr: false, loading: LoadingFallback });

type View = "dashboard" | "portfolio" | "research" | "orders" | "strategy" | "learning" | "settings";

const VIEWS: { id: View; label: string; icon: string }[] = [
  { id: "dashboard", label: "Dashboard", icon: "grid" },
  { id: "portfolio", label: "Portfolio", icon: "pie" },
  { id: "research", label: "Research", icon: "search" },
  { id: "orders", label: "Orders", icon: "list" },
  { id: "strategy", label: "Strategy", icon: "bar" },
  { id: "learning", label: "Learning", icon: "loop" },
  { id: "settings", label: "Settings", icon: "gear" },
];

interface TickerQuote {
  ticker: string;
  price: number;
  change: number;
  changePct: number;
  source?: string;
}

function NavIcon({ icon, size = 14 }: { icon: string; size?: number }) {
  const s = { width: size, height: size };
  switch (icon) {
    case "grid":
      return (
        <svg style={s} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
          <rect x="1" y="1" width="6" height="6" rx="1" /><rect x="9" y="1" width="6" height="6" rx="1" />
          <rect x="1" y="9" width="6" height="6" rx="1" /><rect x="9" y="9" width="6" height="6" rx="1" />
        </svg>
      );
    case "pie":
      return (
        <svg style={s} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
          <circle cx="8" cy="8" r="6.5" /><path d="M8 1.5V8l4.6 4.6" />
        </svg>
      );
    case "search":
      return (
        <svg style={s} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
          <circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5L14 14" />
        </svg>
      );
    case "list":
      return (
        <svg style={s} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
          <path d="M4 3h10M4 8h10M4 13h7" /><circle cx="1.5" cy="3" r="0.75" fill="currentColor" />
          <circle cx="1.5" cy="8" r="0.75" fill="currentColor" /><circle cx="1.5" cy="13" r="0.75" fill="currentColor" />
        </svg>
      );
    case "bar":
      return (
        <svg style={s} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
          <rect x="1" y="8" width="3" height="7" rx="0.5" /><rect x="6.5" y="4" width="3" height="11" rx="0.5" />
          <rect x="12" y="1" width="3" height="14" rx="0.5" />
        </svg>
      );
    case "loop":
      return (
        <svg style={s} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
          <path d="M2.5 8a5.5 5.5 0 0 1 9.6-3.6M13.5 8a5.5 5.5 0 0 1-9.6 3.6" /><path d="M12.5 1.5v3h-3M3.5 14.5v-3h3" />
        </svg>
      );
    case "gear":
      return (
        <svg style={s} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
          <circle cx="8" cy="8" r="2.5" /><path d="M8 1v2M8 13v2M1 8h2M13 8h2M2.9 2.9l1.4 1.4M11.7 11.7l1.4 1.4M13.1 2.9l-1.4 1.4M4.3 11.7l-1.4 1.4" />
        </svg>
      );
    default:
      return null;
  }
}

const TICKER_DISPLAY: Record<string, string> = {
  SPY: "S&P 500",
  QQQ: "Nasdaq",
  "^VIX": "VIX",
  "GC=F": "Gold",
  "USDILS=X": "USD/ILS",
};

export default function Dashboard() {
  const [view, setView] = useState<View>("dashboard");
  const [ibkrLive, setIbkrLive] = useState<boolean | null>(null);
  const [tickersLoaded, setTickersLoaded] = useState(false);
  const [tickerData, setTickerData] = useState<TickerQuote[]>([]);

  const fetchTickers = useCallback(async () => {
    try {
      const data = await api(`market-data?tickers=${encodeURIComponent("SPY,QQQ,^VIX,GC=F,USDILS=X")}`);
      const quotes: TickerQuote[] = data?.quotes && typeof data.quotes === "object" ? Object.values(data.quotes) : [];
      // only show quotes a real provider answered; never a placeholder number
      setTickerData(quotes.filter((q) => q && q.source !== "unavailable" && typeof q.price === "number" && q.price > 0));
    } catch { setTickerData([]); }
    setTickersLoaded(true);
  }, []);

  useEffect(() => {
    api("health").then((h) => setIbkrLive(!!h?.services?.ibkrLive)).catch(() => setIbkrLive(null));
  }, []);

  useEffect(() => {
    fetchTickers();
    const interval = setInterval(fetchTickers, 60_000);
    return () => clearInterval(interval);
  }, [fetchTickers]);


  return (
    <div className="min-h-screen" style={{ background: "var(--bg)" }}>
      {/* Top Navigation */}
      <nav className="sticky top-0 z-50 border-b" style={{ background: "var(--bg-nav)", borderColor: "var(--border)", backdropFilter: "blur(12px)" }}>
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6">
          <div className="flex items-center justify-between h-14">
            {/* Logo + View Tabs */}
            <div className="flex items-center gap-6">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg flex items-center justify-center" style={{ background: "linear-gradient(135deg, var(--accent), #6366f1)" }}>
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="white" strokeWidth="2">
                    <path d="M2 12l4-5 3 3 5-7" />
                  </svg>
                </div>
                <span className="text-sm font-extrabold tracking-tight">AutoTrader <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md ml-0.5" style={{ background: "var(--accent-glow)", color: "var(--accent-light)" }}>PRO</span></span>
              </div>
              <div className="hidden md:flex items-center gap-0.5">
                {VIEWS.map((v) => (
                  <button key={v.id} onClick={() => setView(v.id)}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                      view === v.id ? "text-white" : "hover:bg-white/5"
                    }`}
                    style={view === v.id ? { background: "var(--accent)" } : { color: "var(--text-muted)" }}>
                    <NavIcon icon={v.icon} />
                    {v.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Right: Risk Tier + IBKR Status */}
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg" style={{ background: ibkrLive ? "rgba(16, 185, 129, 0.08)" : "rgba(255,255,255,0.05)" }} title={ibkrLive ? "Live IBKR execution is enabled" : "Orders are simulated; no broker is connected"}>
                <div className="w-1.5 h-1.5 rounded-full" style={{ background: ibkrLive ? "var(--green)" : "var(--text-muted)" }} />
                <span className="text-[10px] font-semibold" style={{ color: ibkrLive ? "var(--green)" : "var(--text-muted)" }}>{ibkrLive ? "IBKR LIVE" : "IBKR SIMULATION"}</span>
              </div>
            </div>
          </div>

          {/* Mobile view selector — horizontally scrollable */}
          <div className="md:hidden flex items-center gap-1 pb-2 overflow-x-auto scrollbar-none -mx-4 px-4">
            {VIEWS.map((v) => (
              <button key={v.id} onClick={() => setView(v.id)}
                className={`flex items-center gap-1.5 whitespace-nowrap px-3 py-1.5 rounded-lg text-xs font-semibold transition-all shrink-0 ${
                  view === v.id ? "text-white" : ""
                }`}
                style={view === v.id ? { background: "var(--accent)" } : { color: "var(--text-muted)" }}>
                <NavIcon icon={v.icon} size={12} />
                {v.label}
              </button>
            ))}
          </div>
        </div>
      </nav>

      {/* Market Ticker Strip */}
      <div className="border-b" style={{ background: "var(--bg-subtle)", borderColor: "var(--border)" }}>
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6">
          <div className="flex items-center gap-6 h-8 overflow-x-auto scrollbar-none">
            {tickerData.length > 0 ? (
              tickerData.map((q) => (
                <div key={q.ticker} className="flex items-center gap-2 shrink-0">
                  <span className="text-[10px] font-semibold" style={{ color: "var(--text-muted)" }}>
                    {TICKER_DISPLAY[q.ticker] ?? q.ticker}
                  </span>
                  <span className="text-[11px] font-bold mono" style={{ color: "var(--text)" }}>
                    {q.price?.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                  <span
                    className="text-[10px] font-semibold mono"
                    style={{ color: q.changePct >= 0 ? "var(--green)" : "var(--red)" }}
                  >
                    {q.changePct >= 0 ? "+" : ""}{q.changePct?.toFixed(2)}%
                  </span>
                </div>
              ))
            ) : (
              <div className="flex items-center gap-2">
                {!tickersLoaded && <div className="spinner w-3 h-3" style={{ borderColor: "var(--text-muted)", borderTopColor: "transparent" }} />}
                <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>{tickersLoaded ? "Live quotes unavailable right now" : "Loading market data..."}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Main Content */}
      <main className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6">
        {view === "dashboard" && <DashboardView onNavigate={(v: string) => setView(v as View)} />}
        {view === "portfolio" && <PortfolioView onNavigate={(v: string) => setView(v as View)} />}
        {view === "research" && <ResearchHub />}
        {view === "orders" && <OrderDesk />}
        {view === "strategy" && <StrategyLab />}
        {view === "learning" && <LearningView />}
        {view === "settings" && <SettingsView />}
      </main>
    </div>
  );
}
