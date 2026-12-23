"use client";

import { useCallback, useEffect, useState } from "react";
import { api, arr } from "@/lib/engine";
import BacktestView from "./components/BacktestView";
import Guide from "./components/Guide";
import IdeasView from "./components/IdeasView";
import MarketView from "./components/MarketView";
import OptimizeView from "./components/OptimizeView";
import PortfolioDetail from "./components/PortfolioDetail";
import PortfoliosView from "./components/PortfoliosView";
import { SymbolProvider } from "./components/SymbolSheet";
import WeightEditor from "./components/WeightEditor";

const TABS = [
  { id: "portfolios", label: "Portfolios", icon: "M21 12a9 9 0 1 1-9-9M21 3v9h-9" },
  { id: "optimize", label: "Optimize", icon: "M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" },
  { id: "ideas", label: "Ideas", icon: "M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V16h8v-1.3A7 7 0 0 0 12 2z" },
  { id: "market", label: "Market", icon: "M3 3v18h18M9 17V9m4 8V5m4 12v-4" },
  { id: "backtest", label: "Backtest", icon: "M22 12h-4l-3 9L9 3l-3 9H2" },
] as const;
type Tab = (typeof TABS)[number]["id"];

/** The address bar holds where you are (#optimize, #portfolio/12), so the browser's back button works. */
function read(): { tab: Tab; id: number | null } {
  const [a, b] = window.location.hash.slice(1).split("/");
  if (a === "portfolio" && Number(b) > 0) return { tab: "portfolios", id: Number(b) };
  return { tab: TABS.find((t) => t.id === a)?.id ?? "portfolios", id: null };
}

export default function Dashboard() {
  const [at, setAt] = useState<{ tab: Tab; id: number | null } | null>(null), [ok, setOk] = useState<boolean | null>(null), [guide, setGuide] = useState(false), [draft, setDraft] = useState<Record<string, number> | null>(null), [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const f = () => { setAt(read()); window.scrollTo(0, 0); }; f();
    window.addEventListener("hashchange", f);
    try { if (!localStorage.getItem("guideSeen")) { setGuide(true); localStorage.setItem("guideSeen", "1"); } } catch { /* private window */ }
    return () => window.removeEventListener("hashchange", f);
  }, []);
  // while the app is open: health, and a notice when the daily portfolio arrives
  useEffect(() => {
    let last: number | null = null;
    const check = async () => {
      try {
        setOk((await api("health"))?.status === "ok");
        const top = arr((await api("portfolios/feed"))?.items)[0];
        if (last !== null && top && top.id > last) { setRefresh((x) => x + 1); if (typeof Notification !== "undefined" && Notification.permission === "granted") try { new Notification("New daily portfolio", { body: `${top.detail.name}: ${top.detail.strategy ?? ""}` }); } catch { /* not supported on this device */ } }
        last = top?.id ?? 0;
      } catch { setOk(false); }
    };
    check(); const t = setInterval(check, 300_000); return () => clearInterval(t);
  }, []);
  const go = useCallback((h: string) => { window.location.hash = h; }, []);
  const open = useCallback((id: number) => go(`portfolio/${id}`), [go]);
  if (!at) return null;
  const nav = (mobile: boolean) => TABS.map((t) => (
    <button key={t.id} data-testid={`${mobile ? "m-" : ""}tab-${t.id}`} aria-current={at.tab === t.id ? "page" : undefined} onClick={() => go(t.id)} className={mobile ? "flex flex-col items-center gap-0.5 py-1 px-2" : "px-3 py-1.5 rounded-lg text-xs font-semibold"} style={mobile ? { color: at.tab === t.id ? "var(--accent-light)" : "var(--text-muted)" } : at.tab === t.id ? { background: "var(--accent)", color: "#fff" } : { color: "var(--text-secondary)" }}>
      {mobile && <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={t.icon} /></svg>}<span className={mobile ? "text-[10px] font-semibold" : ""}>{t.label}</span>
    </button>));
  return (
    <SymbolProvider onAdd={(s) => setDraft((d) => ({ ...(d ?? {}), [s]: 0.1 }))}>
      <div className="min-h-screen flex flex-col">
        <header className="sticky top-0 z-50 border-b" style={{ background: "var(--bg-nav)", borderColor: "var(--border)", backdropFilter: "blur(12px)" }}>
          <div className="max-w-5xl mx-auto px-4 flex items-center h-12 gap-3">
            <span className="text-sm font-bold">AutoTrader</span>
            <nav className="hidden md:flex gap-1 mx-auto">{nav(false)}</nav>
            <span className="ml-auto md:ml-0 flex items-center gap-3"><span title={ok ? "Connected" : ok === false ? "Server unreachable" : "Checking"} className="w-2 h-2 rounded-full" style={{ background: ok ? "var(--green)" : ok === false ? "var(--red)" : "var(--text-muted)" }} /><button aria-label="How it works" data-testid="guide-btn" onClick={() => setGuide(true)} className="w-7 h-7 rounded-full text-xs font-bold" style={{ background: "var(--accent-glow)", color: "var(--accent-light)" }}>?</button></span>
          </div>
        </header>
        <main className="flex-1 max-w-5xl mx-auto w-full px-4 py-5 pb-24 md:pb-8">
          {at.id ? <PortfolioDetail key={at.id} id={at.id} onBack={() => go("portfolios")} onOpen={open} /> : at.tab === "portfolios" ? <PortfoliosView refresh={refresh} onOpen={open} onNew={() => setDraft({})} onOptimize={() => go("optimize")} /> : at.tab === "optimize" ? <OptimizeView onOpen={open} /> : at.tab === "ideas" ? <IdeasView onOpen={open} /> : at.tab === "market" ? <MarketView /> : <BacktestView />}
        </main>
        <nav className="md:hidden fixed bottom-0 inset-x-0 z-50 border-t flex justify-around h-14 items-center" style={{ background: "var(--bg-subtle)", borderColor: "var(--border)" }}>{nav(true)}</nav>
      </div>
      {draft && <WeightEditor key={Object.keys(draft).join()} title="New portfolio" weights={draft} onClose={() => setDraft(null)} onSaved={(id) => { setDraft(null); open(id); }} />}
      {guide && <Guide onClose={() => setGuide(false)} />}
    </SymbolProvider>
  );
}
