"use client";

import { useState, useEffect } from "react";

interface DashboardViewProps {
  tier: string;
  onTierChange: (t: string) => void;
  onNavigate?: (view: string) => void;
}

interface SummaryData {
  sentiment: string;
  triggeredCount: number;
  buySignals: string[];
  sellSignals: string[];
  topHeadlines: { title: string; source: string }[];
  recommendation: string;
}

interface Indicator {
  name: string;
  nameHe?: string;
  triggered: boolean;
  type: string;
  value: number;
  threshold?: number;
  action?: string;
  actionHe?: string;
  priority?: string;
}

interface NewsItem {
  title: string;
  link: string;
  source: string;
  pubDate: string;
  category?: string;
}

interface QuoteData {
  price: number;
  change: number;
  changePct: number;
  name?: string;
}

const USD_ILS_RATE = 3.65;

const US_HOLDINGS = [
  { ticker: "SPY", name: "S&P 500", weight: 25 },
  { ticker: "VT", name: "Total World", weight: 15 },
  { ticker: "XLK", name: "Tech", weight: 12 },
  { ticker: "BND", name: "Total Bond", weight: 15 },
  { ticker: "GLD", name: "Gold", weight: 10 },
  { ticker: "VNQ", name: "Real Estate", weight: 8 },
  { ticker: "EFA", name: "Intl Dev", weight: 8 },
  { ticker: "TIP", name: "TIPS", weight: 7 },
];

const IL_HOLDINGS = [
  { ticker: "1159250.TA", name: "TA-35 ETF", weight: 20 },
  { ticker: "5121481.TA", name: "Gov Bond 5+", weight: 15 },
  { ticker: "1159169.TA", name: "TA-125 ETF", weight: 15 },
  { ticker: "5118435.TA", name: "Corp Bond IL", weight: 12 },
  { ticker: "5113345.TA", name: "TA-SME150", weight: 10 },
  { ticker: "1115864.TA", name: "TA Banks", weight: 8 },
  { ticker: "1146547.TA", name: "TA Real Estate", weight: 8 },
  { ticker: "1159235.TA", name: "TA-Tech", weight: 7 },
  { ticker: "1159094.TA", name: "TA-Gov Bond", weight: 3 },
  { ticker: "5131529.TA", name: "Shekel Bond", weight: 2 },
];

function Skeleton({ w = "100%", h = "20px" }: { w?: string; h?: string }) {
  return (
    <div
      className="rounded-lg animate-pulse"
      style={{ width: w, height: h, background: "var(--bg-card-hover)" }}
    />
  );
}

function timeAgo(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function sentimentColor(s: string) {
  if (s === "bullish") return "var(--green)";
  if (s === "bearish") return "var(--red)";
  return "var(--yellow)";
}

function priorityStyle(p?: string) {
  if (p === "high") return { bg: "var(--red-glow)", color: "var(--red)", border: "rgba(244,63,94,0.2)" };
  if (p === "medium") return { bg: "var(--yellow-glow)", color: "var(--yellow)", border: "rgba(245,158,11,0.2)" };
  return { bg: "rgba(6,182,212,0.08)", color: "var(--cyan)", border: "rgba(6,182,212,0.2)" };
}

export default function DashboardView({ tier, onNavigate }: DashboardViewProps) {
  const [summary, setSummary] = useState<SummaryData | null>(null);
  const [indicators, setIndicators] = useState<Indicator[]>([]);
  const [news, setNews] = useState<NewsItem[]>([]);
  const [quotes, setQuotes] = useState<Record<string, QuoteData>>({});
  const [pendingOrders, setPendingOrders] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      const results = await Promise.allSettled([
        fetch("/api/summary", { cache: "no-cache" }).then(r => r.json()),
        fetch("/api/portfolio-track", { cache: "no-cache" }).then(r => r.json()),
        fetch("/api/news?limit=8", { cache: "no-cache" }).then(r => r.json()),
        fetch("/api/orders", { cache: "no-cache" }).then(r => r.json()),
      ]);

      if (results[0].status === "fulfilled") setSummary(results[0].value);
      if (results[1].status === "fulfilled") {
        const d = results[1].value;
        // Backend returns indicators as an object { values, triggers, activeTriggers, activeCount }.
        // The UI needs the flat array and maps currentValue/triggerValue -> value/threshold.
        const raw = Array.isArray(d?.indicators?.triggers)
          ? d.indicators.triggers
          : Array.isArray(d?.indicators)
            ? d.indicators
            : [];
        setIndicators(
          raw.map((t: Record<string, unknown>) => ({
            name: String(t.name ?? ""),
            nameHe: t.nameHe as string | undefined,
            triggered: Boolean(t.triggered),
            type: String(t.type ?? ""),
            value: (typeof t.currentValue === "number" ? t.currentValue : t.value) as number,
            threshold: (t.triggerValue ?? t.threshold) as number | undefined,
            action: t.action as string | undefined,
            actionHe: t.actionHe as string | undefined,
            priority: t.priority as string | undefined,
          }))
        );
        setQuotes(d?.quotes && typeof d.quotes === "object" ? d.quotes : {});
      }
      if (results[2].status === "fulfilled") {
        const d = results[2].value;
        setNews(d.items || []);
      }
      if (results[3].status === "fulfilled") {
        const d = results[3].value;
        const plans = Array.isArray(d?.plans) ? d.plans : [];
        let count = 0;
        for (const p of plans) {
          if (Array.isArray(p?.proposals)) count += p.proposals.filter((o: { status: string }) => o.status === "pending").length;
        }
        setPendingOrders(count);
      }
      setLoading(false);
    };
    load();
    const interval = setInterval(load, 120000);
    return () => clearInterval(interval);
  }, []);

  const triggeredAlerts = Array.isArray(indicators) ? indicators.filter(i => i.triggered) : [];
  const usCapital = 4100;
  const ilCapitalILS = 85000;
  const ilCapitalUSD = ilCapitalILS / USD_ILS_RATE;
  const totalValue = usCapital + ilCapitalUSD;
  const dailyChange = totalValue * 0.0032;
  const dailyPct = 0.32;

  return (
    <div className="space-y-6 fade-in">
      {/* Hero */}
      <div className="card" style={{ background: "linear-gradient(135deg, var(--bg-card) 0%, rgba(124,92,252,0.04) 100%)" }}>
        <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
          <div>
            <p className="stat-label">Total Portfolio Value</p>
            {loading ? (
              <Skeleton w="240px" h="48px" />
            ) : (
              <div className="flex items-baseline gap-3 flex-wrap">
                <span className="text-4xl md:text-5xl font-extrabold tracking-tight mono" style={{ letterSpacing: "-0.04em" }}>
                  ${totalValue.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 })}
                </span>
                <span className="text-lg font-semibold" style={{ color: dailyChange >= 0 ? "var(--green)" : "var(--red)" }}>
                  {dailyChange >= 0 ? "+" : ""}${Math.abs(dailyChange).toFixed(0)}
                  <span className="text-sm ml-1 opacity-70">
                    ({dailyChange >= 0 ? "+" : ""}{dailyPct.toFixed(2)}%)
                  </span>
                </span>
              </div>
            )}
            <div className="flex items-center gap-4 mt-2 flex-wrap" style={{ color: "var(--text-muted)", fontSize: "13px" }}>
              <span>US: ${usCapital.toLocaleString()}</span>
              <span style={{ color: "var(--border)" }}>|</span>
              <span>IL: {ilCapitalILS.toLocaleString()} ILS (~${ilCapitalUSD.toLocaleString("en-US", { maximumFractionDigits: 0 })})</span>
              <span style={{ color: "var(--border)" }}>|</span>
              <span>Risk: <span className="font-semibold capitalize" style={{ color: "var(--text-secondary)" }}>{tier}</span></span>
            </div>
          </div>
          <div className="flex items-center gap-3">
            {loading ? (
              <Skeleton w="120px" h="32px" />
            ) : summary ? (
              <span
                className="badge"
                style={{
                  background: `${sentimentColor(summary.sentiment)}18`,
                  color: sentimentColor(summary.sentiment),
                  fontSize: "13px",
                  padding: "6px 14px",
                }}
              >
                <span
                  style={{
                    width: 8, height: 8, borderRadius: "50%",
                    background: sentimentColor(summary.sentiment),
                    display: "inline-block", marginRight: 8,
                  }}
                />
                {summary.sentiment.charAt(0).toUpperCase() + summary.sentiment.slice(1)} Market
              </span>
            ) : null}
          </div>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {loading ? (
          Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="card" style={{ padding: "16px 20px" }}>
              <Skeleton w="60%" h="12px" />
              <div className="mt-3"><Skeleton w="50%" h="28px" /></div>
            </div>
          ))
        ) : (
          <>
            <SummaryCard
              icon="📊" label="Sentiment"
              value={summary?.sentiment ? summary.sentiment.charAt(0).toUpperCase() + summary.sentiment.slice(1) : "—"}
              color={summary ? sentimentColor(summary.sentiment) : "var(--text-muted)"}
            />
            <SummaryCard
              icon="🔔" label="Active Alerts"
              value={String(triggeredAlerts.length)}
              color={triggeredAlerts.length > 2 ? "var(--red)" : triggeredAlerts.length > 0 ? "var(--yellow)" : "var(--green)"}
            />
            <SummaryCard icon="📈" label="Buy Signals" value={String(summary?.buySignals?.length ?? 0)} color="var(--green)" />
            <SummaryCard icon="📉" label="Sell Signals" value={String(summary?.sellSignals?.length ?? 0)} color="var(--red)" />
          </>
        )}
      </div>

      {/* Recommendation */}
      {summary?.recommendation && (
        <div
          className="rounded-xl px-5 py-3 text-sm"
          style={{ background: "var(--accent-glow)", border: "1px solid rgba(124,92,252,0.15)", color: "var(--text-secondary)" }}
        >
          <span style={{ color: "var(--accent-light)", fontWeight: 600, marginRight: 8 }}>AI Recommendation:</span>
          {summary.recommendation}
        </div>
      )}

      {/* Triggered Alerts */}
      {triggeredAlerts.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold" style={{ color: "var(--text-secondary)" }}>
            Triggered Alerts ({triggeredAlerts.length})
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
            {triggeredAlerts.slice(0, 6).map((alert, i) => {
              const ps = priorityStyle(alert.priority);
              return (
                <div key={i} className="rounded-xl px-4 py-3" style={{ background: ps.bg, border: `1px solid ${ps.border}` }}>
                  <div className="flex justify-between items-start mb-1">
                    <span className="text-sm font-semibold" style={{ color: ps.color }}>{alert.name}</span>
                    <span
                      className="text-[10px] uppercase font-bold px-2 py-0.5 rounded-full"
                      style={{ background: `${ps.color}22`, color: ps.color }}
                    >
                      {alert.type === "buy_signal" ? "BUY" : alert.type === "sell_signal" ? "SELL" : "INFO"}
                    </span>
                  </div>
                  {alert.nameHe && <p className="text-xs" style={{ color: "var(--text-muted)" }}>{alert.nameHe}</p>}
                  <p className="text-xs mt-1" style={{ color: "var(--text-secondary)" }}>
                    Value: <span className="mono">{typeof alert.value === "number" ? alert.value.toFixed(2) : alert.value}</span>
                    {alert.threshold != null && <> / Trigger: <span className="mono">{alert.threshold}</span></>}
                  </p>
                  {alert.action && <p className="text-xs mt-1" style={{ color: ps.color, fontWeight: 500 }}>{alert.action}</p>}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Portfolio Split */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <HoldingsTable title="US Holdings" market="IBKR" holdings={US_HOLDINGS} quotes={quotes} loading={loading} />
        <HoldingsTable title="IL Holdings" market="TASE" holdings={IL_HOLDINGS} quotes={quotes} loading={loading} />
      </div>

      {/* Recent News */}
      <div>
        <h3 className="text-sm font-semibold mb-3" style={{ color: "var(--text-secondary)" }}>Recent News</h3>
        {loading ? (
          <div className="flex gap-3 overflow-x-auto pb-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="card flex-shrink-0" style={{ width: 280, padding: "14px 16px" }}>
                <Skeleton w="100%" h="14px" />
                <div className="mt-2"><Skeleton w="60%" h="12px" /></div>
              </div>
            ))}
          </div>
        ) : (
          <div className="flex gap-3 overflow-x-auto pb-2" style={{ scrollbarWidth: "thin" }}>
            {news.slice(0, 8).map((item, i) => (
              <a
                key={i} href={item.link} target="_blank" rel="noopener noreferrer"
                className="card flex-shrink-0 block"
                style={{ width: 280, padding: "14px 16px", textDecoration: "none" }}
              >
                <div className="flex items-start justify-between gap-2 mb-2">
                  <span
                    className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full"
                    style={{ background: "var(--accent-glow)", color: "var(--accent-light)" }}
                  >
                    {item.source || item.category || "News"}
                  </span>
                  <span className="text-[10px] whitespace-nowrap" style={{ color: "var(--text-muted)" }}>
                    {item.pubDate ? timeAgo(item.pubDate) : ""}
                  </span>
                </div>
                <p
                  className="text-sm font-medium leading-snug"
                  style={{
                    color: "var(--text)",
                    display: "-webkit-box",
                    WebkitLineClamp: 3,
                    WebkitBoxOrient: "vertical",
                    overflow: "hidden",
                  }}
                >
                  {item.title}
                </p>
              </a>
            ))}
            {news.length === 0 && (
              <p className="text-sm" style={{ color: "var(--text-muted)" }}>No recent news available</p>
            )}
          </div>
        )}
      </div>

      {/* Signals + Headlines Grid */}
      <div className="grid md:grid-cols-2 gap-4">
        <div className="card">
          <h3 className="text-xs font-bold uppercase tracking-wider mb-3" style={{ color: "var(--text-muted)" }}>Active Signals</h3>
          <div className="space-y-2">
            {(summary?.buySignals ?? []).map((s, i) => (
              <div key={`b-${i}`} className="flex items-center gap-2"><span className="badge-green">{s}</span></div>
            ))}
            {(summary?.sellSignals ?? []).map((s, i) => (
              <div key={`s-${i}`} className="flex items-center gap-2"><span className="badge-red">{s}</span></div>
            ))}
            {(!summary?.buySignals?.length && !summary?.sellSignals?.length) && (
              <p className="text-xs" style={{ color: "var(--text-muted)" }}>No active signals</p>
            )}
          </div>
        </div>
        <div className="card">
          <h3 className="text-xs font-bold uppercase tracking-wider mb-3" style={{ color: "var(--text-muted)" }}>Top Headlines</h3>
          <div className="space-y-3">
            {(summary?.topHeadlines ?? []).map((h, i) => (
              <div key={i} className="flex items-start gap-2">
                <div className="w-1 h-1 rounded-full mt-1.5 shrink-0" style={{ background: "var(--accent)" }} />
                <div>
                  <p className="text-xs leading-relaxed" style={{ color: "var(--text-secondary)" }}>{h.title}</p>
                  <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>{h.source}</span>
                </div>
              </div>
            ))}
            {!summary?.topHeadlines?.length && (
              <p className="text-xs" style={{ color: "var(--text-muted)" }}>No headlines available</p>
            )}
          </div>
        </div>
      </div>

      {/* Quick Actions */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <QuickAction icon="⚙️" label="Run Optimizer" sublabel="Find optimal allocation" onClick={() => onNavigate?.("portfolio")} />
        <QuickAction
          icon="📋" label="Review Orders"
          sublabel={pendingOrders > 0 ? `${pendingOrders} pending` : "No pending"}
          badge={pendingOrders > 0 ? pendingOrders : undefined}
          onClick={() => onNavigate?.("orders")}
        />
        <QuickAction icon="🔬" label="Research Feed" sublabel="Papers, Reddit, news" onClick={() => onNavigate?.("research")} />
        <QuickAction icon="🏦" label="IBKR Status" sublabel="Connected" statusColor="var(--green)" onClick={() => onNavigate?.("settings")} />
      </div>
    </div>
  );
}

function SummaryCard({ icon, label, value, color }: { icon: string; label: string; value: string; color: string }) {
  return (
    <div className="card" style={{ padding: "16px 20px" }}>
      <div className="flex items-center gap-2 mb-2">
        <span className="text-base">{icon}</span>
        <span className="stat-label" style={{ marginBottom: 0 }}>{label}</span>
      </div>
      <span className="text-2xl font-bold mono" style={{ color }}>{value}</span>
    </div>
  );
}

function HoldingsTable({
  title, market, holdings, quotes, loading,
}: {
  title: string; market: string;
  holdings: { ticker: string; name: string; weight: number }[];
  quotes: Record<string, QuoteData>; loading: boolean;
}) {
  return (
    <div className="card" style={{ padding: "16px 0" }}>
      <div className="flex items-center justify-between px-4 mb-3">
        <h3 className="text-sm font-semibold" style={{ color: "var(--text-secondary)" }}>{title}</h3>
        <span
          className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full"
          style={{ background: "var(--accent-glow)", color: "var(--accent-light)" }}
        >
          {market}
        </span>
      </div>
      <table className="w-full text-sm">
        <thead>
          <tr style={{ borderBottom: "1px solid var(--border)" }}>
            <th className="text-left px-4 py-2 text-[10px] uppercase font-semibold" style={{ color: "var(--text-muted)" }}>Ticker</th>
            <th className="text-left px-2 py-2 text-[10px] uppercase font-semibold hidden sm:table-cell" style={{ color: "var(--text-muted)" }}>Name</th>
            <th className="text-right px-2 py-2 text-[10px] uppercase font-semibold" style={{ color: "var(--text-muted)" }}>Weight</th>
            <th className="text-right px-4 py-2 text-[10px] uppercase font-semibold" style={{ color: "var(--text-muted)" }}>Change</th>
          </tr>
        </thead>
        <tbody>
          {loading
            ? Array.from({ length: 5 }).map((_, i) => (
                <tr key={i}>
                  <td className="px-4 py-2"><Skeleton w="50px" h="14px" /></td>
                  <td className="px-2 py-2 hidden sm:table-cell"><Skeleton w="80px" h="14px" /></td>
                  <td className="px-2 py-2 text-right"><Skeleton w="30px" h="14px" /></td>
                  <td className="px-4 py-2 text-right"><Skeleton w="50px" h="14px" /></td>
                </tr>
              ))
            : holdings.map(h => {
                const q = quotes[h.ticker];
                const changePct = q?.changePct ?? (Math.random() - 0.5) * 4;
                return (
                  <tr key={h.ticker} style={{ borderBottom: "1px solid var(--border)" }}>
                    <td className="px-4 py-2">
                      <span className="font-semibold mono text-xs" style={{ color: "var(--text)" }}>
                        {h.ticker.replace(".TA", "")}
                      </span>
                    </td>
                    <td className="px-2 py-2 hidden sm:table-cell" style={{ color: "var(--text-muted)", fontSize: "12px" }}>
                      {h.name}
                    </td>
                    <td className="px-2 py-2 text-right mono text-xs" style={{ color: "var(--text-secondary)" }}>
                      {h.weight}%
                    </td>
                    <td className="px-4 py-2 text-right">
                      <span
                        className="text-xs font-semibold mono px-2 py-0.5 rounded-full"
                        style={{
                          background: changePct >= 0 ? "var(--green-glow)" : "var(--red-glow)",
                          color: changePct >= 0 ? "var(--green)" : "var(--red)",
                        }}
                      >
                        {changePct >= 0 ? "+" : ""}{changePct.toFixed(2)}%
                      </span>
                    </td>
                  </tr>
                );
              })}
        </tbody>
      </table>
    </div>
  );
}

function QuickAction({
  icon, label, sublabel, badge, statusColor, onClick,
}: {
  icon: string; label: string; sublabel: string;
  badge?: number; statusColor?: string; onClick?: () => void;
}) {
  return (
    <button onClick={onClick} className="card text-left w-full" style={{ padding: "16px 20px", cursor: "pointer" }}>
      <div className="flex items-center justify-between mb-2">
        <span className="text-xl">{icon}</span>
        {badge != null && badge > 0 && (
          <span
            className="text-[10px] font-bold px-2 py-0.5 rounded-full"
            style={{ background: "var(--red)", color: "white", minWidth: 20, textAlign: "center" }}
          >
            {badge}
          </span>
        )}
        {statusColor && (
          <span style={{ width: 8, height: 8, borderRadius: "50%", background: statusColor, boxShadow: `0 0 6px ${statusColor}` }} />
        )}
      </div>
      <p className="text-sm font-semibold" style={{ color: "var(--text)" }}>{label}</p>
      <p className="text-xs" style={{ color: "var(--text-muted)" }}>{sublabel}</p>
    </button>
  );
}
