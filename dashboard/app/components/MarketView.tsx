"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/engine";
import { Spinner, Badge, signColor } from "./ui";

const SECTORS = ["All", "Watchlist", "Technology", "Healthcare", "Finance", "Energy", "Consumer", "Industrial", "Real Estate", "Utilities", "Materials", "Telecom"];

function FlowTip({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative inline-block">
      <button onClick={() => setOpen(!open)} className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold"
        style={{ background: "var(--accent-glow)", color: "var(--accent-light)" }}>i</button>
      {open && (
        <div className="absolute left-0 top-7 z-30 px-3 py-2 rounded-lg text-[11px] leading-relaxed w-64 shadow-lg"
          style={{ background: "var(--bg-card)", border: "1px solid var(--border)", color: "var(--text-secondary)" }}>{text}</div>
      )}
    </div>
  );
}

function TimeAgo({ date }: { date: string }) {
  const ms = Date.now() - new Date(date).getTime();
  const m = Math.floor(ms / 60000);
  if (m < 60) return <span>{m}m ago</span>;
  const h = Math.floor(m / 60);
  if (h < 24) return <span>{h}h ago</span>;
  return <span>{Math.floor(h / 24)}d ago</span>;
}

function useWatchlist() {
  const [list, setList] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem("watchlist") ?? "[]")); } catch { return new Set(); }
  });
  const toggle = (s: string) => setList(prev => {
    const next = new Set(prev);
    next.has(s) ? next.delete(s) : next.add(s);
    try { localStorage.setItem("watchlist", JSON.stringify([...next])); } catch {}
    return next;
  });
  return { list, toggle, has: (s: string) => list.has(s) };
}

function SentimentDot({ changePct }: { changePct?: number }) {
  if (changePct == null) return null;
  const c = changePct > 2 ? "var(--green)" : changePct < -2 ? "var(--red)" : "var(--yellow)";
  const t = changePct > 2 ? "Bullish" : changePct < -2 ? "Bearish" : "Neutral";
  return <span title={t} className="inline-block w-2 h-2 rounded-full shrink-0" style={{ background: c }} />;
}

interface MVProps { onBacktestSymbol?: (symbol: string) => void }

export default function MarketView({ onBacktestSymbol }: MVProps) {
  const [query, setQuery] = useState("");
  const [sector, setSector] = useState("All");
  const [stocks, setStocks] = useState<any[]>([]);
  const [news, setNews] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [newsLoading, setNewsLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);
  const [briefing, setBriefing] = useState<any>(null);
  const [briefLoading, setBriefLoading] = useState(false);
  const [briefError, setBriefError] = useState<string | null>(null);
  const wl = useWatchlist();

  const loadStocks = useCallback(async (p = 1, append = false) => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(p), limit: "50" });
      if (query) params.set("q", query);
      if (sector !== "All") params.set("sector", sector);
      const d = await api(`market/browse?${params}`);
      let list = d?.stocks ?? d?.items ?? (Array.isArray(d) ? d : []);
      if (sector === "Watchlist") list = list.filter((s: any) => wl.list.has(s.symbol));
      setStocks(append ? (prev) => [...prev, ...list] : list);
      setHasMore(list.length >= 50);
    } catch { if (!append) setStocks([]); }
    setLoading(false);
  }, [query, sector, wl.list]);

  const loadNews = useCallback(async () => {
    setNewsLoading(true);
    try {
      const d = await api("market/news?limit=10");
      setNews(d?.articles ?? d?.items ?? (Array.isArray(d) ? d : []));
    } catch { setNews([]); }
    setNewsLoading(false);
  }, []);

  useEffect(() => { setPage(1); loadStocks(1); }, [loadStocks]);
  useEffect(() => { loadNews(); }, [loadNews]);

  const loadMore = () => { const np = page + 1; setPage(np); loadStocks(np, true); };

  const openBriefing = async (symbol: string) => {
    if (selectedSymbol === symbol) { setSelectedSymbol(null); return; }
    setSelectedSymbol(symbol);
    setBriefing(null); setBriefError(null); setBriefLoading(true);
    try {
      const r = await fetch(`/api/google-finance?ticker=${encodeURIComponent(symbol)}`, { cache: "no-store" });
      const data = await r.json();
      if (data?.error) setBriefError(String(data.error)); else setBriefing(data);
    } catch { setBriefError("Could not fetch briefing"); }
    setBriefLoading(false);
  };

  return (
    <div className="space-y-4 fade-in">
      {/* Header */}
      <div className="flex items-center gap-2">
        <span className="text-lg font-extrabold">Market</span>
        <FlowTip text="Browse stocks and news. Interesting picks feed into the optimizer." />
      </div>

      {/* Search + Filter */}
      <div className="flex gap-2 flex-wrap">
        <div className="flex-1 min-w-[200px]">
          <input type="text" value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder="Search ticker or name..."
            className="w-full rounded-lg text-xs px-3 py-2"
            style={{ background: "rgba(0,0,0,0.3)", border: "1px solid var(--border)", color: "var(--text)" }} />
        </div>
        <div className="flex gap-1 overflow-x-auto pb-1 no-scrollbar">
          {SECTORS.map((s) => (
            <button key={s} onClick={() => setSector(s)}
              className="text-[10px] font-semibold px-2.5 py-1.5 rounded-lg whitespace-nowrap transition-all"
              style={sector === s
                ? { background: "var(--accent)", color: "#fff" }
                : { background: "rgba(255,255,255,0.05)", color: "var(--text-muted)" }}>
              {s}
            </button>
          ))}
        </div>
      </div>

      {/* Stock Grid */}
      <div className="card overflow-hidden !p-0">
        {loading && stocks.length === 0 ? (
          <div className="flex justify-center py-10"><Spinner size={20} /></div>
        ) : stocks.length === 0 ? (
          <div className="text-center py-10 text-xs" style={{ color: "var(--text-muted)" }}>No stocks found</div>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
              {stocks.map((s, i) => (
                <div key={s.symbol ?? i}>
                  <div
                    className="flex items-center gap-3 px-4 py-3 transition-colors cursor-pointer"
                    style={{ borderBottom: "1px solid var(--border)", background: selectedSymbol === s.symbol ? "var(--bg-card-hover)" : "transparent" }}
                    onClick={() => openBriefing(s.symbol)}
                    onMouseEnter={(e) => { if (selectedSymbol !== s.symbol) e.currentTarget.style.background = "var(--bg-card-hover)"; }}
                    onMouseLeave={(e) => { if (selectedSymbol !== s.symbol) e.currentTarget.style.background = "transparent"; }}>
                    <button onClick={(e) => { e.stopPropagation(); wl.toggle(s.symbol); }}
                      className="text-sm shrink-0" style={{ color: wl.has(s.symbol) ? "var(--yellow)" : "var(--text-muted)", opacity: wl.has(s.symbol) ? 1 : 0.4 }}
                      title={wl.has(s.symbol) ? "Remove from watchlist" : "Add to watchlist"}>
                      {wl.has(s.symbol) ? "\u2605" : "\u2606"}
                    </button>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-bold mono">{s.symbol}</span>
                        <SentimentDot changePct={s.changePct} />
                        {s.sector && <span className="text-[9px] px-1.5 py-0.5 rounded-full" style={{ background: "rgba(255,255,255,0.05)", color: "var(--text-muted)" }}>{s.sector}</span>}
                      </div>
                      {s.name && <p className="text-[10px] truncate" style={{ color: "var(--text-muted)" }}>{s.name}</p>}
                    </div>
                    <div className="text-right shrink-0">
                      {s.price != null && <p className="text-xs font-bold mono">${typeof s.price === "number" ? s.price.toFixed(2) : s.price}</p>}
                      {s.changePct != null && (
                        <p className="text-[10px] font-semibold mono" style={{ color: signColor(s.changePct) }}>
                          {s.changePct >= 0 ? "+" : ""}{(typeof s.changePct === "number" ? s.changePct : 0).toFixed(2)}%
                        </p>
                      )}
                    </div>
                  </div>
                  {selectedSymbol === s.symbol && (
                    <div className="px-4 py-3" style={{ background: "rgba(124,92,252,0.04)", borderBottom: "1px solid var(--border)" }}>
                      {briefLoading ? (
                        <div className="flex items-center gap-2 py-2"><Spinner size={14} /><span className="text-[11px]" style={{ color: "var(--text-muted)" }}>Loading briefing...</span></div>
                      ) : briefError ? (
                        <p className="text-[11px] py-1" style={{ color: "var(--red)" }}>{briefError}</p>
                      ) : briefing ? (
                        <div className="space-y-2">
                          <div className="text-[11px] leading-relaxed" style={{ color: "var(--text-secondary)" }}>{briefing.answer}</div>
                          {Array.isArray(briefing.sources) && briefing.sources.filter((src: any) => src?.uri).length > 0 && (
                            <div className="flex flex-wrap gap-2">
                              {briefing.sources.filter((src: any) => src?.uri).slice(0, 4).map((src: any, j: number) => (
                                <a key={j} href={src.uri} target="_blank" rel="noreferrer" className="text-[10px] underline" style={{ color: "var(--accent-light)" }}>{src.title || "Source"}</a>
                              ))}
                            </div>
                          )}
                          <div className="flex items-center gap-2 mt-1">
                            <p className="text-[9px]" style={{ color: "var(--text-muted)" }}>{briefing.mode === "search" ? "Live Google Search" : briefing.mode === "stored" ? "Stored data" : ""}</p>
                            {onBacktestSymbol && (
                              <button onClick={(e) => { e.stopPropagation(); onBacktestSymbol(selectedSymbol!); }}
                                className="btn-outline text-[9px] px-2 py-0.5 ml-auto">Backtest</button>
                            )}
                          </div>
                        </div>
                      ) : null}
                    </div>
                  )}
                </div>
              ))}
            </div>
            {hasMore && (
              <button onClick={loadMore} disabled={loading}
                className="w-full py-3 text-[11px] font-semibold transition-colors"
                style={{ color: "var(--accent-light)", background: "transparent" }}>
                {loading ? <Spinner size={12} /> : "Load more"}
              </button>
            )}
          </>
        )}
      </div>

      {/* News */}
      <div>
        <p className="text-sm font-bold mb-2">Latest News</p>
        {newsLoading ? (
          <div className="flex justify-center py-6"><Spinner size={16} /></div>
        ) : news.length === 0 ? (
          <div className="card text-center text-xs" style={{ color: "var(--text-muted)" }}>No news available</div>
        ) : (
          <div className="space-y-1.5">
            {news.map((n, i) => (
              <div key={i} className="card !py-3 !px-4 flex items-start gap-3">
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-semibold leading-snug" style={{ color: "var(--text)" }}>{n.title}</p>
                  <div className="flex items-center gap-2 mt-1">
                    {n.source && <span className="text-[9px]" style={{ color: "var(--text-muted)" }}>{n.source}</span>}
                    {n.publishedAt && <span className="text-[9px]" style={{ color: "var(--text-muted)" }}><TimeAgo date={n.publishedAt} /></span>}
                  </div>
                </div>
                {n.tickers?.length > 0 && (
                  <div className="flex gap-1 shrink-0 flex-wrap justify-end">
                    {(n.tickers as string[]).slice(0, 3).map((t: string) => (
                      <Badge key={t} tone="accent">{t}</Badge>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
