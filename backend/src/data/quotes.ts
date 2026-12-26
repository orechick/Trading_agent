/**
 * The latest quote of everything shown in Market, and the table made from it. Quotes are for looking at: portfolios are
 * still valued, and strategies tested, on stored daily closes only.
 */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { q, q1 } from "../db.js";
import { FX_SYMBOL, listAssets, sectorOf, SERIES, VIEW_FUNDS } from "./universe.js";
import { python, python3 } from "./yfinance.js";

export interface Quote { price: number; day?: number; at?: number; cap?: number; volume?: number; avgVolume?: number; pe?: number; high?: number; low?: number; dividend?: number; earnings?: number; currency?: string }
type Reply = { quotes: Record<string, Quote>; errors: string[] };
const run = (symbols: string[]) => python3<Reply>(fileURLToPath(new URL("./yf_quotes.py", import.meta.url)), symbols);

let busy: Promise<{ asked: number; got: number; error?: string }> | null = null;
export function refreshQuotes(load: ((s: string[]) => Promise<Reply>) | null = existsSync(python()) ? run : null) {
  return (busy ??= (async () => {
    if (!load) return { asked: 0, got: 0, error: "yfinance is not installed here" };
    const symbols = [...new Set([...SERIES.map((s) => s.symbol), ...(await listAssets(false)).filter((a) => a.role === "view" || (a.active && a.role !== "past")).map((a) => a.symbol)])];
    const r = await load(symbols), good = Object.entries(r.quotes).filter(([, x]) => Number.isFinite(x.price) && x.price > 0);
    await q(`INSERT INTO quotes (symbol, data, ts) SELECT key, value, now() FROM jsonb_each($1::jsonb) ON CONFLICT (symbol) DO UPDATE SET data = EXCLUDED.data, ts = now()`, [JSON.stringify(Object.fromEntries(good))]);
    table = null;
    return { asked: symbols.length, got: good.length, ...(r.errors.length ? { error: r.errors[0] } : {}) };
  })().finally(() => { busy = null; }));
}
export const quotesAt = async () => (await q1<{ at: string | null }>(`SELECT max(ts) AS at FROM quotes`))?.at ?? null;

/** Two share classes of one company: each quote carries the value of the whole company, so a map must halve them. */
const TWINS = new Set(["GOOG", "GOOGL", "FOX", "FOXA", "NWS", "NWSA"]);

export interface MarketRow {
  symbol: string; name: string; sector: string; kind: "stock" | "etf"; market: string; currency: string; price: number | null; date: string | null; live: boolean;
  /** Changes as fractions; week, month and year come from stored closes and include dividends. */
  day: number | null; week: number | null; month: number | null; year: number | null;
  /** Company value in dollars, and that value split between two share classes. */
  cap: number | null; size: number | null; volume: number | null; avgVolume: number | null; pe: number | null; high: number | null; low: number | null;
  index: string[]; viewOnly: boolean; stale: boolean;
}
export interface SeriesRow { symbol: string; name: string; group: string; members: string | null; fund: string | null; price: number | null; day: number | null; month: number | null; year: number | null; date: string | null }

let table: { at: number; value: { rows: MarketRow[]; series: SeriesRow[]; updatedAt: string | null } } | null = null;
export const forgetTable = () => { table = null; };

/** Everything Market shows, in one answer: the page sorts, filters and searches it by itself. */
export async function marketTable() {
  if (table && Date.now() - table.at < 5 * 60_000) return table.value;
  const [assets, quotes, blocks, members] = await Promise.all([
    listAssets(false), q<{ symbol: string; data: Quote; ts: string }>(`SELECT symbol, data, ts FROM quotes`),
    q<{ symbol: string; closes: number[]; last: string }>(`SELECT symbol, array_agg(c ORDER BY y, o) AS closes, max(last)::text AS last FROM (
        SELECT b.symbol, b.year AS y, u.o, u.c, DATE '2000-01-01' + b.days[array_upper(b.days, 1)]::int AS last FROM price_blocks b, unnest(b.closes) WITH ORDINALITY AS u(c, o)
        WHERE b.year >= extract(year FROM current_date) - 1) t GROUP BY symbol`),
    q<{ symbol: string; ids: string[] }>(`SELECT symbol, array_agg(DISTINCT index_id) AS ids FROM index_members WHERE end_date IS NULL GROUP BY symbol`),
  ]);
  const quote = new Map(quotes.map((r) => [r.symbol, r.data])), hist = new Map(blocks.map((r) => [r.symbol, r])), inIndex = new Map(members.map((r) => [r.symbol, r.ids]));
  const newest = blocks.reduce((a, r) => (r.symbol.startsWith("^") ? a : r.last > a ? r.last : a), ""), ils = quote.get(FX_SYMBOL)?.price ?? hist.get(FX_SYMBOL)?.closes.at(-1) ?? null;
  const old = (d: string | null, days: number) => !d || Date.parse(newest) - Date.parse(d) > days * 86400000;
  const view = (symbol: string) => {
    const x = quote.get(symbol), h = hist.get(symbol), c = h?.closes ?? [], n = c.length, seen = x?.at ? new Date(x.at * 1000).toISOString().slice(0, 10) : null;
    // a quote that stopped moving belongs to a security that no longer trades
    const live = !!x && !old(seen, 10), price = live ? x!.price : n ? c[n - 1] : null, date = live ? seen : h?.last ?? null;
    // closes are restated for dividends, so a longer change is the stored one carried on by today's move
    const extra = live && seen! > (h?.last ?? "") && x!.day != null ? 1 + x!.day / 100 : 1;
    const back = (k: number) => (n > k && !old(h!.last, 14) ? (c[n - 1] / c[n - 1 - k]) * extra - 1 : null);
    return { x: live ? x! : null, live, price, date, day: live && x!.day != null ? x!.day / 100 : n > 1 && !old(h!.last, 14) ? c[n - 1] / c[n - 2] - 1 : null, week: back(5), month: back(21), year: back(252) };
  };
  const num = (v: number | undefined) => (v != null && Number.isFinite(v) ? v : null);
  const rows = assets.filter((a) => a.role === "view" || (a.active && a.role !== "past")).map((a): MarketRow => {
    const { x, live, price, date, day, week, month, year } = view(a.symbol), raw = num(x?.cap), cap = raw == null ? null : a.market === "IL" ? (ils ? raw / ils : null) : raw;
    return { symbol: a.symbol, name: a.name, sector: sectorOf(a), kind: a.kind, market: a.market, currency: a.currency, price, date, live, day, week, month, year,
      cap, size: cap != null && TWINS.has(a.symbol) ? cap / 2 : cap, volume: num(x?.volume), avgVolume: num(x?.avgVolume), pe: num(x?.pe), high: num(x?.high), low: num(x?.low),
      index: a.market === "IL" && a.kind === "stock" ? ["il"] : inIndex.get(a.symbol) ?? [], viewOnly: a.role === "view", stale: old(date, 10) };
  });
  const series = SERIES.map((s): SeriesRow => { const v = view(s.symbol); return { symbol: s.symbol, name: s.name, group: s.group, members: s.members ?? null, fund: VIEW_FUNDS.find((f) => f.future === s.symbol)?.symbol ?? (s.symbol === "GC=F" ? "GLD" : null), price: v.price, day: v.day, month: v.month, year: v.year, date: v.date }; });
  table = { at: Date.now(), value: { rows, series, updatedAt: await quotesAt() } };
  return table.value;
}

/** Daily closes of one series or security for a chart. */
export const closesOf = (symbol: string, days: number) => q<{ date: string; value: number }>(`SELECT date::text AS date, close::float8 AS value FROM prices WHERE symbol = $1 AND date > current_date - $2::int ORDER BY date`, [symbol, days]);
