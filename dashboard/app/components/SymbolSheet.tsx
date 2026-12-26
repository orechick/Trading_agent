"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, arr, dateStr, errMsg, num, pct } from "@/lib/engine";
import TradingViewWidget from "./TradingViewWidget";
import { EquityChart, muted, signColor, Spinner, Stat } from "./ui";

/** Links to the page of one security on the three sites. Without a known exchange Google gets a search instead of a wrong page. */
export function symbolLinks(symbol: string, exchange?: string | null, kind?: string | null) {
  const il = symbol.endsWith(".TA"), base = symbol.replace(/\.TA$/, "").replace("-", ".");
  const g = il ? "TLV" : /nasdaq/i.test(exchange ?? "") ? "NASDAQ" : /nyse/i.test(exchange ?? "") ? (kind === "etf" ? "NYSEARCA" : "NYSE") : /cboe|bats/i.test(exchange ?? "") ? "BATS" : null;
  return [
    { name: "TradingView", url: `https://www.tradingview.com/symbols/${il ? "TASE-" : ""}${base}/` },
    { name: "Yahoo Finance", url: `https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}/` },
    { name: "Google Finance", url: g ? `https://www.google.com/finance/quote/${base}:${g}` : `https://www.google.com/finance/?q=${encodeURIComponent(base)}` },
  ];
}

const KEY = "watchlist";
const readStars = (): string[] => { try { return arr<string>(JSON.parse(localStorage.getItem(KEY) ?? "[]")); } catch { return []; } };

interface Ctx { open: (s: string) => void; stars: string[]; toggleStar: (s: string) => void }
const SymbolCtx = createContext<Ctx>({ open: () => {}, stars: [], toggleStar: () => {} });
export const useSymbols = () => useContext(SymbolCtx);

export function SymbolProvider({ children, onAdd, onRule }: { children: ReactNode; onAdd: (s: string) => void; onRule: (s: string) => void }) {
  const [symbol, setSymbol] = useState<string | null>(null);
  const [stars, setStars] = useState<string[]>([]);
  useEffect(() => setStars(readStars()), []);
  const toggleStar = useCallback((s: string) => setStars((p) => {
    const next = p.includes(s) ? p.filter((x) => x !== s) : [...p, s];
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private window */ }
    return next;
  }), []);
  return (
    <SymbolCtx.Provider value={{ open: setSymbol, stars, toggleStar }}>
      {children}
      {symbol && <Sheet key={symbol} symbol={symbol} onClose={() => setSymbol(null)} onAdd={(s) => { setSymbol(null); onAdd(s); }} onRule={(s) => { setSymbol(null); onRule(s); }} />}
    </SymbolCtx.Provider>
  );
}

const noLogo = new Set<string>(), TINTS = ["#7c5cfc", "#0ea5e9", "#10b981", "#f59e0b", "#ec4899", "#14b8a6", "#f97316", "#6366f1"];
/** Many companies publish a white logo without a background. On a white tile it would vanish, so it gets a dark one. */
function isWhite(img: HTMLImageElement): boolean {
  try {
    const c = document.createElement("canvas"); c.width = c.height = 24;
    const g = c.getContext("2d")!; g.drawImage(img, 0, 0, 24, 24);
    const d = g.getImageData(0, 0, 24, 24).data; let seen = 0, dark = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 40) { seen++; if (Math.min(d[i], d[i + 1], d[i + 2]) < 215) dark++; }
    return seen > 0 && dark < seen * 0.06;
  } catch { return false; }
}
/** The company's logo; its first letters while there is none. */
export function Logo({ s, size = 18 }: { s: string; size?: number }) {
  const [state, setState] = useState<"wait" | "ok" | "white" | "none">(noLogo.has(s) ? "none" : "wait"), img = useRef<HTMLImageElement>(null);
  const tint = TINTS[[...s].reduce((a, c) => a + c.charCodeAt(0), 0) % TINTS.length], r = Math.round(size * 0.28);
  useEffect(() => { const i = img.current; if (i?.complete) setState(!i.naturalWidth ? "none" : isWhite(i) ? "white" : "ok"); }, []);   // loaded before React took over
  return <span aria-hidden="true" className="relative inline-flex shrink-0 items-center justify-center overflow-hidden align-middle font-semibold" style={{ width: size, height: size, borderRadius: r, fontSize: Math.round(size * 0.42), lineHeight: 1, letterSpacing: 0, background: state === "ok" ? "#fff" : state === "white" ? "#23232e" : `${tint}33`, color: tint }}>
    {(state === "wait" || state === "none") && s.replace(/\.TA$/, "").slice(0, size > 22 ? 2 : 1)}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    {state !== "none" && <img ref={img} src={`/api/logo/${encodeURIComponent(s)}`} alt="" loading="lazy" decoding="async" onLoad={(e) => setState(isWhite(e.currentTarget) ? "white" : "ok")} onError={() => { noLogo.add(s); setState("none"); }} className="absolute inset-0 w-full h-full object-contain" style={{ opacity: state === "ok" || state === "white" ? 1 : 0, padding: state === "white" ? "12%" : 0 }} />}
  </span>;
}

/** A ticker with its logo that opens its page, wherever it appears. */
export function Sym({ s, className = "", logo = true }: { s: string; className?: string; logo?: boolean }) {
  const { open } = useSymbols();
  return <button type="button" data-testid={`sym-${s}`} onClick={(e) => { e.stopPropagation(); open(s); }} className={`mono font-semibold hover:underline text-left inline-flex items-center gap-1.5 align-middle whitespace-nowrap ${className}`} style={{ color: "var(--text)" }}>{logo && <Logo s={s} />}{s}</button>;
}

export function Star({ s }: { s: string }) {
  const { stars, toggleStar } = useSymbols(), on = stars.includes(s);
  return <button type="button" aria-label={on ? `Unstar ${s}` : `Star ${s}`} aria-pressed={on} onClick={(e) => { e.stopPropagation(); toggleStar(s); }} className="text-base px-1" style={{ color: on ? "var(--yellow)" : "var(--text-muted)" }}>{on ? "★" : "☆"}</button>;
}

export function Modal({ title, onClose, children, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null), close = useRef(onClose), [before] = useState(() => (typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null))); close.current = onClose;
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && close.current();
    document.addEventListener("keydown", k); document.body.style.overflow = "hidden"; if (!ref.current?.contains(document.activeElement)) ref.current?.focus();   // a field that asked for the cursor keeps it
    return () => { document.removeEventListener("keydown", k); document.body.style.overflow = ""; before?.focus?.(); };
  }, [before]);
  return (
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center sm:p-4" style={{ background: "rgba(0,0,0,0.5)", backdropFilter: "blur(3px)" }} onClick={onClose}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" className={`w-full ${wide ? "sm:max-w-3xl" : "sm:max-w-lg"} max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl p-5 outline-none sheet-in`} style={{ background: "var(--bg-card)", border: "1px solid var(--border)", boxShadow: "var(--shadow)", paddingBottom: "max(20px, env(safe-area-inset-bottom))" }} onClick={(e) => e.stopPropagation()}>
        <div className="sm:hidden mx-auto mb-3 h-1 w-9 rounded-full" style={{ background: "var(--fill-strong)" }} aria-hidden="true" />
        <div className="flex items-start justify-between gap-3 mb-4"><div className="text-base font-semibold min-w-0">{title}</div><button onClick={onClose} aria-label="Close" className="text-lg leading-none px-2 py-1" style={muted}>✕</button></div>
        {children}
      </div>
    </div>
  );
}

const big = (x: unknown) => (typeof x !== "number" ? "—" : Math.abs(x) >= 1e12 ? `${num(x / 1e12, 2)}T` : Math.abs(x) >= 1e9 ? `${num(x / 1e9, 1)}B` : `${num(x / 1e6, 0)}M`);
export { big };

function Sheet({ symbol, onClose, onAdd, onRule }: { symbol: string; onClose: () => void; onAdd: (s: string) => void; onRule: (s: string) => void }) {
  const [d, setD] = useState<any>(null), [err, setErr] = useState(""), [brief, setBrief] = useState<any>(null);
  useEffect(() => {
    let on = true;
    api(`symbol/${encodeURIComponent(symbol)}`).then((x) => on && setD(x)).catch((e) => on && setErr(errMsg(e)));
    fetch(`/api/google-finance?ticker=${encodeURIComponent(symbol)}`, { cache: "no-store" }).then((r) => r.json()).then((x) => on && setBrief(x)).catch(() => on && setBrief({ error: "Briefing unavailable" }));
    return () => { on = false; };
  }, [symbol]);
  const il = symbol.endsWith(".TA"), f = d?.fundamentals, cur = d?.currency === "ILA" ? "₪" : d?.currency === "ILS" ? "₪" : "$";
  return (
    <Modal wide onClose={onClose} title={<span className="flex items-center gap-2 flex-wrap"><Star s={symbol} /><Logo s={symbol} size={28} /><span className="mono">{symbol}</span><span className="text-xs font-normal truncate" style={muted}>{d?.name}</span></span>}>
      <div className="space-y-4" data-testid="symbol-sheet">
        <div className="flex gap-2 flex-wrap">
          {symbolLinks(symbol, d?.exchange, d?.kind).map((l) => <a key={l.name} href={l.url} target="_blank" rel="noreferrer" className="btn-outline text-xs">{l.name} ↗</a>)}
          <span className="flex gap-2 ml-auto"><button onClick={() => onRule(symbol)} data-testid="sheet-rule" className="btn-outline text-xs">Add a rule</button><button onClick={() => onAdd(symbol)} data-testid="sheet-add" className="btn-primary text-xs">+ My own mix</button></span>
        </div>
        {err && <p className="text-xs" style={{ color: "var(--red)" }}>{err}</p>}
        <div className="grid grid-cols-4 gap-2">
          <Stat label="Price" value={d?.price != null ? `${cur}${num(d.currency === "ILA" ? d.price / 100 : d.price)}` : "—"} hint={dateStr(d?.priceDate)} />
          {(["day", "month", "year"] as const).map((k) => <Stat key={k} label={k} value={pct(d?.change?.[k], 1, true)} color={signColor(d?.change?.[k])} />)}
        </div>
        {il ? <EquityChart height={220} series={[{ name: symbol, color: "var(--c1)", points: arr(d?.history) }]} /> : <TradingViewWidget symbol={symbol.replace("-", ".")} height={320} />}
        {f?.available ? (
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
            <Stat label="Revenue" value={big(f.revenue)} hint={f.currency} /><Stat label="Growth" value={pct(f.revenueGrowth, 0, true)} color={signColor(f.revenueGrowth)} /><Stat label="Net margin" value={pct(f.netMargin, 0)} />
            <Stat label="EPS" value={num(f.eps)} /><Stat label="ROE" value={pct(f.roe, 0)} /><Stat label="Debt/equity" value={num(f.debtToEquity)} />
          </div>
        ) : f?.note ? <p className="text-xs" style={muted}>{f.note}</p> : null}
        {arr(f?.filings).length > 0 && <div className="flex gap-3 flex-wrap text-xs">{arr(f.filings).map((x: any) => <a key={x.url} href={x.url} target="_blank" rel="noreferrer" className="underline" style={{ color: "var(--accent-light)" }}>{x.form} {x.date}</a>)}</div>}
        <div className="text-xs leading-relaxed whitespace-pre-wrap" style={{ color: "var(--text-secondary)", overflowWrap: "anywhere" }}>
          {!brief ? <span style={muted}><Spinner /> Briefing…</span> : brief.error ? <span style={muted}>{String(brief.error)}</span> : <>{brief.answer}
            <span className="block mt-1" style={muted}>{brief.mode === "search" ? "From live Google Search" : "From stored data"}{arr(brief.sources).filter((s: any) => s?.uri).slice(0, 4).map((s: any, i: number) => <a key={i} href={s.uri} target="_blank" rel="noreferrer" className="underline ml-2">{s.title || "source"}</a>)}</span></>}
        </div>
        {arr(d?.news).map((n: any, i: number) => <a key={i} href={n.url || undefined} target="_blank" rel="noreferrer" className="block text-xs hover:underline" style={{ color: "var(--text-secondary)" }}><span style={{ color: signColor(n.score) }}>●</span> {n.title} <span style={muted}>· {n.kind === "News" ? n.publisher : `${n.kind} post`}</span></a>)}
      </div>
    </Modal>
  );
}
