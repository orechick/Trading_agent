/**
 * The one place where money and results since saving are worked out. The portfolio list, a portfolio's page
 * and the autopilot all read from here, so the same money shows the same figure everywhere.
 *
 * A portfolio starts with the capital of the day it was saved, at that day's close, and is held untouched.
 * The autopilot is a paper account: it starts with the same capital, but really trades, so it also pays costs.
 */
import { q, q1 } from "../db.js";
import { addDays, latestUsdPrices, loadMatrix, today, type PriceMatrix } from "../data/prices.js";
import { paperState } from "./learning.js";
import { sinceSaved } from "./portfolios.js";

export interface HoldingResult { symbol: string; weight: number; ret: number | null; contribution: number; gain: number; value: number }
export interface Money {
  invested: number; value: number; gain: number; ret: number; benchmark: number | null;
  /** Trading days since the starting close; 0 means no later close exists yet. */
  days: number; start: string | null; holdings: HoldingResult[]; priceDate: string | null;
}
export interface Freshness { priceDate: string | null; updatedAt: string | null }

const savedOn = (r: { created_at: string | Date }) => new Date(r.created_at).toISOString().slice(0, 10);

export function valueRow(m: PriceMatrix, r: { weights: Record<string, number>; capital_usd: number | string; created_at: string | Date }, dates: Record<string, string> = {}): Money {
  const invested = Number(r.capital_usd), l = sinceSaved(m, r.weights, savedOn(r)), days = l?.days ?? 0;
  const by = new Map((l?.holdings ?? []).map((h) => [h.symbol, h]));
  const holdings = Object.entries(r.weights).sort((a, b) => b[1] - a[1]).map(([symbol, w]) => {
    const h = by.get(symbol), c = days ? h?.contribution ?? 0 : 0, weight = h?.weight ?? (days ? 0 : w);   // without a price it was never bought; the others hold its share
    return { symbol, weight, ret: days ? h?.ret ?? null : null, contribution: c, gain: c * invested, value: invested * (weight + c) };
  });
  const seen = Object.keys(r.weights).map((s) => dates[s]).filter(Boolean).sort();
  const ret = days ? l!.ret : 0;
  return { invested, value: invested * (1 + ret), gain: invested * ret, ret, benchmark: days ? l!.benchmark : null, days, start: l?.start ?? null, holdings, priceDate: seen[seen.length >> 1] ?? null };
}

/** Value any number of saved portfolios from one set of stored closes. */
export async function valuePortfolios(rows: any[]): Promise<Map<number, Money>> {
  if (!rows.length) return new Map();
  const symbols = [...new Set(rows.flatMap((r) => Object.keys(r.weights)))], first = rows.map(savedOn).sort()[0];
  const [m, px] = await Promise.all([loadMatrix({ start: addDays(first, -20), symbols: [...new Set([...symbols, "SPY", "BND"])], includeInactive: true }), latestUsdPrices(symbols)]);
  const dates = Object.fromEntries(Object.entries(px).map(([s, p]) => [s, p.date]));
  return new Map(rows.map((r) => [r.id as number, valueRow(m, r, dates)]));
}

export async function pricesUpdatedAt(): Promise<string | null> {
  return (await q1<{ at: string | null }>(`SELECT max(ts) AS at FROM price_fetch_log WHERE ok`))?.at ?? null;
}

/** The autopilot, split so that it adds up: starting money, costs paid, and what the market did. */
export async function paperMoney() {
  const state = await paperState();
  if (!state) return null;
  const t = (await q1<{ net: number; cost: number }>(`SELECT coalesce(sum(CASE WHEN side = 'BUY' THEN shares * price ELSE -shares * price END), 0)::float8 AS net, coalesce(sum(cost), 0)::float8 AS cost FROM paper_trades`))!;
  const invested = Number(state.cash) + t.net + t.cost, gain = state.nav - invested;
  const px = await latestUsdPrices(state.positions.map((p) => p.symbol)), dates = Object.values(px).map((p) => p.date).sort();
  return { invested, value: state.nav, gain, ret: invested > 0 ? gain / invested : 0, costs: t.cost, market: gain + t.cost, startedAt: state.startedAt, priceDate: dates[dates.length >> 1] ?? null };
}

/** Symbols the investor follows: everything in a tracked portfolio, and what the autopilot holds. */
export async function trackedSymbols(): Promise<string[]> {
  return (await q<{ symbol: string }>(`SELECT DISTINCT jsonb_object_keys(weights) AS symbol FROM portfolio_targets WHERE archived_at IS NULL AND deleted_at IS NULL UNION SELECT symbol FROM paper_positions ORDER BY 1`)).map((r) => r.symbol);
}
