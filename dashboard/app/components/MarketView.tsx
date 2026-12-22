"use client";

import { useCallback, useEffect, useState } from "react";
import { api, arr, dateStr, errMsg, num } from "@/lib/engine";
import { Empty, ErrorBox, inputStyle, muted, signColor, Spinner } from "./ui";
import { Star, Sym, useSymbols } from "./SymbolSheet";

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
  useEffect(() => { api("market/news?limit=30").then((d) => setNews(arr(d?.articles))).catch(() => setNews([])); }, []);
  return (
    <div className="space-y-4 fade-in">
      <h1 className="text-lg font-extrabold">Market <span className="text-xs font-normal" style={muted}>{total || ""}</span></h1>
      <input aria-label="Search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search ticker or name" style={{ ...inputStyle, width: "100%" }} />
      <div className="flex gap-1.5 flex-wrap">{SECTORS.map((s) => <button key={s} aria-pressed={sector === s} onClick={() => setSector(s)} className="text-xs font-semibold px-2.5 py-1 rounded-lg" style={sector === s ? { background: "var(--accent)", color: "#fff" } : { background: "rgba(255,255,255,0.05)", color: "var(--text-secondary)" }}>{s}</button>)}</div>
      <ErrorBox error={err} onRetry={() => load(1)} />
      <div className="card !p-0 overflow-hidden">
        {rows.length === 0 ? busy ? <div className="py-12 text-center"><Spinner size={20} /></div> : <Empty>{sector === "Starred" ? "Star securities to see them here." : "Nothing found."}</Empty> : <div className="grid sm:grid-cols-2 lg:grid-cols-3">{rows.map((s) => (
          <div key={s.symbol} onClick={() => open(s.symbol)} className="flex items-center gap-2 px-3 py-2.5 cursor-pointer hover:bg-white/5" style={{ borderBottom: "1px solid var(--border)" }}>
            <Star s={s.symbol} />
            <div className="flex-1 min-w-0 text-xs"><Sym s={s.symbol} />{s.mood != null && Math.abs(s.mood) > 0.1 && <span className="ml-1.5 text-[10px]" title="News and social mood, last two weeks" style={{ color: signColor(s.mood) }}>{s.mood > 0 ? "▲ news" : "▼ news"}</span>}<p className="text-[11px] truncate" style={muted}>{s.name}</p></div>
            <div className="text-right mono text-xs" title={s.priceDate ? `Close of ${dateStr(s.priceDate)}` : "No price stored yet"}><p className="font-bold">{s.price != null ? `${s.market === "IL" ? "₪" : "$"}${num(s.currency === "ILA" ? s.price / 100 : s.price)}` : "—"}</p><p className="text-[11px]" style={{ color: signColor(s.changePct) }}>{s.changePct != null ? `${s.changePct >= 0 ? "+" : ""}${s.changePct.toFixed(1)}%` : ""}</p></div>
          </div>))}</div>}
        {rows.length < total && rows.length > 0 && <button onClick={() => load(page + 1)} disabled={busy} className="w-full py-3 text-xs font-semibold" style={{ color: "var(--accent-light)" }}>{busy ? <Spinner /> : "More"}</button>}
      </div>
      <h2 className="text-sm font-bold">News</h2>
      {!news ? <Spinner /> : news.length === 0 ? <Empty>No news in the last week.</Empty> : <div className="space-y-2">{news.map((n, i) => <div key={i} className="flex gap-2 text-xs"><span style={{ color: signColor(n.sentiment) }}>●</span><span className="flex-1 min-w-0"><a href={n.url || undefined} target="_blank" rel="noreferrer" className="hover:underline" style={{ color: "var(--text-secondary)" }}>{n.title}</a> <span style={muted}>· {n.source} · {dateStr(n.publishedAt)}</span></span>{arr<string>(n.tickers).slice(0, 2).map((t) => <Sym key={t} s={t} />)}</div>)}</div>}
    </div>
  );
}
