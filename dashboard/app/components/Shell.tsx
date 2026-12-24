"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, arr, dateStr, errMsg, plainName } from "@/lib/engine";
import { applyTheme, pushOff, pushOn, pushState, readTheme, type PushState, type Theme } from "@/lib/device";
import { Empty, ErrorBox, inputStyle, muted, Seg, Skeleton, Switch } from "./ui";
import { Logo, Modal, Sym, useSymbols } from "./SymbolSheet";

export const Icon = ({ d, size = 18, w = 1.8 }: { d: string; size?: number; w?: number }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
export const ICONS = {
  home: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z", build: "M4 6h10M18 6h2M4 12h2M10 12h10M4 18h10M18 18h2M16 4v4M8 10v4M16 16v4",
  ideas: "M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V16h8v-1.3A7 7 0 0 0 12 2z", market: "M4 19V9M10 19V5M16 19v-7M22 19H2",
  wealth: "M3 7h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h12v3M16.5 13.5h.01",
  search: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3", bell: "M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0", gear: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.8 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0-1.2-2.9H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 2.9-1.2V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 1.2 2.9h.1a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
  more: "M5 12h.01M12 12h.01M19 12h.01", help: "M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z",
};

/** Less common actions behind one button. */
export function Menu({ items, label = "More actions" }: { items: { label: string; onClick: () => void; danger?: boolean; testid?: string }[]; label?: string }) {
  const [open, setOpen] = useState(false), [left, setLeft] = useState(false), ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!open) return; setLeft((ref.current?.getBoundingClientRect().right ?? 999) < 200); const out = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); }, key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false); document.addEventListener("mousedown", out); document.addEventListener("keydown", key); return () => { document.removeEventListener("mousedown", out); document.removeEventListener("keydown", key); }; }, [open]);
  return <div ref={ref} className="relative" onClick={(e) => e.stopPropagation()}><button type="button" aria-label={label} aria-haspopup="menu" aria-expanded={open} className="icon-btn" data-testid="more" onClick={() => setOpen(!open)}><Icon d={ICONS.more} w={3} /></button>
    {open && <div role="menu" className={`absolute ${left ? "left-0" : "right-0"} top-10 z-40 min-w-[180px] rounded-2xl p-1.5 text-xs sheet-in`} style={{ background: "var(--bg-card)", border: "1px solid var(--border-hover)", boxShadow: "var(--shadow)" }}>{items.map((i) => <button key={i.label} role="menuitem" data-testid={i.testid} className="block w-full text-left px-3 py-2 rounded-xl hover-fill" style={i.danger ? { color: "var(--red)" } : undefined} onClick={() => { setOpen(false); i.onClick(); }}>{i.label}</button>)}</div>}</div>;
}

// ---------- search ----------
interface Hit { key: string; label: string; hint: string; symbol?: string; run: () => void }
/** One box that finds a page, a portfolio or a security. */
export function Finder({ onClose, go }: { onClose: () => void; go: (h: string) => void }) {
  const { open } = useSymbols(), [text, setText] = useState(""), [books, setBooks] = useState<any[]>([]), [found, setFound] = useState<any[]>([]), [at, setAt] = useState(0), list = useRef<HTMLDivElement>(null);
  useEffect(() => { api("portfolios?view=active").then((d) => setBooks(arr(d?.portfolios))).catch(() => {}); }, []);
  useEffect(() => { let on = true; const t = setTimeout(() => { const u = new URLSearchParams({ page: "1", limit: "8" }); if (text.trim()) u.set("q", text.trim()); api(`market/browse?${u}`).then((d) => on && setFound(arr(d?.stocks))).catch(() => {}); }, 150); return () => { on = false; clearTimeout(t); }; }, [text]);
  const hits = useMemo((): Hit[] => {
    const q = text.trim().toLowerCase(), has = (s: string) => !q || s.toLowerCase().includes(q), leave = (f: () => void) => () => { onClose(); f(); };
    const pages = ([["Home", "home"], ["Build a portfolio", "build"], ["Ideas: mixes and analysts", "ideas"], ["Market and news", "market"]] as const).filter(([l]) => has(l)).map(([label, h]) => ({ key: h, label, hint: "Page", run: leave(() => go(h)) }));
    const mine = books.filter((p) => has(`${p.name} ${p.strategy}`)).slice(0, q ? 5 : 3).map((p) => ({ key: `p${p.id}`, label: p.name, hint: "Portfolio", run: leave(() => go(`portfolio/${p.id}`)) }));
    const stocks = found.map((s) => ({ key: s.symbol, label: s.symbol, hint: s.name, symbol: s.symbol, run: leave(() => open(s.symbol)) }));
    return q ? [...stocks, ...mine, ...pages] : [...pages, ...mine, ...stocks];
  }, [text, books, found, go, onClose, open]);
  useEffect(() => setAt(0), [text]);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }); }, [at]);
  const key = (e: React.KeyboardEvent) => { if (e.key === "ArrowDown") { e.preventDefault(); setAt((i) => Math.min(hits.length - 1, i + 1)); } else if (e.key === "ArrowUp") { e.preventDefault(); setAt((i) => Math.max(0, i - 1)); } else if (e.key === "Enter") { e.preventDefault(); hits[at]?.run(); } };
  return <Modal title="Search" onClose={onClose}><div data-testid="finder" onKeyDown={key}>
    <input autoFocus aria-label="Search everything" role="combobox" aria-expanded="true" aria-controls="finder-list" value={text} onChange={(e) => setText(e.target.value)} placeholder="Stock, fund, portfolio or page" style={{ ...inputStyle, width: "100%", fontSize: 16 }} />
    <div ref={list} id="finder-list" role="listbox" className="mt-3 max-h-[52vh] overflow-y-auto">{hits.map((h, i) => <button key={h.key} role="option" aria-selected={i === at} onMouseMove={() => setAt(i)} onClick={h.run} className="flex w-full items-center gap-3 px-3 py-2.5 rounded-xl text-left text-xs" style={i === at ? { background: "var(--fill)" } : undefined}>{h.symbol ? <Logo s={h.symbol} size={24} /> : <span className="w-6 h-6 rounded-lg inline-flex items-center justify-center" style={{ background: "var(--fill)", color: "var(--text-muted)" }}><Icon size={13} d={h.hint === "Page" ? ICONS.home : ICONS.market} /></span>}<span className="font-medium">{h.label}</span><span className="ml-auto truncate max-w-[55%]" style={muted}>{h.hint}</span></button>)}{!hits.length && <Empty>Nothing found.</Empty>}</div>
  </div></Modal>;
}

// ---------- alerts ----------
const MARK: Record<string, [string, string]> = { drop: ["▼", "var(--red)"], behind: ["▼", "var(--red)"], stale: ["!", "var(--yellow)"], earnings: ["◷", "var(--accent-light)"], filing: ["≡", "var(--accent-light)"], decision: ["⇄", "var(--green)"], tax: ["₪", "var(--green)"] };
export function AlertRow({ a }: { a: any }) {
  const [m, c] = MARK[a.kind] ?? ["•", "var(--text-muted)"], sym = /^[A-Z]/.test(a.symbol) ? a.symbol : null;
  return <div className="flex items-start gap-3 py-2.5 text-xs" style={{ borderBottom: "1px solid var(--border)" }}><span aria-hidden="true" className="w-7 h-7 rounded-full shrink-0 inline-flex items-center justify-center font-semibold" style={{ background: "var(--fill)", color: c }}>{m}</span>
    <div className="min-w-0 flex-1"><p className="font-medium">{plainName(a.title)}{!a.seen && <span aria-label="new" className="inline-block ml-2 w-1.5 h-1.5 rounded-full align-middle" style={{ background: "var(--accent-light)" }} />}</p><p className="text-[12px]" style={muted}>{plainName(a.detail)}{/^https:/.test(a.url ?? "") && <> · <a className="underline" href={a.url} target="_blank" rel="noreferrer">Read it</a></>}</p></div>{sym && <Sym s={sym} />}</div>;
}
export function AlertsSheet({ onClose, onSeen }: { onClose: () => void; onSeen: () => void }) {
  const [d, setD] = useState<any>(null), [err, setErr] = useState<string | null>(null);
  useEffect(() => { api("holdings/alerts").then((x) => { setD(x); if (x.unseen) api("holdings/alerts/seen", { method: "POST" }).then(onSeen).catch(() => {}); }).catch((e) => setErr(errMsg(e))); }, [onSeen]);
  return <Modal title="Alerts" onClose={onClose}><div data-testid="alerts"><ErrorBox error={err} />{!d && !err ? <Skeleton rows={3} height={48} /> : d && <>
    {arr(d.upcoming).length > 0 && <div className="mb-3"><p className="text-[12px] mb-1.5" style={muted}>Results coming up</p><div className="flex gap-2 flex-wrap">{d.upcoming.map((u: any) => <span key={u.symbol} className="chip"><Sym s={u.symbol} /><span style={muted}>{dateStr(u.day)}</span></span>)}</div></div>}
    {arr(d.items).length === 0 ? <Empty>Nothing yet. You will hear about sharp drops, new reports, upcoming results and portfolios that fall behind SPY.</Empty> : d.items.map((a: any) => <AlertRow key={a.id} a={a} />)}</>}</div></Modal>;
}

// ---------- settings ----------
const PUSH: Record<PushState, string> = { on: "Drops, reports, results and changes of portfolio, 08:00 to 22:00", off: "Also while the app is closed, 08:00 to 22:00", blocked: "Blocked in your browser’s settings for this site", install: "On iPhone: Share, Add to Home Screen, then open the app from there", unsupported: "This browser does not support notifications" };
export function SettingsSheet({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const [theme, setTheme] = useState<Theme>("auto"), [push, setPush] = useState<PushState | null>(null), [book, setBook] = useState<any>(null), [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false);
  useEffect(() => { setTheme(readTheme()); pushState().then(setPush).catch(() => setPush("unsupported")); api("portfolios?view=active").then((d) => setBook(d.settings)).catch((e) => setErr(errMsg(e))); }, []);
  const save = async (b: object) => { setErr(null); try { setBook((await api("portfolios/settings", { method: "PUT", body: b })).settings); onChanged(); } catch (e) { setErr(errMsg(e)); } };
  const flip = async (on: boolean) => { setBusy(true); setErr(null); try { setPush(on ? await pushOn() : await pushOff()); } catch (e) { setErr(`Notifications could not be turned ${on ? "on" : "off"}: ${errMsg(e)}`); } setBusy(false); };
  const row = "flex items-center justify-between gap-4 py-3 text-xs flex-wrap", line = { borderBottom: "1px solid var(--border)" };
  return <Modal title="Settings" onClose={onClose}><div data-testid="settings"><ErrorBox error={err} />
    <div className={row} style={line}><span>Look</span><Seg label="Look" value={theme} onChange={(t) => { setTheme(t); applyTheme(t); }} testid={(t) => `theme-${t}`} options={[["auto", "Auto"], ["light", "Light"], ["dark", "Dark"]] as const} /></div>
    <div className={row} style={line}><Switch testid="notify" label="Notifications on this device" on={push === "on"} disabled={busy || !push || !["on", "off"].includes(push)} onChange={flip} hint={push ? PUSH[push] : "Checking"} /></div>
    {book && <><div className={row} style={line}><Switch label="Archive weak portfolios" hint="Those that trail a plain SPY/BND mix. Pinned ones stay." on={book.autoArchive} onChange={(x) => save({ autoArchive: x })} /></div>
      <label className={row}>Keep at most<select value={book.maxActive} onChange={(e) => save({ maxActive: Number(e.target.value) })} style={{ ...inputStyle, background: "var(--bg-subtle)" }}>{[...new Set([5, 10, 15, 25, book.maxActive])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n} portfolios</option>)}</select></label></>}
  </div></Modal>;
}

/** Unseen alerts, checked now and every five minutes. */
export function useAlerts() {
  const [n, setN] = useState(0), load = useCallback(() => { api("holdings/alerts").then((d) => setN(d.unseen ?? 0)).catch(() => {}); }, []);
  useEffect(() => { load(); const t = setInterval(load, 300_000); return () => clearInterval(t); }, [load]);
  return { unseen: n, reload: load };
}
