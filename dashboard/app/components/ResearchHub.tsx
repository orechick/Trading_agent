"use client";

import { useState, useEffect, useCallback } from "react";
import TradingViewWidget from "./TradingViewWidget";
import SignalsPanel from "./SignalsPanel";
import SymbolBrief from "./SymbolBrief";

const QUICK_SYMBOLS = ["SPY", "QQQ", "AAPL", "NVDA", "TA35"];

interface ResearchHubProps {
  tier: string;
  onTierChange: (t: string) => void;
}

interface ResearchItem {
  title: string;
  link?: string;
  snippet?: string;
  source: string;
  category?: string;
  pubDate?: string;
  relevanceScore?: number;
  sentiment?: string;
  subreddit?: string;
  upvotes?: number;
  publisher?: string;
  arxivCategory?: string;
}

const CATEGORIES = ["All", "News", "Reddit", "Papers", "Macro"] as const;
type Category = (typeof CATEGORIES)[number];

const CATEGORY_MAP: Record<Category, string> = {
  All: "",
  News: "news",
  Reddit: "reddit",
  Papers: "papers",
  Macro: "macro",
};

const SOURCE_COLORS: Record<string, string> = {
  reddit: "var(--yellow)",
  arxiv: "var(--cyan)",
  news: "var(--green)",
  cnbc: "var(--green)",
  bloomberg: "var(--accent)",
  marketwatch: "var(--green)",
  ft: "var(--red)",
  seekingalpha: "var(--yellow)",
  macro: "var(--accent-light)",
};

function timeAgo(dateStr?: string): string {
  if (!dateStr) return "";
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function sourceColor(source: string): string {
  const key = source.toLowerCase().replace(/[^a-z]/g, "");
  for (const [k, v] of Object.entries(SOURCE_COLORS)) {
    if (key.includes(k)) return v;
  }
  return "var(--text-muted)";
}

function sentimentIcon(s?: string): string {
  if (!s) return "";
  if (s === "bullish" || s === "positive") return "▲";
  if (s === "bearish" || s === "negative") return "▼";
  return "●";
}

function sentimentColor(s?: string): string {
  if (!s) return "var(--text-muted)";
  if (s === "bullish" || s === "positive") return "var(--green)";
  if (s === "bearish" || s === "negative") return "var(--red)";
  return "var(--yellow)";
}

export default function ResearchHub(_props: Partial<ResearchHubProps> = {}) {
  const [items, setItems] = useState<ResearchItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [category, setCategory] = useState<Category>("All");
  const [search, setSearch] = useState("");
  const [aiAnalysis, setAiAnalysis] = useState<string | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [chartSymbol, setChartSymbol] = useState("SPY");
  const [symbolInput, setSymbolInput] = useState("");

  const fetchResearch = useCallback(async (cat: Category, q: string) => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (CATEGORY_MAP[cat]) params.set("category", CATEGORY_MAP[cat]);
      if (q.trim()) params.set("q", q.trim());
      const qs = params.toString() ? `?${params}` : "";
      const res = await fetch(`/api/research${qs}`);
      const data = await res.json();
      if (data.error && (!data.items || data.items.length === 0)) {
        setError(data.error);
        setItems([]);
      } else {
        setItems(data.items || []);
      }
    } catch {
      setError("Failed to load research feed");
      setItems([]);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchResearch(category, search);
  }, [category, fetchResearch]);

  const handleSearch = () => {
    fetchResearch(category, search);
  };

  const requestAI = async () => {
    setAiLoading(true);
    setAiAnalysis(null);
    try {
      const res = await fetch("/api/llm?action=insight", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          portfolioSummary: "See the current proposal on the Portfolio tab.",
          indicators: "",
          news: items.slice(0, 5).map((i) => i.title).join("; "),
        }),
      });
      const data = await res.json();
      setAiAnalysis(data.analysis || data.insight || data.text || JSON.stringify(data));
    } catch {
      setAiAnalysis("Failed to get AI analysis. Ensure ANTHROPIC_API_KEY is set.");
    }
    setAiLoading(false);
  };

  return (
    <div className="fade-in">
      <div className="mb-6"><SignalsPanel /></div>
      <div className="mb-6"><SymbolBrief /></div>
      {/* Filter Bar */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3 mb-6">
        <div className="flex gap-1.5 flex-wrap">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              onClick={() => setCategory(cat)}
              className="rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all duration-200"
              style={{
                background: category === cat ? "var(--accent)" : "var(--bg-card)",
                color: category === cat ? "#fff" : "var(--text-secondary)",
                border: `1px solid ${category === cat ? "var(--accent)" : "var(--border)"}`,
              }}
            >
              {cat}
            </button>
          ))}
        </div>
        <div className="flex gap-2 flex-1 w-full sm:w-auto">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleSearch()}
            placeholder="Search research..."
            className="flex-1 rounded-xl px-3.5 py-2 text-sm"
            style={{
              background: "var(--bg-card)",
              border: "1px solid var(--border)",
              color: "var(--text)",
              outline: "none",
            }}
          />
          <button onClick={handleSearch} className="btn-primary text-xs px-3">
            Search
          </button>
        </div>
      </div>

      {/* Main Layout: Feed + Sidebar */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Research Feed */}
        <div className="lg:col-span-2 space-y-3">
          {loading ? (
            <div className="flex flex-col gap-3">
              {[1, 2, 3, 4, 5].map((i) => (
                <div
                  key={i}
                  className="card animate-pulse"
                  style={{ height: 100 }}
                />
              ))}
            </div>
          ) : error ? (
            <div className="card text-center py-10">
              <p style={{ color: "var(--text-muted)" }}>{error}</p>
              <button
                onClick={() => fetchResearch(category, search)}
                className="btn-outline mt-3 text-xs"
              >
                Retry
              </button>
            </div>
          ) : items.length === 0 ? (
            <div className="card text-center py-10">
              <p style={{ color: "var(--text-muted)" }}>
                No research items found. Backend may not be connected.
              </p>
            </div>
          ) : (
            items.map((item, idx) => (
              <a
                key={idx}
                href={item.link || "#"}
                target="_blank"
                rel="noopener noreferrer"
                className="card block"
                style={{ textDecoration: "none" }}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1.5 flex-wrap">
                      <span
                        className="badge text-[10px]"
                        style={{
                          background: `${sourceColor(item.source)}18`,
                          color: sourceColor(item.source),
                        }}
                      >
                        {item.source}
                      </span>
                      {item.subreddit && (
                        <span className="badge-neutral text-[10px]">
                          r/{item.subreddit}
                        </span>
                      )}
                      {item.arxivCategory && (
                        <span className="badge-neutral text-[10px]">
                          {item.arxivCategory}
                        </span>
                      )}
                      {item.publisher && (
                        <span
                          className="text-[10px]"
                          style={{ color: "var(--text-muted)" }}
                        >
                          {item.publisher}
                        </span>
                      )}
                      {item.pubDate && (
                        <span
                          className="text-[10px]"
                          style={{ color: "var(--text-muted)" }}
                        >
                          {timeAgo(item.pubDate)}
                        </span>
                      )}
                    </div>
                    <h3
                      className="text-sm font-semibold leading-snug mb-1"
                      style={{ color: "var(--text)" }}
                    >
                      {item.title}
                    </h3>
                    {item.snippet && (
                      <p
                        className="text-xs leading-relaxed line-clamp-2"
                        style={{ color: "var(--text-secondary)" }}
                      >
                        {item.snippet}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-col items-end gap-1.5 shrink-0">
                    {item.sentiment && (
                      <span
                        className="text-xs font-semibold"
                        style={{ color: sentimentColor(item.sentiment) }}
                      >
                        {sentimentIcon(item.sentiment)}
                      </span>
                    )}
                    {item.relevanceScore != null && (
                      <div className="flex gap-0.5">
                        {Array.from({ length: 10 }).map((_, i) => (
                          <span
                            key={i}
                            className="inline-block w-1 h-1 rounded-full"
                            style={{
                              background:
                                i < (item.relevanceScore ?? 0)
                                  ? "var(--accent)"
                                  : "var(--border)",
                            }}
                          />
                        ))}
                      </div>
                    )}
                    {item.upvotes != null && (
                      <span
                        className="text-[10px] mono"
                        style={{ color: "var(--text-muted)" }}
                      >
                        {item.upvotes}pts
                      </span>
                    )}
                  </div>
                </div>
              </a>
            ))
          )}
        </div>

        {/* Right Sidebar */}
        <div className="space-y-6">
          {/* TradingView Chart */}
          <div className="card p-0 overflow-hidden">
            <div
              className="px-4 py-3 flex items-center justify-between gap-2"
              style={{ borderBottom: "1px solid var(--border)" }}
            >
              <span
                className="text-xs font-semibold uppercase tracking-widest"
                style={{ color: "var(--text-muted)" }}
              >
                {chartSymbol} Chart
              </span>
            </div>

            {/* Symbol switcher */}
            <div
              className="px-3 py-2.5 flex items-center gap-1.5 flex-wrap"
              style={{ borderBottom: "1px solid var(--border)" }}
            >
              {QUICK_SYMBOLS.map((s) => (
                <button
                  key={s}
                  onClick={() => setChartSymbol(s)}
                  className="rounded-md px-2 py-1 text-[10px] font-bold transition-all"
                  style={{
                    background:
                      chartSymbol === s ? "var(--accent)" : "var(--bg-subtle)",
                    color: chartSymbol === s ? "#fff" : "var(--text-secondary)",
                    border: `1px solid ${chartSymbol === s ? "var(--accent)" : "var(--border)"}`,
                  }}
                >
                  {s}
                </button>
              ))}
              <input
                type="text"
                value={symbolInput}
                onChange={(e) => setSymbolInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && symbolInput.trim()) {
                    setChartSymbol(symbolInput.trim().toUpperCase());
                    setSymbolInput("");
                  }
                }}
                placeholder="Symbol…"
                className="flex-1 min-w-[70px] rounded-md px-2 py-1 text-[10px] mono"
                style={{
                  background: "var(--bg-subtle)",
                  border: "1px solid var(--border)",
                  color: "var(--text)",
                  outline: "none",
                }}
              />
            </div>

            {/* Mini overview */}
            <div style={{ borderBottom: "1px solid var(--border)" }}>
              <TradingViewWidget
                symbol={chartSymbol}
                type="mini-chart"
                height={120}
              />
            </div>

            {/* Advanced chart */}
            <TradingViewWidget
              symbol={chartSymbol}
              type="advanced-chart"
              height={360}
            />
          </div>

          {/* Technical Analysis Gauge */}
          <div className="card p-0 overflow-hidden">
            <div
              className="px-4 py-3 text-xs font-semibold uppercase tracking-widest"
              style={{
                color: "var(--text-muted)",
                borderBottom: "1px solid var(--border)",
              }}
            >
              Technical Rating — {chartSymbol}
            </div>
            <TradingViewWidget
              symbol={chartSymbol}
              type="technical-analysis"
              height={400}
            />
          </div>

          {/* AI Analysis Panel */}
          <div className="card">
            <button
              onClick={() => setAiOpen(!aiOpen)}
              className="w-full flex items-center justify-between text-left"
            >
              <span
                className="text-xs font-semibold uppercase tracking-widest"
                style={{ color: "var(--text-muted)" }}
              >
                AI Market Analysis
              </span>
              <span
                className="text-xs"
                style={{
                  color: "var(--text-muted)",
                  transform: aiOpen ? "rotate(180deg)" : "rotate(0deg)",
                  transition: "transform 0.2s",
                  display: "inline-block",
                }}
              >
                &#9660;
              </span>
            </button>

            {aiOpen && (
              <div className="mt-4 space-y-3 fade-in">
                <button
                  onClick={requestAI}
                  disabled={aiLoading}
                  className="btn-primary w-full text-xs flex items-center justify-center gap-2"
                >
                  {aiLoading && (
                    <span
                      className="spinner"
                      style={{ width: 14, height: 14 }}
                    />
                  )}
                  {aiLoading ? "Analyzing..." : "Get AI Analysis"}
                </button>

                {aiAnalysis && (
                  <div
                    className="rounded-xl p-4 text-xs leading-relaxed"
                    style={{
                      background: "var(--bg-subtle)",
                      border: "1px solid var(--border)",
                      color: "var(--text-secondary)",
                      whiteSpace: "pre-wrap",
                    }}
                  >
                    {aiAnalysis}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
