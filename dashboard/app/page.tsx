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
import { ChangeProvider, RuleSheet } from "./components/Autopilot";
import { SafetyProvider } from "./components/Safety";
import { AlertsSheet, Finder, Icon, ICONS, SettingsSheet, useAlerts } from "./components/Shell";
import WealthView from "./components/WealthView";
import { SymbolProvider } from "./components/SymbolSheet";

const TABS = [{ id: "home", label: "Home", icon: ICONS.home }, { id: "build", label: "Build", icon: ICONS.build }, { id: "ideas", label: "Ideas", icon: ICONS.ideas }, { id: "market", label: "Market", icon: ICONS.market }, { id: "wealth", label: "Wealth", icon: ICONS.wealth }] as const;
type Tab = (typeof TABS)[number]["id"];

/** The address bar holds where you are (#build, #market/heatmap, #portfolio/12), so the browser's back button works. */
interface At { tab: Tab; id: number | null; sub: string }
function read(): At {
  const [a, ...rest] = window.location.hash.slice(1).split("/"), sub = rest.join("/");
  if (a === "portfolio" && Number(sub) > 0) return { tab: "home", id: Number(sub), sub: "" };
  if (a === "optimize" || a === "backtest") return { tab: "build", id: null, sub: "" };   // old links
  return { tab: TABS.find((t) => t.id === a)?.id ?? "home", id: null, sub };
}

/** Everything inside the providers, so that any screen can propose a change and undo it. */
export default function Dashboard() {
  const [refresh, setRefresh] = useState(0), bump = useCallback(() => setRefresh((x) => x + 1), []);
  return <SafetyProvider><ChangeProvider onChanged={bump}><Pages refresh={refresh} bump={bump} /></ChangeProvider></SafetyProvider>;
}
function Pages({ refresh, bump }: { refresh: number; bump: () => void }) {
  const [at, setAt] = useState<At | null>(null), [ok, setOk] = useState<boolean | null>(null), [guide, setGuide] = useState(false), [incoming, setIncoming] = useState<{ weights: Record<string, number>; replace: boolean } | null>(null), [rule, setRule] = useState<string | null>(null), [sheet, setSheet] = useState<"find" | "alerts" | "settings" | null>(null), { unseen, reload } = useAlerts();
  useEffect(() => {
    const f = () => { setAt((old) => { const next = read(); if (old?.tab !== next.tab || old?.id !== next.id) window.scrollTo(0, 0); return next; }); }; f();
    window.addEventListener("hashchange", f);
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
        if (last !== null && top && top.id > last) bump();
        last = top?.id ?? 0;
      } catch { setOk(false); }
    };
    check(); const t = setInterval(check, 300_000); return () => clearInterval(t);
  }, [bump]);
  const go = useCallback((h: string) => { window.location.hash = h; }, []);
  const open = useCallback((id: number) => go(`portfolio/${id}`), [go]);
  const toMix = useCallback((weights: Record<string, number>, replace = true) => { setIncoming({ weights, replace }); go("build/own"); }, [go]);
  const taken = useCallback(() => setIncoming(null), []);
  if (!at) return null;
  const close = () => setSheet(null);
  return (
    <SymbolProvider onAdd={(s) => toMix({ [s]: 0.1 }, false)} onRule={setRule}>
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
          {at.id ? <PortfolioDetail key={at.id} id={at.id} onBack={() => go("home")} onOpen={open} onCheck={(w) => toMix(w)} /> : at.tab === "home" ? <HomeView refresh={refresh} onOpen={open} onBuild={() => go("build")} onAlerts={() => setSheet("alerts")} onChanged={bump} go={go} /> : at.tab === "build" ? <OptimizeView key={at.sub} onOpen={open} incoming={incoming} onTaken={taken} own={at.sub === "own"} /> : at.tab === "ideas" ? <IdeasView onOpen={open} onCheck={(w) => toMix(w)} /> : at.tab === "wealth" ? <WealthView key={at.sub} at={at.sub} /> : <MarketView at={at.sub} go={go} />}
        </main>
        <nav className="md:hidden fixed bottom-0 inset-x-0 z-50 flex justify-around pt-1.5" style={{ background: "var(--bg-nav)", borderTop: "1px solid var(--border)", backdropFilter: "saturate(180%) blur(18px)", WebkitBackdropFilter: "saturate(180%) blur(18px)", paddingBottom: "max(6px, env(safe-area-inset-bottom))" }}>{TABS.map((t) => <button key={t.id} data-testid={`m-tab-${t.id}`} aria-current={at.tab === t.id ? "page" : undefined} onClick={() => go(t.id)} className="flex flex-col items-center gap-0.5 py-1 px-2 min-w-[60px]" style={{ color: at.tab === t.id ? "var(--accent-light)" : "var(--text-muted)" }}><Icon size={21} d={t.icon} /><span className="text-[11px] font-medium">{t.label}</span></button>)}</nav>
      </div>
      {sheet === "find" && <Finder onClose={close} go={go} />}{sheet === "alerts" && <AlertsSheet onClose={close} onSeen={reload} />}{sheet === "settings" && <SettingsSheet onClose={close} />}
      {rule && <RuleSheet subject={rule} sectors={[]} onClose={() => setRule(null)} onSaved={() => { setRule(null); go("home"); }} />}
      {guide && <Guide onClose={() => setGuide(false)} />}
    </SymbolProvider>
  );
}
