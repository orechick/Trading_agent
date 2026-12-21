"use client";

import { useCallback, useEffect, useState } from "react";
import { api, pct, usd } from "@/lib/engine";
import { Spinner, EquityChart, signColor, PALETTE, Table, Th, Td, rowBorder, Badge } from "./ui";

function FlowTip({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative inline-block">
      <button onClick={() => setOpen(!open)} className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold"
        style={{ background: "var(--accent-glow)", color: "var(--accent-light)" }}>i</button>
      {open && (
        <div className="absolute left-0 top-7 z-30 px-3 py-2 rounded-lg text-[11px] leading-relaxed w-72 shadow-lg"
          style={{ background: "var(--bg-card)", border: "1px solid var(--border)", color: "var(--text-secondary)" }}>{text}
          <button onClick={() => setOpen(false)} className="block mt-1 text-[10px]" style={{ color: "var(--accent-light)" }}>Got it</button>
        </div>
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

export default function TrackView() {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [calibration, setCalibration] = useState<any>(null);
  const [calLoading, setCalLoading] = useState(false);
  const [news, setNews] = useState<any[]>([]);
  const [newsLoading, setNewsLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await api("paper")); } catch {}
    setLoading(false);
  }, []);

  const loadCalibration = useCallback(async () => {
    setCalLoading(true);
    try { setCalibration(await api("calibration/compare")); } catch {}
    setCalLoading(false);
  }, []);

  const loadNews = useCallback(async () => {
    setNewsLoading(true);
    try {
      const d = await api("market/news?limit=8");
      setNews(d?.articles ?? d?.items ?? (Array.isArray(d) ? d : []));
    } catch { setNews([]); }
    setNewsLoading(false);
  }, []);

  useEffect(() => { load(); loadCalibration(); loadNews(); }, [load, loadCalibration, loadNews]);

  if (loading) return <div className="flex justify-center py-20"><Spinner size={24} /></div>;

  if (!data || (!data.value && !(data.holdings ?? data.positions)?.length)) {
    return (
      <div className="text-center py-16 fade-in">
        <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" strokeWidth="1.2" strokeLinecap="round" opacity="0.3">
          <path d="M3 3v18h18M7 16l4-4 4 4 5-6" />
        </svg>
        <p className="text-xs mt-3" style={{ color: "var(--text-muted)" }}>No paper portfolio yet</p>
        <p className="text-[10px] mt-1" style={{ color: "var(--text-muted)" }}>Approve a portfolio to start tracking</p>
      </div>
    );
  }

  const holdings = (data.holdings ?? data.positions ?? []).sort((a: any, b: any) => (b.weight ?? b.value ?? 0) - (a.weight ?? a.value ?? 0));
  const eq = data.equityCurve ?? data.equity;
  const series = eq?.length ? [{ name: "Paper", color: "#10b981", points: eq.map((p: any) => ({ date: p.date ?? p.d, value: p.value ?? p.v ?? p.equity })) }] : [];
  const holdingTickers = new Set(holdings.map((h: any) => (h.symbol ?? h.ticker ?? "").toUpperCase()));
  const relevantNews = news.filter((n) => n.tickers?.some((t: string) => holdingTickers.has(t.toUpperCase())));

  return (
    <div className="space-y-4 fade-in">
      <div className="flex items-center gap-2">
        <span className="text-lg font-extrabold">Track</span>
        <FlowTip text="Your approved paper portfolio is tracked here. The system auto-calibrates daily and shows how the latest optimal differs from your current allocation." />
      </div>

      {/* Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {[
          { l: "Value", v: usd(data.value), c: "var(--text)" },
          { l: "P&L", v: `${(data.pnl ?? 0) >= 0 ? "+" : ""}${usd(data.pnl)}`, c: signColor(data.pnl) },
          { l: "Return", v: pct(data.pnlPct ?? data.returnPct ?? data.totalReturn, 2), c: signColor(data.pnlPct ?? data.returnPct) },
          { l: "Holdings", v: String(holdings.length), c: "var(--accent-light)" },
        ].map((s) => (
          <div key={s.l} className="card text-center !py-4">
            <p className="text-[9px] uppercase tracking-wider mb-1" style={{ color: "var(--text-muted)" }}>{s.l}</p>
            <p className="text-xl font-extrabold mono" style={{ color: s.c }}>{s.v}</p>
          </div>
        ))}
      </div>

      {series.length > 0 && (
        <div className="card">
          <EquityChart series={series} height={240} />
        </div>
      )}

      {/* Daily Calibration Comparison */}
      {calibration && !calLoading && (
        <div className="card">
          <div className="flex items-center gap-2 mb-3">
            <span className="text-sm font-bold">Daily Calibration</span>
            <span className="text-[9px] px-2 py-0.5 rounded-full" style={{ background: "var(--accent-glow)", color: "var(--accent-light)" }}>
              vs Optimal
            </span>
          </div>
          {calibration.deltas && Object.keys(calibration.deltas).length > 0 ? (
            <div className="space-y-1.5 max-h-[200px] overflow-y-auto">
              {Object.entries(calibration.deltas)
                .sort((a, b) => Math.abs(b[1] as number) - Math.abs(a[1] as number))
                .slice(0, 10)
                .map(([ticker, delta]) => {
                  const d = delta as number;
                  return (
                    <div key={ticker} className="flex items-center gap-2">
                      <span className="text-xs mono font-semibold w-16">{ticker}</span>
                      <div className="flex-1 h-1.5 rounded-full overflow-hidden" style={{ background: "rgba(255,255,255,0.05)" }}>
                        <div className="h-full rounded-full transition-all" style={{
                          width: `${Math.min(Math.abs(d) * 100 * 5, 100)}%`,
                          background: d > 0 ? "var(--green)" : "var(--red)",
                          marginLeft: d < 0 ? "auto" : undefined,
                        }} />
                      </div>
                      <span className="text-[10px] mono font-semibold w-14 text-right" style={{ color: d > 0 ? "var(--green)" : "var(--red)" }}>
                        {d > 0 ? "+" : ""}{(d * 100).toFixed(1)}%
                      </span>
                    </div>
                  );
                })}
            </div>
          ) : (
            <p className="text-[10px]" style={{ color: "var(--text-muted)" }}>Portfolio is optimally calibrated</p>
          )}
          {calibration.optimalMetrics && (
            <div className="flex gap-3 mt-3 pt-3 border-t" style={{ borderColor: "var(--border)" }}>
              <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>Optimal CAGR:</span>
              <span className="text-[10px] mono font-bold" style={{ color: signColor(calibration.optimalMetrics.cagr) }}>{pct(calibration.optimalMetrics.cagr)}</span>
              <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>Sharpe:</span>
              <span className="text-[10px] mono font-bold" style={{ color: "var(--accent-light)" }}>{typeof calibration.optimalMetrics.sharpe === "number" ? calibration.optimalMetrics.sharpe.toFixed(2) : "—"}</span>
            </div>
          )}
        </div>
      )}

      {/* Holdings */}
      {holdings.length > 0 && (
        <div className="card overflow-hidden">
          <Table>
            <thead>
              <tr style={rowBorder}>
                <Th>Symbol</Th>
                <Th right>Weight</Th>
                <Th right>Value</Th>
                <Th right>P&L</Th>
              </tr>
            </thead>
            <tbody>
              {holdings.map((h: any, i: number) => (
                <tr key={h.symbol ?? h.ticker} style={i < holdings.length - 1 ? rowBorder : {}}>
                  <Td>
                    <div className="flex items-center gap-2">
                      <div className="w-2 h-2 rounded-full shrink-0" style={{ background: PALETTE[i % PALETTE.length] }} />
                      <span className="font-semibold mono text-xs">{h.symbol ?? h.ticker}</span>
                    </div>
                  </Td>
                  <Td right mono>{pct(h.weight)}</Td>
                  <Td right mono>{usd(h.value)}</Td>
                  <Td right mono color={signColor(h.pnlPct ?? h.returnPct)}>{pct(h.pnlPct ?? h.returnPct, 1)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}

      {/* Related News */}
      {relevantNews.length > 0 && (
        <div>
          <p className="text-sm font-bold mb-2">Related News</p>
          <div className="space-y-1.5">
            {relevantNews.map((n, i) => (
              <div key={i} className="card !py-3 !px-4 flex items-start gap-3">
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-semibold leading-snug">{n.title}</p>
                  <div className="flex items-center gap-2 mt-1">
                    {n.source && <span className="text-[9px]" style={{ color: "var(--text-muted)" }}>{n.source}</span>}
                    {n.publishedAt && <span className="text-[9px]" style={{ color: "var(--text-muted)" }}><TimeAgo date={n.publishedAt} /></span>}
                  </div>
                </div>
                <div className="flex gap-1 shrink-0 flex-wrap justify-end">
                  {(n.tickers as string[]).filter((t: string) => holdingTickers.has(t.toUpperCase())).slice(0, 3).map((t: string) => (
                    <Badge key={t} tone="accent">{t}</Badge>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {data.lastUpdate && (
        <p className="text-[10px] text-center" style={{ color: "var(--text-muted)" }}>
          Updated {new Date(data.lastUpdate).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}
        </p>
      )}
    </div>
  );
}
