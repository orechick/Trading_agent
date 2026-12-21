"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/engine";
import { Spinner, Badge, EquityChart, signColor, PALETTE, Table, Th, Td, rowBorder } from "./ui";

function fmt(x: unknown, d = 1): string {
  return typeof x === "number" && Number.isFinite(x) ? `${(x * 100).toFixed(d)}%` : "—";
}
function fmtUsd(x: unknown): string {
  return typeof x === "number" ? `$${x.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—";
}

interface Holding { symbol: string; weight: number; value?: number; pnl?: number; pnlPct?: number; }
interface PaperData {
  value?: number; startValue?: number; pnl?: number; pnlPct?: number;
  holdings?: Holding[]; equityCurve?: { date: string; value: number }[];
  startDate?: string; lastUpdate?: string;
}

export default function TrackView() {
  const [data, setData] = useState<PaperData | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await api("paper");
      setData(d);
    } catch {}
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  if (loading) return <div className="flex justify-center py-20"><Spinner size={24} /></div>;

  if (!data || (!data.value && !data.holdings?.length)) {
    return (
      <div className="card flex flex-col items-center justify-center py-16 text-center fade-in">
        <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" strokeWidth="1.2" strokeLinecap="round" opacity="0.4">
          <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
        </svg>
        <p className="text-xs mt-4" style={{ color: "var(--text-muted)" }}>No paper portfolio yet</p>
        <p className="text-[10px] mt-1" style={{ color: "var(--text-muted)" }}>Approve a portfolio proposal to start tracking</p>
      </div>
    );
  }

  const holdings = (data.holdings ?? []).sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0));
  const eq = data.equityCurve;
  const series = eq?.length ? [{ name: "Paper Portfolio", color: PALETTE[0], points: eq }] : [];

  return (
    <div className="space-y-5 fade-in">
      {/* Summary cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="card text-center">
          <p className="text-[10px] font-semibold mb-1" style={{ color: "var(--text-muted)" }}>Value</p>
          <p className="text-xl font-extrabold mono" style={{ color: "var(--accent-light)" }}>{fmtUsd(data.value)}</p>
        </div>
        <div className="card text-center">
          <p className="text-[10px] font-semibold mb-1" style={{ color: "var(--text-muted)" }}>P&L</p>
          <p className="text-xl font-extrabold mono" style={{ color: signColor(data.pnl) }}>{fmtUsd(data.pnl)}</p>
        </div>
        <div className="card text-center">
          <p className="text-[10px] font-semibold mb-1" style={{ color: "var(--text-muted)" }}>Return</p>
          <p className="text-xl font-extrabold mono" style={{ color: signColor(data.pnlPct) }}>{fmt(data.pnlPct)}</p>
        </div>
        <div className="card text-center">
          <p className="text-[10px] font-semibold mb-1" style={{ color: "var(--text-muted)" }}>Holdings</p>
          <p className="text-xl font-extrabold mono">{holdings.length}</p>
        </div>
      </div>

      {/* Equity curve */}
      {series.length > 0 && (
        <div className="card">
          <div className="flex items-center gap-2 mb-3">
            <span className="text-xs font-bold">Performance</span>
            {data.startDate && <Badge tone="neutral">since {data.startDate}</Badge>}
          </div>
          <EquityChart series={series} height={260} />
        </div>
      )}

      {/* Holdings table */}
      {holdings.length > 0 && (
        <div className="card">
          <span className="text-xs font-bold mb-3 block">Holdings</span>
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
              {holdings.map((h, i) => (
                <tr key={h.symbol} style={i < holdings.length - 1 ? rowBorder : {}}>
                  <Td>
                    <div className="flex items-center gap-2">
                      <div className="w-2 h-2 rounded-full shrink-0" style={{ background: PALETTE[i % PALETTE.length] }} />
                      <span className="font-semibold mono text-xs">{h.symbol}</span>
                    </div>
                  </Td>
                  <Td right mono>{fmt(h.weight, 1)}</Td>
                  <Td right mono>{fmtUsd(h.value)}</Td>
                  <Td right mono color={signColor(h.pnlPct)}>
                    {fmt(h.pnlPct, 1)}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}

      {/* Refresh */}
      <div className="flex justify-center">
        <button onClick={load} className="btn-outline text-xs px-4 py-1.5">Refresh</button>
      </div>
    </div>
  );
}
