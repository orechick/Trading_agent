"use client";

import { useCallback, useEffect, useState } from "react";
import { api, pct, usd } from "@/lib/engine";
import { Spinner, EquityChart, signColor, PALETTE, Table, Th, Td, rowBorder } from "./ui";

export default function TrackView() {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await api("paper")); } catch {}
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  if (loading) return <div className="flex justify-center py-20"><Spinner size={24} /></div>;

  if (!data || (!data.value && !(data.holdings ?? data.positions)?.length)) {
    return (
      <div className="text-center py-16 fade-in">
        <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" strokeWidth="1.2" strokeLinecap="round" opacity="0.3">
          <path d="M3 3v18h18M7 16l4-4 4 4 5-6" />
        </svg>
        <p className="text-xs mt-3" style={{ color: "var(--text-muted)" }}>No paper portfolio yet</p>
        <p className="text-[10px] mt-1" style={{ color: "var(--text-muted)" }}>Approve a portfolio proposal to start tracking</p>
      </div>
    );
  }

  const holdings = (data.holdings ?? data.positions ?? []).sort((a: any, b: any) => (b.weight ?? b.value ?? 0) - (a.weight ?? a.value ?? 0));
  const eq = data.equityCurve ?? data.equity;
  const series = eq?.length ? [{ name: "Paper", color: "#10b981", points: eq.map((p: any) => ({ date: p.date ?? p.d, value: p.value ?? p.v ?? p.equity })) }] : [];

  return (
    <div className="space-y-4 fade-in">
      {/* Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {[
          { l: "Value", v: usd(data.value), c: "var(--text)" },
          { l: "P&L", v: `${(data.pnl ?? 0) >= 0 ? "+" : ""}${usd(data.pnl)}`, c: signColor(data.pnl) },
          { l: "Return", v: pct(data.pnlPct ?? data.returnPct ?? data.totalReturn, 2, true), c: signColor(data.pnlPct ?? data.returnPct) },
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
                  <Td right mono color={signColor(h.pnlPct ?? h.returnPct)}>{pct(h.pnlPct ?? h.returnPct, 1, true)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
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
