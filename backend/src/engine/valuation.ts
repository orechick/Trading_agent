/**
 * The one place where money and results since saving are worked out. The portfolio list, a portfolio's page
 * and the autopilot all read from here, so the same money shows the same figure everywhere.
 *
 * A portfolio starts with the capital of the day it was saved, at that day's close, and is held untouched.
 * The autopilot is a paper account: it starts with the same capital, but really trades, so it also pays costs.
 */
import { listAssets } from "../data/universe.js";
import { q, q1 } from "../db.js";
import { addDays, latestUsdPrices, loadMatrix, type PriceMatrix } from "../data/prices.js";
import { paperState } from "./learning.js";
import { accountCurve, snapshots, symbolsOf } from "../wealth/account.js";
import { followed } from "./switching.js";
import { defaultName, fixedCurve, sinceSaved } from "./portfolios.js";

export interface HoldingResult { symbol: string; weight: number; ret: number | null; contribution: number; gain: number; value: number }
export interface Money {
  invested: number; value: number; gain: number; ret: number; benchmark: number | null; spy: number | null;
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
  return { invested, value: invested * (1 + ret), gain: invested * ret, ret, benchmark: days ? l!.benchmark : null, spy: days ? l!.spy : null, days, start: l?.start ?? null, holdings, priceDate: seen[seen.length >> 1] ?? null };
}

/** Value saved portfolios. Each gets its own calendar, so a list and a single page give the same dates as well as the same money. */
export async function valuePortfolios(rows: any[]): Promise<Map<number, Money>> {
  const px = await latestUsdPrices([...new Set(rows.flatMap((r) => Object.keys(r.weights)))]), dates = Object.fromEntries(Object.entries(px).map(([s, p]) => [s, p.date])), out = new Map<number, Money>();
  for (const r of rows) out.set(r.id, valueRow(await loadMatrix({ start: addDays(savedOn(r), -20), symbols: [...new Set([...Object.keys(r.weights), "SPY", "BND"])], includeInactive: true }), r, dates));
  return out;
}

export async function pricesUpdatedAt(): Promise<string | null> {
  return (await q1<{ at: string | null }>(`SELECT max(ts) AS at FROM price_fetch_log WHERE ok`))?.at ?? null;
}

/** The autopilot, split so that it adds up: starting money, costs paid, and what the market did. */
export async function paperMoney() {
  const state = await paperState();
  if (!state) return null;
  const t = (await q1<{ net: number; cost: number }>(`SELECT coalesce(sum(CASE WHEN side = 'BUY' THEN shares * price ELSE -shares * price END), 0)::float8 AS net, coalesce(sum(cost), 0)::float8 AS cost FROM paper_trades WHERE NOT undone`))!;
  const invested = Number(state.cash) + t.net + t.cost, gain = state.nav - invested;
  const spy = await q1<{ a: number; z: number }>(`SELECT (SELECT close FROM prices WHERE symbol = 'SPY' AND date <= $1::timestamptz::date ORDER BY date DESC LIMIT 1)::float8 AS a, (SELECT close FROM prices WHERE symbol = 'SPY' ORDER BY date DESC LIMIT 1)::float8 AS z`, [state.startedAt]);
  const bnd = await q1<{ a: number; z: number }>(`SELECT (SELECT close FROM prices WHERE symbol = 'BND' AND date <= $1::timestamptz::date ORDER BY date DESC LIMIT 1)::float8 AS a, (SELECT close FROM prices WHERE symbol = 'BND' ORDER BY date DESC LIMIT 1)::float8 AS z`, [state.startedAt]);
  // too few days to measure how much it swings, so the plain mix holds the same share of bonds
  const kinds = new Map((await listAssets()).map((a) => [a.symbol, a.asset_class])), held = state.positions.filter((p) => p.weight), bonds = held.reduce((s, p) => s + (kinds.get(p.symbol) === "bond" ? p.weight! : 0), 0), all = held.reduce((s, p) => s + p.weight!, 0);
  const up = (x: { a: number; z: number } | null | undefined) => (x?.a && x.z ? x.z / x.a - 1 : null), safe = all > 0 ? bonds / all : 0;
  const px = await latestUsdPrices(state.positions.map((p) => p.symbol)), dates = Object.values(px).map((p) => p.date).sort();
  return { invested, value: state.nav, gain, ret: invested > 0 ? gain / invested : 0, spy: up(spy), benchmark: up(spy) != null && up(bnd) != null ? (1 - safe) * up(spy)! + safe * up(bnd)! : null, costs: t.cost, market: gain + t.cost, startedAt: state.startedAt, priceDate: dates[dates.length >> 1] ?? null };
}

/** Symbols the investor follows: everything in a tracked portfolio, and what the autopilot holds. */
export async function trackedSymbols(): Promise<string[]> {
  return (await q<{ symbol: string }>(`SELECT DISTINCT jsonb_object_keys(weights) AS symbol FROM portfolio_targets WHERE archived_at IS NULL AND deleted_at IS NULL UNION SELECT symbol FROM paper_positions ORDER BY 1`)).map((r) => r.symbol);
}

/**
 * Saved portfolios and SPY on one chart. Every line starts on the SPY line on the day it was saved, so the distance
 * from SPY at the end is exactly how much better or worse it has done since then.
 */
export async function race(limit = 5) {
  const f = await followed(), rows = await q<any>(`SELECT id, name, origin, weights, created_at, status, pinned FROM portfolio_targets WHERE archived_at IS NULL AND deleted_at IS NULL ORDER BY (id = $1) DESC, (status = 'active') DESC, pinned DESC, id DESC LIMIT $2`, [f?.id ?? 0, limit]);
  const mixes = await q<any>(`SELECT id, name, weights, created_at FROM candidate_mixes WHERE deleted_at IS NULL ORDER BY id LIMIT 1`);
  const all = [...rows.map((r) => ({ id: r.id as number | null, name: (r.name ?? defaultName(r)) as string, weights: r.weights, day: savedOn(r), followed: r.id === f?.id })), ...mixes.map((r) => ({ id: null, name: r.name as string, weights: r.weights, day: savedOn(r), followed: false }))];
  const real = await snapshots();
  if (!all.length && !real.length) return { dates: [], series: [] };
  const m = await loadMatrix({ start: addDays([...all.map((a) => a.day), ...real.map((r) => r.asOf)].sort()[0], -10), symbols: [...new Set([...all.flatMap((a) => Object.keys(a.weights)), ...real.flatMap((r) => symbolsOf(r.data)), "SPY"])], includeInactive: true });
  const start = (day: string) => { let i = -1; for (let t = 0; t < m.dates.length && m.dates[t] <= day; t++) i = t; return i; }, own = real.length ? accountCurve(m, real) : null, from = Math.min(...[...all.map((a) => start(a.day)), own?.from ?? -1].filter((i) => i >= 0)), spy = m.prices.SPY;
  if (!Number.isFinite(from) || !spy?.[from]) return { dates: [], series: [] };
  const line = m.dates.map((_, t) => (t < from ? null : (100 * spy[t]!) / spy[from]!)), last = m.dates.length - 1;
  const series = all.flatMap((a) => { const i = start(a.day), c = i >= 0 ? fixedCurve(m, a.weights, i, false) : null; if (!c) return []; return [{ id: a.id, name: a.name, followed: a.followed, since: m.dates[i], ret: c.equity[c.equity.length - 1] - 1, gap: c.equity[c.equity.length - 1] - spy[last]! / spy[i]!, points: m.dates.slice(from).map((_, k) => (from + k < i ? null : line[i]! * c.equity[from + k - i])) }]; });
  // the owner's real account runs along, so real and paper can be compared; only its growth is shown, never an amount
  if (own?.moved) { const z = own.equity[own.equity.length - 1]; series.push({ id: null, name: "IBI account (real money)", followed: false, since: m.dates[own.from], ret: z - 1, gap: z - spy[last]! / spy[own.from]!, points: m.dates.slice(from).map((_, k) => (from + k < own.from ? null : line[own.from]! * own.equity[from + k - own.from])) }); }
  return { dates: m.dates.slice(from), series: [{ id: null, name: "SPY", followed: false, since: m.dates[from], ret: spy[last]! / spy[from]! - 1, gap: 0, points: line.slice(from) }, ...series] };
}
