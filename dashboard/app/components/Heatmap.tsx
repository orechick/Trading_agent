"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { num, pct } from "@/lib/engine";
import { Empty, muted, Seg } from "./ui";
import { big, useSymbols } from "./SymbolSheet";

export interface Row { symbol: string; name: string; sector: string; kind: "stock" | "etf"; market: string; currency: string; price: number | null; date: string | null; day: number | null; week: number | null; month: number | null; year: number | null; cap: number | null; size: number | null; volume: number | null; avgVolume: number | null; pe: number | null; high: number | null; low: number | null; index: string[]; viewOnly: boolean; stale: boolean }
export type Span = "day" | "week" | "month" | "year";
export const SPANS: readonly (readonly [Span, string])[] = [["day", "Day"], ["week", "Week"], ["month", "Month"], ["year", "Year"]];
/** The change that gets the full colour; anything beyond looks the same. */
const FULL: Record<Span, number> = { day: 0.03, week: 0.06, month: 0.12, year: 0.4 };
const colour = (x: number | null, span: Span) => { if (x == null) return "var(--heat-mid)"; const k = Math.min(1, Math.abs(x) / FULL[span]); return `color-mix(in oklab, ${x >= 0 ? "var(--heat-up)" : "var(--heat-down)"} ${Math.round(k * 100)}%, var(--heat-mid))`; };

interface Box { x: number; y: number; w: number; h: number }
/** Squarified treemap: rows of tiles that stay as close to squares as they can. `sizes` must be sorted, largest first. */
export function squarify(sizes: number[], b: Box): Box[] {
  const total = sizes.reduce((a, x) => a + x, 0), out: Box[] = []; if (total <= 0 || b.w <= 0 || b.h <= 0) return sizes.map(() => ({ ...b, w: 0, h: 0 }));
  const k = (b.w * b.h) / total, areas = sizes.map((x) => x * k); let { x, y, w, h } = b, i = 0;
  const worst = (sum: number, min: number, max: number, side: number) => Math.max((side * side * max) / (sum * sum), (sum * sum) / (side * side * min));
  while (i < areas.length) {
    const side = Math.max(1e-6, Math.min(w, h)); let sum = areas[i], min = areas[i], max = areas[i], j = i + 1;
    while (j < areas.length && worst(sum + areas[j], Math.min(min, areas[j]), Math.max(max, areas[j]), side) <= worst(sum, min, max, side)) { sum += areas[j]; min = Math.min(min, areas[j]); max = Math.max(max, areas[j]); j++; }
    const thick = sum / side; let at = 0;
    for (; i < j; i++) { const len = areas[i] / thick; out.push(w >= h ? { x, y: y + at, w: thick, h: len } : { x: x + at, y, w: len, h: thick }); at += len; }
    if (w >= h) { x += thick; w -= thick; } else { y += thick; h -= thick; }
  }
  return out;
}

/** Every company of an index: the tile is its size, the colour is how it moved. */
export default function Heatmap({ rows, held, height = 560, span: fixed, children }: { rows: Row[]; held: Set<string>; height?: number; span?: Span; children?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), [width, setWidth] = useState(0), [picked, setSpan] = useState<Span>("day"), span = fixed ?? picked, [tip, setTip] = useState<{ r: Row; x: number; y: number } | null>(null), { open } = useSymbols();
  useEffect(() => { if (!box.current) return; const o = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width))); o.observe(box.current); return () => o.disconnect(); }, []);
  const tiles = useMemo(() => {
    const by = new Map<string, Row[]>(); for (const r of rows) if (r.size && r.size > 0 && !r.stale) by.set(r.sector, [...(by.get(r.sector) ?? []), r]);
    const groups = [...by].map(([name, list]) => ({ name, list: list.sort((a, b) => b.size! - a.size!), size: list.reduce((a, r) => a + r.size!, 0) })).sort((a, b) => b.size - a.size);
    if (!width) return []; const places = squarify(groups.map((g) => g.size), { x: 0, y: 0, w: width, h: height });
    return groups.map((g, i) => { const p = places[i], head = p.h > 46 && p.w > 60 ? 17 : 0; return { ...g, p, head, cells: squarify(g.list.map((r) => r.size!), { x: p.x + 1, y: p.y + head + 1, w: p.w - 2, h: p.h - head - 2 }) }; });
  }, [rows, width, height]);
  const missing = rows.filter((r) => !r.size && r.kind === "stock").length;
  return <div className="space-y-3" data-testid="heatmap">
    <div className="flex items-center gap-x-4 gap-y-2 flex-wrap text-[12px]">{children}{!fixed && <Seg label="Change over" value={span} onChange={setSpan} testid={(s) => `span-${s}`} options={SPANS} />}
      <span className="flex items-center gap-2 sm:ml-auto" style={muted}><span className="mono">−{Math.round(FULL[span] * 100)}%</span><span aria-hidden="true" className="h-2.5 w-28 rounded-full" style={{ background: "linear-gradient(to right, var(--heat-down), var(--heat-mid), var(--heat-up))" }} /><span className="mono">+{Math.round(FULL[span] * 100)}%</span></span>
      <span className="flex items-center gap-1.5" style={muted}><span aria-hidden="true" className="w-3 h-3 rounded-[3px]" style={{ boxShadow: "inset 0 0 0 2px var(--text)" }} />in my portfolios</span></div>
    <div ref={box} className="relative w-full overflow-hidden rounded-2xl" style={{ height, background: "var(--bg-card)" }} onMouseLeave={() => setTip(null)}>
      {tiles.map((g) => <div key={g.name}>{g.head > 0 && <span className="absolute text-[11px] font-semibold px-1.5 truncate pointer-events-none" style={{ left: g.p.x, top: g.p.y, width: g.p.w, height: g.head, lineHeight: `${g.head}px`, color: "var(--text-secondary)" }}>{g.name}</span>}
        {g.list.map((r, i) => { const c = g.cells[i], w = Math.max(0, c.w - 1.5), h = Math.max(0, c.h - 1.5), t = r.symbol.replace(/\.TA$/, ""), size = Math.min(22, Math.max(9, Math.min((w - 8) / (t.length * 0.74), h / 2.6))), label = w > t.length * 6.7 + 7 && h > 15, small = Math.max(9, size * 0.68), change = pct(r[span], 1, true);
          return <button key={r.symbol} type="button" tabIndex={-1} data-testid={`tile-${r.symbol}`} aria-label={`${r.symbol}, ${r.name}, ${pct(r[span], 1, true)}`} onClick={() => open(r.symbol)} onMouseMove={(e) => { const b = box.current!.getBoundingClientRect(); setTip({ r, x: e.clientX - b.left, y: e.clientY - b.top }); }} className="absolute flex flex-col items-center justify-center overflow-hidden leading-tight" style={{ left: c.x, top: c.y, width: w, height: h, background: colour(r[span], span), color: "var(--heat-text)", borderRadius: 3, boxShadow: held.has(r.symbol) ? "inset 0 0 0 2px var(--text)" : undefined }}>
            {label && <><span className="font-semibold" style={{ fontSize: size }}>{t}</span>{h > size * 2.1 + 6 && w > change.length * small * 0.62 + 6 && <span className="mono" style={{ fontSize: small }}>{change}</span>}</>}</button>; })}</div>)}
      {tip && <div className="absolute z-10 pointer-events-none rounded-xl px-3 py-2 text-xs" style={{ left: Math.max(4, Math.min(tip.x + 14, width - 196)), top: Math.min(tip.y + 14, height - 92), width: 190, background: "var(--bg-card)", border: "1px solid var(--border-hover)", boxShadow: "var(--shadow)" }}><p className="font-semibold">{tip.r.symbol} <span className="mono">{pct(tip.r[span], 2, true)}</span></p><p className="truncate" style={muted}>{tip.r.name}</p><p style={muted}>{tip.r.sector} · ${big(tip.r.cap)}</p>{held.has(tip.r.symbol) && <p style={{ color: "var(--accent-light)" }}>In my portfolios</p>}</div>}
      {width > 0 && !tiles.length && <Empty>No company sizes yet. They arrive with the next price update.</Empty>}</div>
    <p className="text-[12px]" style={muted}>The larger the tile, the more the company is worth. Press a tile for its page.{missing > 0 ? ` ${num(missing, 0)} without a known size ${missing === 1 ? "is" : "are"} left out.` : ""} The same figures are in the table.</p>
  </div>;
}
