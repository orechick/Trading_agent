"use client";

import { useCallback, useEffect, useState } from "react";
import { api, arr, dateStr, errMsg, num } from "@/lib/engine";
import { Empty, ErrorBox, inputStyle, muted, signColor, Spinner, Switch } from "./ui";
import { Logo, Star, Sym, useSymbols } from "./SymbolSheet";

const SECTORS = ["All", "Starred", "Funds", "Israel", "Technology", "Communication", "Healthcare", "Financials", "Consumer", "Industrials", "Energy", "Materials", "Utilities", "Real Estate"];

export default function MarketView() {
  const { open, stars } = useSymbols();
  const [query, setQuery] = useState(""), [sector, setSector] = useState("All"), [rows, setRows] = useState<any[]>([]), [total, setTotal] = useState(0), [page, setPage] = useState(1);
  const [news, setNews] = useState<any[] | null>(null), [busy, setBusy] = useState(true), [err, setErr] = useState<string | null>(null);
  const starKey = sector === "Starred" ? stars.join(",") : "";
  const load = useCallback(async (p: number) => {
    if (sector === "Starred" && !starKey) { setRows([]); setTotal(0); setBusy(false); return; }
    setBusy(true); setErr(null);
    const u = new URLSearchParams({ page: String(p), limit: "48" });
    if (query.trim()) u.set("q", query.trim());
    if (sector === "Starred") u.set("symbols", starKey); else if (sector !== "All") u.set("sector", sector);
    try { const d = await api(`market/browse?${u}`); setRows((x) => (p > 1 ? [...x, ...arr(d?.stocks)] : arr(d?.stocks))); setTotal(d?.total ?? 0); setPage(p); } catch (e) { setErr(errMsg(e)); }
    setBusy(false);
  }, [query, sector, starKey]);
  useEffect(() => { const t = setTimeout(() => load(1), 200); return () => clearTimeout(t); }, [load]);
  const [all, setAll] = useState(false), [social, setSocial] = useState(false);
  useEffect(() => { let on = true; setNews(null); api(`market/news?limit=30${all ? "&scope=all" : ""}${social ? "&social=1" : ""}`).then((d) => on && setNews(arr(d?.articles))).catch(() => on && setNews([])); return () => { on = false; }; }, [all, social]);
  return (
    <div className="space-y-4 fade-in">
      <h1 className="text-2xl font-semibold">Market <span className="text-xs font-normal" style={muted}>{total || ""}</span></h1>
      <input aria-label="Search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search ticker or name" style={{ ...inputStyle, width: "100%" }} />
      <div className="flex gap-1.5 flex-wrap">{SECTORS.map((s) => <button key={s} aria-pressed={sector === s} onClick={() => setSector(s)} className="text-xs font-semibold px-2.5 py-1 rounded-lg" style={sector === s ? { background: "var(--accent)", color: "#fff" } : { background: "rgba(255,255,255,0.05)", color: "var(--text-secondary)" }}>{s}</button>)}</div>
      <ErrorBox error={err} onRetry={() => load(1)} />
      <div className="card !p-0 overflow-hidden">
        {rows.length === 0 ? busy ? <div className="py-12 text-center"><Spinner size={20} /></div> : <Empty>{sector === "Starred" ? "Star securities to see them here." : "Nothing found."}</Empty> : <div className="grid sm:grid-cols-2 lg:grid-cols-3">{rows.map((s) => (
          <div key={s.symbol} onClick={() => open(s.symbol)} className="flex items-center gap-2 px-3 py-2.5 cursor-pointer hover:bg-white/5" style={{ borderBottom: "1px solid var(--border)" }}>
            <Star s={s.symbol} /><Logo s={s.symbol} size={32} />
            <div className="flex-1 min-w-0 text-xs"><Sym s={s.symbol} logo={false} />{s.mood != null && Math.abs(s.mood) > 0.1 && <span className="ml-1.5 text-[11px]" title="News and social mood, last two weeks" style={{ color: signColor(s.mood) }}>{s.mood > 0 ? "▲ news" : "▼ news"}</span>}<p className="text-[12px] truncate" style={muted}>{s.name}</p></div>
            <div className="text-right mono text-xs" title={s.priceDate ? `Close of ${dateStr(s.priceDate)}` : "No price stored yet"}><p className="font-bold">{s.price != null ? `${s.market === "IL" ? "₪" : "$"}${num(s.currency === "ILA" ? s.price / 100 : s.price)}` : "—"}</p><p className="text-[12px]" style={{ color: signColor(s.changePct) }}>{s.changePct != null ? `${s.changePct >= 0 ? "+" : ""}${s.changePct.toFixed(1)}%` : ""}</p></div>
          </div>))}</div>}
        {rows.length < total && rows.length > 0 && <button onClick={() => load(page + 1)} disabled={busy} className="w-full py-3 text-xs font-semibold" style={{ color: "var(--accent-light)" }}>{busy ? <Spinner /> : "More"}</button>}
      </div>
      <div className="flex items-center gap-x-4 gap-y-2 flex-wrap"><h2 className="text-sm font-semibold">News</h2>
        <div className="inline-flex gap-1 text-xs">{[false, true].map((v) => <button key={String(v)} aria-pressed={all === v} data-testid={v ? "news-all" : "news-mine"} onClick={() => setAll(v)} className="px-2.5 py-1 rounded-lg font-semibold" style={all === v ? { background: "rgba(255,255,255,0.1)" } : muted}>{v ? "Everything" : "My portfolios"}</button>)}</div>
        <span className="ml-auto"><Switch testid="social" label="Social posts" on={social} onChange={setSocial} /></span></div>
      {!news ? <Spinner /> : news.length === 0 ? <Empty>{all ? "No news in the last week." : "No news on your holdings in the last week."}</Empty> : <div className="space-y-3" data-testid="news">{news.map((n) => <div key={n.title} className="flex gap-2 text-xs"><span style={{ color: signColor(n.sentiment) }}>●</span><div className="flex-1 min-w-0"><a href={n.url || undefined} target="_blank" rel="noreferrer" className="hover:underline" style={{ color: "var(--text)", overflowWrap: "anywhere" }}>{n.title}</a><p className="mt-0.5 flex items-center gap-2 flex-wrap text-[12px]" style={muted}><span className="px-1.5 rounded" data-testid="source" style={n.kind === "News" ? { background: "rgba(255,255,255,0.06)" } : { background: "rgba(245,158,11,0.12)", color: "#f59e0b" }}>{n.kind === "News" ? n.publisher : `${n.kind} post`}</span>{dateStr(n.publishedAt)}{arr<string>(n.tickers).slice(0, 4).map((t) => <Sym key={t} s={t} />)}</p></div></div>)}</div>}
    </div>
  );
}
