"use client";

import { useEffect, useState } from "react";
import { api, arr, dateTime, errMsg, horizonLabel, num, pct, usd } from "@/lib/engine";
import { Badge, Empty, muted, Note, rowBorder, Section, signColor, Spinner, Stat, Table, Td, Th } from "./ui";

interface Props { onNavigate?: (view: string) => void }

async function legacy(path: string) {
  const r = await fetch(path, { cache: "no-store" });
  return r.json();
}
const timeAgo = (d: string) => {
  const ms = Date.now() - Date.parse(d);
  if (!Number.isFinite(ms)) return "";
  const h = Math.floor(ms / 3600000);
  return h < 1 ? `${Math.max(1, Math.floor(ms / 60000))}m ago` : h < 24 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`;
};

export default function DashboardView({ onNavigate }: Props) {
  const [target, setTarget] = useState<any>(null);
  const [paper, setPaper] = useState<any>(null);
  const [status, setStatus] = useState<any>(null);
  const [summary, setSummary] = useState<any>(null);
  const [indicators, setIndicators] = useState<any[]>([]);
  const [news, setNews] = useState<any[]>([]);
  const [pending, setPending] = useState(0);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const load = async () => {
      const r = await Promise.allSettled([
        api("target/latest"), api("paper"), api("system/status"),
        legacy("/api/summary"), api("portfolio/track"), legacy("/api/news?limit=8"), legacy("/api/orders"),
      ]);
      if (r[0].status === "fulfilled") { setTarget(r[0].value && !r[0].value.empty ? r[0].value : null); setEngineError(null); } else setEngineError(errMsg(r[0].reason));
      if (r[1].status === "fulfilled") setPaper(r[1].value);
      if (r[2].status === "fulfilled") setStatus(r[2].value);
      if (r[3].status === "fulfilled") setSummary(r[3].value);
      if (r[4].status === "fulfilled") setIndicators(arr(r[4].value?.indicators));
      if (r[5].status === "fulfilled") setNews(arr(r[5].value?.items).slice(0, 8));
      if (r[6].status === "fulfilled") {
        let n = 0;
        for (const p of arr<any>(r[6].value?.plans)) n += arr<any>(p?.proposals).filter((o) => o?.status === "pending").length;
        setPending(n);
      }
      setLoading(false);
    };
    load();
    const t = setInterval(load, 120000);
    return () => clearInterval(t);
  }, []);

  const holdings = arr<any>(target?.holdings);
  const ex = target?.explain ?? {};
  const f = target?.forecast ?? {};
  const triggered = indicators.filter((i) => i?.triggered);
  const unknown = indicators.filter((i) => i?.source === "unavailable").length;
  const nav = paper?.state?.nav;
  const navRows = arr<any>(paper?.nav);
  const first = navRows.find((n) => typeof n?.nav === "number")?.nav;
  const paperRet = typeof nav === "number" && typeof first === "number" && first > 0 ? nav / first - 1 : null;
  const db = status?.db;

  return (
    <div className="space-y-6 fade-in">
      {db && !db.ready && <Note tone="warn">The database is not connected ({db.configured ? String(db.error ?? "unreachable") : "DATABASE_URL is not set on the backend"}), so the portfolio engine is switched off. Market alerts and news below still work.</Note>}
      {engineError && db?.ready !== false && <Note tone="warn">Portfolio engine: {engineError}</Note>}

      {/* Hero: current proposal */}
      <div className="card" style={{ background: "linear-gradient(135deg, var(--bg-card) 0%, rgba(124,92,252,0.05) 100%)" }}>
        {loading ? <div className="flex items-center gap-2 text-xs" style={muted}><Spinner /> Loading…</div> : target ? (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2">
              <p className="stat-label">Current proposal · #{target.id}</p>
              <p className="text-2xl font-extrabold tracking-tight">{ex?.strategy?.name ?? target.strategyKey}</p>
              <div className="flex items-center gap-2 flex-wrap mt-2">
                <Badge tone={target.status === "active" ? "green" : "yellow"}>{target.status === "active" ? "approved by you" : "awaiting your review"}</Badge>
                <Badge>risk {target.riskLevel}/10</Badge><Badge>horizon {horizonLabel(target.horizonDays)}</Badge><Badge>{dateTime(target.createdAt)}</Badge>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-5">
                <Stat label="Capital" value={usd(target.capitalUsd)} />
                <Stat label="Held-out return / yr" value={pct(target?.metrics?.test?.cagr)} color={signColor(target?.metrics?.test?.cagr)} hint="backtest, not a promise" />
                <Stat label="Held-out max drawdown" value={pct(target?.metrics?.test?.maxDrawdown)} color="var(--red)" />
                <Stat label={`Typical ${horizonLabel(f?.horizonDays ?? target.horizonDays)}`} value={pct(f?.p50, 1, true)} color={signColor(f?.p50)} hint={typeof f?.probLoss === "number" ? `chance of loss ${pct(f.probLoss, 0)}` : undefined} />
              </div>
              <button onClick={() => onNavigate?.("portfolio")} className="btn-primary mt-5">Review the proposal</button>
            </div>
            <div>
              <p className="stat-label mb-2">Top holdings</p>
              <Table>
                <tbody>{holdings.slice(0, 7).map((h) => <tr key={h.symbol} style={rowBorder}><Td mono color="var(--text)">{h.symbol}</Td><Td>{String(h.name ?? "").slice(0, 26)}</Td><Td right mono>{pct(h.weight)}</Td></tr>)}</tbody>
              </Table>
              {holdings.length > 7 && <p className="text-[11px] mt-1" style={muted}>+ {holdings.length - 7} more</p>}
            </div>
          </div>
        ) : (
          <div>
            <p className="stat-label">Current proposal</p>
            <p className="text-lg font-bold">No portfolio proposal yet</p>
            <p className="text-xs mt-1" style={muted}>Open the Portfolio tab and press “Find optimal portfolio”, or wait for tonight's automatic cycle.</p>
            <button onClick={() => onNavigate?.("portfolio")} className="btn-primary mt-4">Go to Portfolio</button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="card" style={{ padding: "16px 20px" }}><Stat label="Paper portfolio NAV" value={usd(nav)} hint={paperRet != null ? `${pct(paperRet, 2, true)} since start (simulation)` : "simulation — opens with the first cycle"} /></div>
        <div className="card" style={{ padding: "16px 20px" }}><Stat label="Market alerts" value={String(triggered.length)} color={triggered.length ? "var(--yellow)" : "var(--green)"} hint={unknown ? `${unknown} indicator(s) have no live data` : `${indicators.length} rules checked`} /></div>
        <div className="card" style={{ padding: "16px 20px" }}><Stat label="Orders awaiting review" value={String(pending)} color={pending ? "var(--yellow)" : undefined} hint="nothing is sent without approval" /></div>
        <div className="card" style={{ padding: "16px 20px" }}><Stat label="Latest stored price" value={<span className="text-base">{status?.counts?.last_price_date ? String(status.counts.last_price_date).slice(0, 10) : "—"}</span>} hint={status?.counts ? `${num(status.counts.assets, 0)} assets · ${num(status.counts.strategies, 0)} strategies` : undefined} /></div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Section title="Market alerts" subtitle="Rule-based macro checks. They inform you; they do not move the portfolio automatically.">
          {triggered.length ? (
            <div className="space-y-3">
              {triggered.map((i, k) => (
                <div key={k} className="rounded-lg p-3" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid var(--border)" }}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold">{i.name}</span>
                    <Badge tone={i.type === "buy_signal" ? "green" : i.type === "sell_signal" ? "red" : "neutral"}>{String(i.type ?? "").replace("_", " ")}</Badge>
                  </div>
                  <p className="text-[12px] mt-1 mono" style={muted}>Value {num(i.currentValue)} · trigger {i.condition} {num(i.triggerValue)} · source {i.source}</p>
                  {i.action && <p className="text-[12px] mt-1" style={{ color: "var(--text-secondary)" }}>Suggested: {i.action}</p>}
                </div>
              ))}
            </div>
          ) : <Empty>{loading ? "Loading…" : indicators.length ? "No alert is triggered right now." : "Indicators unavailable."}</Empty>}
        </Section>

        <Section title="Market summary">
          {summary ? (
            <>
              <div className="flex items-center gap-2 mb-2"><Badge tone={summary.sentiment === "bullish" ? "green" : summary.sentiment === "bearish" ? "red" : "neutral"}>{String(summary.sentiment ?? "neutral")}</Badge></div>
              <p className="text-xs leading-relaxed" style={{ color: "var(--text-secondary)" }}>{summary.recommendation}</p>
              <div className="space-y-2 mt-4">
                {news.map((n, i) => (
                  <a key={i} href={n.link} target="_blank" rel="noreferrer" className="block text-xs hover:underline" style={{ color: "var(--text-secondary)" }}>
                    {n.title} <span className="text-[11px]" style={muted}>· {n.source}{n.pubDate ? ` · ${timeAgo(n.pubDate)}` : ""}</span>
                  </a>
                ))}
                {!news.length && <p className="text-xs" style={muted}>No headlines available.</p>}
              </div>
            </>
          ) : <Empty>{loading ? "Loading…" : "Summary unavailable."}</Empty>}
        </Section>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          { label: "Strategy lab", sub: "Scenarios & backtests", v: "strategy" }, { label: "Research", sub: "Signals, news, Reddit", v: "research" },
          { label: "Learning", sub: "What the engine learned", v: "learning" }, { label: "Orders", sub: pending ? `${pending} awaiting review` : "Review & approve", v: "orders" },
        ].map((a) => (
          <button key={a.v} onClick={() => onNavigate?.(a.v)} className="card text-left hover:opacity-90" style={{ padding: "14px 18px" }}>
            <p className="text-sm font-semibold">{a.label}</p><p className="text-[12px]" style={muted}>{a.sub}</p>
          </button>
        ))}
      </div>
    </div>
  );
}
