"use client";

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { ago, dateStr } from "@/lib/engine";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

export const muted: CSSProperties = { color: "var(--text-muted)" };
export const PALETTE = ["var(--c1)", "var(--c2)", "var(--c3)", "var(--c4)", "var(--c5)", "#14b8a6", "#ec4899", "#a3e635", "#f97316", "#8b5cf6", "#06b6d4", "#eab308", "var(--context)", "#22c55e", "#e11d48", "#0ea5e9"];
export const tooltipStyle = { background: "var(--bg-card)", border: "1px solid var(--border-hover)", borderRadius: 12, fontSize: 12, color: "var(--text)", boxShadow: "var(--shadow)" };

export function Spinner({ size = 14 }: { size?: number }) {
  return <span className="spinner inline-block align-middle" style={{ width: size, height: size, borderColor: "var(--accent)", borderTopColor: "transparent" }} />;
}

/** Grey shapes in the layout of what is coming, instead of a lonely spinner. */
export const Skeleton = ({ rows = 3, height = 72 }: { rows?: number; height?: number }) => <div className="space-y-2" role="status" aria-label="Loading">{Array.from({ length: rows }, (_, i) => <div key={i} className="skeleton" style={{ height, borderRadius: 16 }} />)}</div>;
/** Choose one of a few. */
export function Seg<T extends string | number>({ value, options, onChange, label, testid }: { value: T; options: readonly (readonly [T, ReactNode])[]; onChange: (v: T) => void; label: string; testid?: (v: T) => string }) {
  return <div className="seg" role="group" aria-label={label}>{options.map(([v, text]) => <button key={String(v)} type="button" data-testid={testid?.(v)} aria-pressed={value === v} onClick={() => onChange(v)}>{text}</button>)}</div>;
}
/** How a yearly return compares with simply holding SPY. */
export function SpyBadge({ ret, spy, unit = " a year", testid }: { ret: unknown; spy: unknown; unit?: string; testid?: string }) {
  if (typeof ret !== "number" || typeof spy !== "number") return null;
  const g = ret - spy, even = Math.abs(g) < 0.0005;
  return <span data-testid={testid} title={`SPY ${(spy * 100).toFixed(1)}%${unit}`} className="text-[11px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap" style={even ? { background: "var(--fill)", color: "var(--text-secondary)" } : g > 0 ? { background: "var(--green-glow)", color: "var(--green)" } : { background: "var(--red-glow)", color: "var(--red)" }}>{even ? "Level with SPY" : `${g > 0 ? "▲ Ahead of" : "▼ Behind"} SPY ${Math.abs(g * 100).toFixed(1)} pts${unit}`}</span>;
}

/** The same result against SPY and bonds mixed to the same risk: the fair comparison for a portfolio that holds bonds. */
export function RiskBadge({ ret, same, unit = " a year", testid }: { ret: unknown; same: unknown; unit?: string; testid?: string }) {
  if (typeof ret !== "number" || typeof same !== "number") return null;
  const g = ret - same;
  return <span data-testid={testid} title={`SPY and bonds with the same risk ${(same * 100).toFixed(1)}%${unit}`} className="text-[11px] whitespace-nowrap" style={{ color: "var(--text-secondary)" }}>{Math.abs(g) < 0.0005 ? "level with the same risk in SPY and bonds" : `${g > 0 ? "+" : "−"}${Math.abs(g * 100).toFixed(1)} pts${unit} at the same risk`}</span>;
}

export function ErrorBox({ error, onRetry }: { error: string | null; onRetry?: () => void }) {
  if (!error) return null;
  return (
    <div className="rounded-lg px-4 py-3 text-xs flex items-start justify-between gap-3" role="alert"
      style={{ background: "rgba(239,68,68,0.08)", border: "1px solid rgba(239,68,68,0.25)", color: "var(--red)" }}>
      <span style={{ wordBreak: "break-word" }}>{error}</span>
      {onRetry && <button onClick={onRetry} className="underline shrink-0 font-semibold">Retry</button>}
    </div>
  );
}

export function Note({ children, tone = "info" }: { children: ReactNode; tone?: "info" | "warn" }) {
  const c = tone === "warn" ? "245,158,11" : "124,92,252";
  return <div className="rounded-lg px-4 py-3 text-xs leading-relaxed" style={{ background: `rgba(${c},0.07)`, border: `1px solid rgba(${c},0.22)`, color: "var(--text-secondary)" }}>{children}</div>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="text-xs py-6 text-center" style={muted}>{children}</div>;
}

export function Section({ title, subtitle, right, children }: { title: string; subtitle?: ReactNode; right?: ReactNode; children: ReactNode }) {
  return (
    <div className="card">
      <div className="flex items-start justify-between gap-3 mb-4 flex-wrap">
        <div>
          <h3 className="text-sm font-semibold">{title}</h3>
          {subtitle && <p className="text-[12px] mt-0.5 leading-relaxed" style={muted}>{subtitle}</p>}
        </div>
        {right}
      </div>
      {children}
    </div>
  );
}

export function Stat({ label, value, color, hint }: { label: string; value: ReactNode; color?: string; hint?: string }) {
  return (
    <div>
      <p className="stat-label">{label}</p>
      <p className="text-xl font-semibold mono tracking-tight" style={{ color: color ?? "var(--text)" }}>{value}</p>
      {hint && <p className="text-[11px]" style={muted}>{hint}</p>}
    </div>
  );
}

/** How old the figures beside it are: when prices were last fetched, and the day they close. */
export function Fresh({ at, day }: { at?: string | null; day?: string | null }) {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 60_000); return () => clearInterval(t); }, []);
  if (!at && !day) return null;
  return <span className="text-[11px] whitespace-nowrap" style={muted} data-testid="fresh">{at ? `updated ${ago(at)}` : ""}{at && day ? " · " : ""}{day ? `close of ${dateStr(day)}` : ""}</span>;
}

export function Switch({ on, onChange, label, disabled, hint, testid }: { on: boolean; onChange: (x: boolean) => void; label: string; disabled?: boolean; hint?: string; testid?: string }) {
  return <button type="button" role="switch" aria-checked={on} data-testid={testid} disabled={disabled} onClick={() => onChange(!on)} className="flex items-center gap-2 text-xs text-left" style={disabled ? { opacity: 0.5 } : undefined}>
    <span className="relative shrink-0 rounded-full transition-colors" style={{ width: 34, height: 20, background: on ? "var(--accent)" : "var(--fill-strong)" }}><span className="absolute rounded-full transition-all" style={{ width: 16, height: 16, top: 2, left: on ? 16 : 2, background: "#fff" }} /></span>
    <span>{label}{hint && <span className="block text-[11px]" style={muted}>{hint}</span>}</span></button>;
}

export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: "green" | "red" | "neutral" | "accent" | "yellow" }) {
  if (tone === "green") return <span className="badge-green">{children}</span>;
  if (tone === "red") return <span className="badge-red">{children}</span>;
  const s: CSSProperties = tone === "accent" ? { background: "var(--accent-glow)", color: "var(--accent-light)" }
    : tone === "yellow" ? { background: "var(--yellow-glow)", color: "var(--yellow)" }
    : { background: "var(--fill)", color: "var(--text-secondary)" };
  return <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap" style={s}>{children}</span>;
}

/** `wide` columns are left out on a phone. */
export const Th = ({ children, right, wide }: { children?: ReactNode; right?: boolean; wide?: boolean }) => (
  <th className={`px-1.5 sm:px-3 py-2.5 text-[12px] whitespace-nowrap ${right ? "text-right" : "text-left"} ${wide ? "hidden sm:table-cell" : ""}`} style={muted}>{children}</th>
);
export const Td = ({ children, right, mono, color, title, wide }: { children?: ReactNode; right?: boolean; mono?: boolean; color?: string; title?: string; wide?: boolean }) => (
  <td title={title} className={`px-1.5 sm:px-3 py-2.5 text-xs ${right ? "text-right" : "text-left"} ${mono ? "mono" : ""} ${wide ? "hidden sm:table-cell" : ""}`} style={{ color: color ?? "var(--text-secondary)" }}>{children}</td>
);
export function Table({ children }: { children: ReactNode }) {
  return <div className="overflow-x-auto"><table className="w-full">{children}</table></div>;
}
export const rowBorder: CSSProperties = { borderBottom: "1px solid var(--border)" };
export const inputStyle: CSSProperties = { background: "var(--fill)", border: "1px solid var(--border)", color: "var(--text)", borderRadius: 10, padding: "8px 12px", fontSize: 13 };

export const signColor = (x: unknown) => (typeof x !== "number" || !Number.isFinite(x) || x === 0 ? "var(--text-muted)" : x > 0 ? "var(--green)" : "var(--red)");

/** Equity curve(s), each rebased to 100 at its first point, or as they are when `format` says how to write them. */
export function EquityChart({ series, height = 260, format }: { format?: (v: number) => string; series: { name: string; color: string; points: { date: string; value: number }[] }[]; height?: number }) {
  const valid = series.filter((s) => Array.isArray(s.points) && s.points.length > 1);
  if (!valid.length) return <Empty>No equity curve available.</Empty>;
  const byDate = new Map<string, Record<string, number | string>>();
  for (const s of valid) {
    const base = format ? 100 : s.points[0].value || 1;
    for (const p of s.points) {
      const row = byDate.get(p.date) ?? { date: p.date };
      row[s.name] = Math.round((p.value / base) * 10000) / 100;
      byDate.set(p.date, row);
    }
  }
  const data = [...byDate.values()].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return (
    <div style={{ width: "100%", height }}>
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis dataKey="date" tick={{ fontSize: 11, fill: "var(--text-muted)" }} tickLine={false} axisLine={false} minTickGap={50} tickFormatter={(d) => new Date(`${String(d).slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" })} />
          <YAxis tick={{ fontSize: 11, fill: "var(--text-muted)" }} tickLine={false} axisLine={false} width={format ? 64 : 44} domain={["auto", "auto"]} tickFormatter={format} />
          <Tooltip contentStyle={tooltipStyle} cursor={{ stroke: "var(--border-hover)" }} formatter={(v) => (typeof v === "number" ? (format ? format(v) : v.toFixed(1)) : String(v))} />
          {valid.length > 1 && <Legend wrapperStyle={{ fontSize: 12 }} iconType="plainline" formatter={(v) => <span style={{ color: "var(--text-secondary)" }}>{v}</span>} />}
          {valid.map((s) => <Line key={s.name} type="monotone" dataKey={s.name} stroke={s.color} dot={false} strokeWidth={2} connectNulls isAnimationActive={false} />)}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function WeightsBars({ weights, names }: { weights: Record<string, number> | undefined | null; names?: Record<string, string> }) {
  const rows = Object.entries(weights ?? {}).filter(([, w]) => typeof w === "number" && w > 0.0005).sort((a, b) => b[1] - a[1]);
  if (!rows.length) return <Empty>No weights.</Empty>;
  const max = rows[0][1];
  return (
    <div className="space-y-1.5">
      {rows.map(([s, w], i) => (
        <div key={s} className="flex items-center gap-2 text-xs" title={names?.[s] ?? s}>
          <span className="mono font-semibold w-20 shrink-0" style={{ color: "var(--text)" }}>{s}</span>
          <div className="flex-1 h-2 rounded-full" style={{ background: "var(--fill)" }}>
            <div className="h-2 rounded-full" style={{ width: `${(w / max) * 100}%`, background: PALETTE[i % PALETTE.length] }} />
          </div>
          <span className="mono w-14 text-right" style={{ color: "var(--text-secondary)" }}>{(w * 100).toFixed(1)}%</span>
        </div>
      ))}
    </div>
  );
}


const VERDICT: Record<string, { tone: "green" | "yellow" | "red"; text: string }> = {
  robust: { tone: "green", text: "Holds up" }, plausible: { tone: "yellow", text: "Plausible" }, fragile: { tone: "red", text: "Likely over-fitted" },
};
export function VerdictBadge({ r }: { r: any }) {
  const v = VERDICT[r?.verdict as string];
  return v ? <Badge tone={v.tone}>{v.text}</Badge> : <span style={muted}>—</span>;
}
const fmtPct = (x: unknown, d = 1) => (typeof x === "number" && Number.isFinite(x) ? `${(x * 100).toFixed(d)}%` : "—");

/** How much of the winning backtest is likely to be luck. */
export function RobustnessBlock({ r, method }: { r: any; method?: string }) {
  if (!r) return null;
  return (
    <div className="rounded-xl p-4" style={{ background: "var(--fill)", border: "1px solid var(--border)" }} data-testid="robustness">
      <div className="flex items-center gap-2 mb-3 flex-wrap">
        <p className="text-xs font-bold">Is this result luck?</p><VerdictBadge r={r} />
        {method === "ensemble" && <Badge tone="accent">Blend of the top three</Badge>}
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Stat label="Chance the edge is real" value={fmtPct(r.deflatedSharpe, 0)} hint="deflated Sharpe ratio" />
        <Stat label="Chance of over-fitting" value={fmtPct(r.pbo, 0)} hint="winner lands in the bottom half later" />
        <Stat label="Edge kept out of sample" value={fmtPct(r.retention, 0)} hint="typical share of the backtest edge" />
        <Stat label="Return after that haircut" value={fmtPct(r.adjustedCagr)} hint="a more cautious yearly figure" />
      </div>
      <p className="text-[12px] mt-3 leading-relaxed" style={muted}>
        {r.trials} strategies were compared at this risk level (about {r.effectiveTrials} independent ones, since many move together). The best of that many would show a Sharpe of about {typeof r.expectedMaxSharpe === "number" ? r.expectedMaxSharpe.toFixed(2) : "—"} by chance alone; this one shows {typeof r.sharpe === "number" ? r.sharpe.toFixed(2) : "—"}. These checks use only the past and present segments.
      </p>
    </div>
  );
}

/** The same result after capital-gains tax and restated in shekels. */
export function InvestorBlock({ v, preTaxCagr }: { v: any; preTaxCagr?: number }) {
  if (!v) return null;
  return (
    <div className="rounded-xl p-4" style={{ background: "var(--fill)", border: "1px solid var(--border)" }} data-testid="investor-view">
      <p className="text-xs font-bold mb-3">What you would keep (whole backtest period)</p>
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        <Stat label="Before tax" value={fmtPct(preTaxCagr)} hint="per year, in dollars" />
        <Stat label={`After ${fmtPct(v.taxRate, 0)} tax`} value={fmtPct(v.afterTaxCagr)} hint="per year, on realised gains" />
        <Stat label="Lost to tax" value={fmtPct(v.taxDrag, 2)} hint="per year" />
        <Stat label="In shekels" value={v.ils ? fmtPct(v.ils.cagr) : "—"} hint={v.ils ? `USD/ILS moved ${fmtPct(v.ils.fxChange, 0)}` : "exchange rate not stored"} />
        <Stat label="Worst drop in shekels" value={v.ils ? fmtPct(v.ils.maxDrawdown) : "—"} color="var(--red)" />
      </div>
      <p className="text-[12px] mt-3 leading-relaxed" style={muted}>
        Tax is charged on gains realised at each monthly rebalance, losses offset gains and carry forward, and trading costs are deductible. Gains not yet sold would still owe about {fmtPct(v.deferredTax)} of the final value. Dividend tax and the Israeli inflation adjustment are not modelled. The shekel figures are before tax.
      </p>
    </div>
  );
}
