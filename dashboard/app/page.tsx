"use client";

import { useCallback, useEffect, useState } from "react";
import { applyTheme, readTheme } from "@/lib/device";
import { api, arr } from "@/lib/engine";
import Guide from "./components/Guide";
import IdeasView from "./components/IdeasView";
import MarketView from "./components/MarketView";
import OptimizeView from "./components/OptimizeView";
import PortfolioDetail from "./components/PortfolioDetail";
import HomeView from "./components/HomeView";
import { SafetyProvider } from "./components/Safety";
import { AlertsSheet, Finder, Icon, ICONS, SettingsSheet, useAlerts } from "./components/Shell";
import WealthView from "./components/WealthView";
import { SymbolProvider } from "./components/SymbolSheet";
import WeightEditor from "./components/WeightEditor";

const TABS = [{ id: "home", label: "Home", icon: ICONS.home }, { id: "build", label: "Build", icon: ICONS.build }, { id: "ideas", label: "Ideas", icon: ICONS.ideas }, { id: "market", label: "Market", icon: ICONS.market }, { id: "wealth", label: "Wealth", icon: ICONS.wealth }] as const;
type Tab = (typeof TABS)[number]["id"];

/** The address bar holds where you are (#build, #portfolio/12), so the browser's back button works. */
function read(): { tab: Tab; id: number | null } {
  const [a, b] = window.location.hash.slice(1).split("/");
  if (a === "portfolio" && Number(b) > 0) return { tab: "home", id: Number(b) };
  if (a === "optimize" || a === "backtest") return { tab: "build", id: null };   // old links
  return { tab: TABS.find((t) => t.id === a)?.id ?? "home", id: null };
}

export default function Dashboard() {
  const [at, setAt] = useState<{ tab: Tab; id: number | null } | null>(null), [ok, setOk] = useState<boolean | null>(null), [guide, setGuide] = useState(false), [draft, setDraft] = useState<Record<string, number> | null>(null), [refresh, setRefresh] = useState(0), [sheet, setSheet] = useState<"find" | "alerts" | "settings" | null>(null), { unseen, reload } = useAlerts();
  useEffect(() => {
    const f = () => { setAt(read()); window.scrollTo(0, 0); }; f();
    window.addEventListener("hashchange", f);
    try { if (!localStorage.getItem("guideSeen")) { setGuide(true); localStorage.setItem("guideSeen", "1"); } } catch { /* private window */ }
    const key = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setSheet("find"); } };
    const mode = matchMedia("(prefers-color-scheme: light)"), look = () => readTheme() === "auto" && applyTheme("auto");
    window.addEventListener("keydown", key); mode.addEventListener("change", look);
    return () => { window.removeEventListener("hashchange", f); window.removeEventListener("keydown", key); mode.removeEventListener("change", look); };
  }, []);
  // while the app is open: health, and a fresh page when the nightly run is done
  useEffect(() => {
    let last: number | null = null;
    const check = async () => {
      try {
        setOk((await api("health"))?.status === "ok");
        const top = arr((await api("portfolios/feed"))?.items)[0];
        if (last !== null && top && top.id > last) setRefresh((x) => x + 1);
        last = top?.id ?? 0;
      } catch { setOk(false); }
    };
    check(); const t = setInterval(check, 300_000); return () => clearInterval(t);
  }, []);
  const go = useCallback((h: string) => { window.location.hash = h; }, []);
  const open = useCallback((id: number) => go(`portfolio/${id}`), [go]);
  if (!at) return null;
  const close = () => setSheet(null);
  return (
    <SafetyProvider><SymbolProvider onAdd={(s) => setDraft((d) => ({ ...(d ?? {}), [s]: 0.1 }))}>
      <div className="min-h-screen flex flex-col">
        <header className="sticky top-0 z-50" style={{ background: "var(--bg-nav)", borderBottom: "1px solid var(--border)", backdropFilter: "saturate(180%) blur(18px)", WebkitBackdropFilter: "saturate(180%) blur(18px)", paddingTop: "env(safe-area-inset-top)" }}>
          <div className="max-w-5xl mx-auto px-4 flex items-center h-14 gap-2">
            <button onClick={() => go("home")} className="text-sm font-semibold flex items-center gap-2"><span className="relative w-6 h-6 rounded-lg inline-flex items-center justify-center" style={{ background: "var(--accent)", color: "#fff" }}><Icon size={14} d="M4 16l5-5 4 3 7-8" /><span title={ok ? "Connected" : ok === false ? "Server unreachable" : "Checking"} className="absolute -right-0.5 -bottom-0.5 w-2 h-2 rounded-full" style={{ background: ok ? "var(--green)" : ok === false ? "var(--red)" : "var(--text-muted)", border: "1.5px solid var(--bg)" }} /></span>AutoTrader</button>
            <nav className="hidden md:block mx-auto"><div className="seg">{TABS.map((t) => <button key={t.id} data-testid={`tab-${t.id}`} aria-current={at.tab === t.id ? "page" : undefined} aria-pressed={at.tab === t.id} onClick={() => go(t.id)}>{t.label}</button>)}</div></nav>
            <span className="ml-auto md:ml-0 flex items-center gap-0.5">
              <button data-testid="find" aria-label="Search" title="Search (Ctrl or ⌘ + K)" onClick={() => setSheet("find")} className="icon-btn"><Icon d={ICONS.search} /></button>
              <button data-testid="bell" aria-label={unseen ? `Alerts, ${unseen} new` : "Alerts"} onClick={() => setSheet("alerts")} className="icon-btn relative"><Icon d={ICONS.bell} />{unseen > 0 && <span className="absolute top-1 right-1 min-w-[15px] h-[15px] px-1 rounded-full text-[10px] font-semibold leading-[15px] text-center" style={{ background: "var(--accent)", color: "#fff" }}>{unseen > 9 ? "9+" : unseen}</span>}</button>
              <button data-testid="gear" aria-label="Settings" onClick={() => setSheet("settings")} className="icon-btn"><Icon d={ICONS.gear} /></button>
              <button data-testid="guide-btn" aria-label="How it works" onClick={() => setGuide(true)} className="icon-btn"><Icon d={ICONS.help} /></button>
            </span>
          </div>
        </header>
        <main className="flex-1 max-w-5xl mx-auto w-full px-4 py-5 pb-28 md:pb-10">
          {at.id ? <PortfolioDetail key={at.id} id={at.id} onBack={() => go("home")} onOpen={open} /> : at.tab === "home" ? <HomeView refresh={refresh} onOpen={open} onNew={() => setDraft({})} onBuild={() => go("build")} onAlerts={() => setSheet("alerts")} /> : at.tab === "build" ? <OptimizeView onOpen={open} /> : at.tab === "ideas" ? <IdeasView onOpen={open} /> : at.tab === "wealth" ? <WealthView /> : <MarketView />}
        </main>
        <nav className="md:hidden fixed bottom-0 inset-x-0 z-50 flex justify-around pt-1.5" style={{ background: "var(--bg-nav)", borderTop: "1px solid var(--border)", backdropFilter: "saturate(180%) blur(18px)", WebkitBackdropFilter: "saturate(180%) blur(18px)", paddingBottom: "max(6px, env(safe-area-inset-bottom))" }}>{TABS.map((t) => <button key={t.id} data-testid={`m-tab-${t.id}`} aria-current={at.tab === t.id ? "page" : undefined} onClick={() => go(t.id)} className="flex flex-col items-center gap-0.5 py-1 px-2 min-w-[60px]" style={{ color: at.tab === t.id ? "var(--accent-light)" : "var(--text-muted)" }}><Icon size={21} d={t.icon} /><span className="text-[11px] font-medium">{t.label}</span></button>)}</nav>
      </div>
      {sheet === "find" && <Finder onClose={close} go={go} />}{sheet === "alerts" && <AlertsSheet onClose={close} onSeen={reload} />}{sheet === "settings" && <SettingsSheet onClose={close} onChanged={() => setRefresh((x) => x + 1)} />}
      {draft && <WeightEditor key={Object.keys(draft).join()} title="New portfolio" weights={draft} onClose={() => setDraft(null)} onSaved={(id) => { setDraft(null); open(id); }} />}
      {guide && <Guide onClose={() => setGuide(false)} />}
    </SymbolProvider></SafetyProvider>
  );
}
