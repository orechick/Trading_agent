/**
 * The owner's real brokerage account, followed between deliveries with the app's own prices. It is real money: the
 * app shows it next to the paper portfolios, and nothing in the app trades it, changes it or picks from it.
 *
 * Its result counts from the day of the first delivery. Each delivery starts a new stretch with the holdings and cash
 * of that day, so money paid in or taken out is never mistaken for a gain or a loss.
 */
import { q } from "../db.js";
import type { PriceMatrix } from "../data/prices.js";
import type { Ibi } from "./format.js";

export interface Snapshot { asOf: string; data: Ibi }
export const snapshots = async (): Promise<Snapshot[]> => (await q<{ as_of: string; data: Ibi }>(`SELECT as_of::text AS as_of, data FROM wealth_documents WHERE dataset = 'ibi' ORDER BY as_of`)).map((r) => ({ asOf: r.as_of, data: r.data }));
export const symbolsOf = (d: Ibi) => [...new Set(d.positions.map((p) => p.symbol).filter((s): s is string => !!s))];

const sum = <T>(l: T[], f: (x: T) => number) => l.reduce((a, x) => a + f(x), 0);
const listed = (d: Ibi) => sum(d.positions, (p) => p.marketValueIls) + sum(d.cash, (c) => c.amountIls);
/** The part of the account total with no holding or cash behind it. Rounding is not a gap. */
export function gapOf(d: Ibi): number { const g = d.totalValueIls - listed(d); return Math.abs(g) > Math.max(5, Math.abs(d.totalValueIls) * 0.005) ? g : 0; }

export interface Prices { price: Record<string, number>; fx: number; /** Dollar prices on the day of the delivery, and the rate then. */ then?: { price: Record<string, number>; fx: number } }
/** A price is used only if it agreed with the statement on its day. A split or a wrong ticker fails this, and the statement's value stays. */
export function trusted(p: Ibi["positions"][number], m: Prices): boolean {
  const was = p.symbol ? m.then?.price[p.symbol] : undefined; if (!p.symbol || m.price[p.symbol] == null || !was || !p.quantity || !p.marketValueIls) return false;
  const r = (p.quantity * was * m.then!.fx) / p.marketValueIls; return r > 0.8 && r < 1.25;
}
/** The same account at today's prices. Everything that shows it starts here, so it has one value everywhere. */
export function liveIbi(d: Ibi, m: Prices): Ibi {
  const positions = d.positions.map((p) => (trusted(p, m) ? { ...p, marketValueIls: p.quantity * m.price[p.symbol!] * m.fx } : p)), cash = d.cash.map((c) => (c.currency === "USD" && c.amount != null ? { ...c, amountIls: c.amount * m.fx } : c));
  return { ...d, positions, cash, totalValueIls: gapOf(d) + listed({ ...d, positions, cash }) };
}

/** Growth of what is listed, in dollars like the paper portfolios, from the first delivery to the last day of `m`. */
export function accountCurve(m: PriceMatrix, snaps: Snapshot[]): { from: number; equity: number[]; moved: boolean } | null {
  const at = (day: string) => { let i = -1; for (let t = 0; t < m.dates.length && m.dates[t] <= day; t++) i = t; return i; };
  const fx = (t: number) => { for (let i = t; i >= 0; i--) if (m.fx?.[i]) return m.fx[i]!; return null; }, px = (s: string, t: number) => { for (let i = t; i >= 0; i--) if (m.prices[s]?.[i] != null) return m.prices[s][i]!; return null; };
  const starts = snaps.map((s) => ({ ...s, i: at(s.asOf) })).filter((s) => s.i >= 0); if (!starts.length || fx(starts[0].i) == null) return null;
  const equity = [1]; let moved = false;
  for (const [k, s] of starts.entries()) {
    const end = starts[k + 1]?.i ?? m.dates.length - 1, then = { price: Object.fromEntries(symbolsOf(s.data).flatMap((x) => { const v = px(x, s.i); return v == null ? [] : [[x, v]]; })), fx: fx(s.i)! };
    const held = s.data.positions.filter((p) => trusted(p, { price: then.price, fx: then.fx, then }));
    // cash counts at that day's rate throughout, as it does for the paper portfolios, so a move of the shekel alone is no result
    const cash = sum(s.data.cash, (c) => c.amountIls) / then.fx;
    const worth = (t: number) => sum(held, (p) => p.quantity * px(p.symbol!, t)!) + cash;
    const base = worth(s.i), before = equity[equity.length - 1];
    for (let t = s.i + 1; t <= end; t++) { equity.push(base > 0 ? (before * worth(t)) / base : before); moved ||= held.some((p) => px(p.symbol!, t) !== px(p.symbol!, s.i)); }
  }
  return { from: starts[0].i, equity, moved };
}

/** Securities the app did not know are added for display and prices only; the strategies never pick them. Returns the new ones. */
export async function followSecurities(d: Ibi): Promise<string[]> {
  const rows = d.positions.filter((p) => p.symbol && (p.kind === "stock" || p.kind === "etf") && (p.symbol.endsWith(".TA") ? p.currency === "ILS" : p.currency === "USD" && !p.symbol.includes(".")))
    .map((p) => ({ symbol: p.symbol, name: p.name, market: p.symbol!.endsWith(".TA") ? "IL" : "US", kind: p.kind, asset_class: p.equityShare === 0 ? "bond" : "equity", currency: p.symbol!.endsWith(".TA") ? "ILA" : p.currency }));
  if (!rows.length) return [];
  return (await q<{ symbol: string }>(`INSERT INTO assets (symbol, name, market, kind, asset_class, currency, active, role) SELECT symbol, name, market, kind, asset_class, currency, FALSE, 'view' FROM jsonb_to_recordset($1::jsonb) AS t(symbol text, name text, market text, kind text, asset_class text, currency text) ON CONFLICT (symbol) DO NOTHING RETURNING symbol`, [JSON.stringify(rows)])).map((r) => r.symbol);
}

const CAPITAL_TAX = 0.25;
export interface RoughSaving { symbols: string[]; loss: number; gains: number; savesIls: number; year: number }
/**
 * What selling at a loss could still save this year when only the broker's dollar figures are known. A rough upper figure:
 * the exact one needs purchase costs in shekels and the yearly tax report, and earlier losses may already cover the gains.
 */
export function roughSaving(d: Ibi, fx: number, year: number): RoughSaving | null {
  if (d.taxYears.some((t) => t.year === year)) return null;
  const net = sum((d.realized ?? []).filter((r) => r.year === year && r.currency === "USD"), (r) => r.net), down = d.positions.filter((p) => p.currency === "USD" && p.costBasis != null && p.marketValueIls / fx < p.costBasis - 1), loss = sum(down, (p) => p.costBasis! - p.marketValueIls / fx);
  return net > 1 && down.length ? { symbols: down.map((p) => p.symbol ?? p.name), loss, gains: net, savesIls: Math.min(net, loss) * CAPITAL_TAX * fx, year } : null;
}
