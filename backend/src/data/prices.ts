import { getSetting, q, q1, setSetting } from "../db.js";
import { getProviders, allProviders, type Bar, type LiveQuote } from "./providers.js";
import { memberDays } from "./members.js";
import { DEFAULT_UNIVERSE, listAssets, FX_SYMBOL, INDEX_SYMBOL, SERIES, type Asset } from "./universe.js";

const DAY = 86400000;
/** Sessions a price may be carried forward past its last real bar. */
export const MAX_STALE = 10;
const iso = (d: Date) => d.toISOString().slice(0, 10);
export const today = () => iso(new Date());
export const addDays = (date: string, n: number) => iso(new Date(new Date(date + "T00:00:00Z").getTime() + n * DAY));

/** Most recent weekday strictly before today (UTC) — the latest session we can expect a daily close for. */
const CLOSED_UTC = 22;
export function lastExpectedSession(now = new Date()): string {
  // both markets have closed by 22:00 UTC, so from then on the day itself counts
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - (now.getUTCHours() >= CLOSED_UTC ? 0 : DAY));
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setTime(d.getTime() - DAY);
  return iso(d);
}

/** A symbol fetched after this moment has nothing newer to offer: 8 hours ago, or the last close if that is later. */
export function freshSince(now = new Date()): Date {
  const close = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), CLOSED_UTC);
  return new Date(Math.max(now.getTime() - 8 * 3600_000, close <= now.getTime() ? close : close - DAY));
}

async function logFetch(symbol: string, provider: string, ok: boolean, rows: number, error?: string) {
  await q("INSERT INTO price_fetch_log(symbol,provider,ok,rows,error) VALUES($1,$2,$3,$4,$5)", [symbol, provider, ok, rows, error?.slice(0, 300) ?? null]);
}

const EPOCH = Date.UTC(2000, 0, 1);
const dayNo = (date: string) => Math.round((Date.parse(date + "T00:00:00Z") - EPOCH) / DAY);
const dayIso = (n: number) => iso(new Date(EPOCH + n * DAY));

/** Merge bars into the packed yearly blocks; `replace` drops whatever the new history does not contain. */
async function storeBars(symbol: string, bars: Bar[], source: string, replace: boolean) {
  if (!bars.length) return;
  const byDay = new Map(bars.map((b) => [dayNo(b.date), b.close]));
  await q(
    `WITH n AS (SELECT d, c FROM unnest($3::int[], $4::float8[]) AS t(d, c)),
     gone AS (DELETE FROM price_blocks WHERE $5 AND symbol = $1 AND NOT (year = ANY (SELECT extract(year FROM DATE '2000-01-01' + d)::smallint FROM n))),
     old AS (SELECT u.d::int AS d, u.c FROM price_blocks b, unnest(b.days, b.closes) AS u(d, c)
             WHERE NOT $5 AND b.symbol = $1 AND b.year = ANY (SELECT extract(year FROM DATE '2000-01-01' + d)::smallint FROM n)),
     m AS (SELECT d, c FROM n UNION ALL SELECT d, c FROM old WHERE d NOT IN (SELECT d FROM n))
     INSERT INTO price_blocks AS b (symbol, year, days, closes, source)
       SELECT $1, extract(year FROM DATE '2000-01-01' + d)::smallint, array_agg(d::smallint ORDER BY d), array_agg(c ORDER BY d), $2 FROM m GROUP BY 2
     ON CONFLICT (symbol, year) DO UPDATE SET days = EXCLUDED.days, closes = EXCLUDED.closes, source = EXCLUDED.source
       WHERE (b.days, b.closes, b.source) IS DISTINCT FROM (EXCLUDED.days, EXCLUDED.closes, EXCLUDED.source)`,
    [symbol, source, [...byDay.keys()], [...byDay.values()], replace]);
}

export interface RefreshResult { symbol: string; ok: boolean; provider?: string; rows: number; lastDate?: string; error?: string; skipped?: boolean }

const SERIES_ONLY = new Set(SERIES.map((x) => x.symbol));
/**
 * Bring one symbol's stored history up to date through the provider chain.
 * Adjusted closes are restated when a dividend is paid, so an incremental fetch whose
 * overlap disagrees with what is stored triggers a full reload instead of a splice.
 */
/** Funds and the exchange rate go back far enough for a test that includes the crash of 2008. */
export const LONG_FROM = "2004-07-01";
const LONG = new Set([FX_SYMBOL, ...DEFAULT_UNIVERSE.filter((a) => a.kind === "etf").map((a) => a.symbol)]);
const yearsFor = (symbol: string) => (symbol === INDEX_SYMBOL ? 31 : LONG.has(symbol) ? (Date.now() - Date.parse(LONG_FROM)) / (365.25 * DAY) : 12);
/** Load the early years of funds that were stored before they were needed. Each is asked once. */
export async function loadLongHistory(): Promise<string[]> {
  const done = new Set(await getSetting<string[]>("long_history", [])), out: string[] = [];
  for (const s of (await listAssets()).map((a) => a.symbol).concat(FX_SYMBOL).filter((x) => LONG.has(x) && !done.has(x))) {
    const r = await refreshSymbol(s, undefined, true); if (!r.ok) continue;
    out.push(s); done.add(s); await setSetting("long_history", [...done]);
  }
  return out;
}
export async function refreshSymbol(symbol: string, years = yearsFor(symbol), force = false): Promise<RefreshResult> {
  const have = await q1<{ last: string | null; n: number; role: string | null }>("SELECT max(date) AS last, count(*)::int AS n, (SELECT role FROM assets WHERE symbol=$1) AS role FROM prices WHERE symbol=$1", [symbol]);
  // the backup providers allow a few calls a minute, so they are kept for what can be held
  const freeOnly = (have?.role != null && have.role !== "pick") || (SERIES_ONLY.has(symbol) && symbol !== INDEX_SYMBOL && symbol !== FX_SYMBOL);
  const fullFrom = addDays(today(), -Math.round(years * 365.25));
  const last = have?.last ?? null;
  if (!force && last && last >= lastExpectedSession()) return { symbol, ok: true, rows: 0, lastDate: last, skipped: true };

  const errors: string[] = [];
  for (const p of getProviders().filter((x) => (x.supports?.(symbol) ?? true) && (!freeOnly || ["yfinance", "yahoo", "test"].includes(x.name)))) {
    try {
      let from = force || !last ? fullFrom : addDays(last, -20);
      let bars = await p.history(symbol, from);
      let replace = force || !last;
      if (!replace) {
        const stored = await q<{ date: string; close: number }>("SELECT date, close FROM prices WHERE symbol=$1 AND date >= $2", [symbol, from]);
        const map = new Map(stored.map((r) => [r.date, r.close]));
        const restated = bars.some((b) => { const s = map.get(b.date); return s != null && Math.abs(b.close / s - 1) > 0.0005; });
        if (restated) { bars = await p.history(symbol, fullFrom); replace = true; }
      }
      if (replace && LONG.has(symbol) && bars.length) {   // a source with a shorter memory must not cost the early years: they stay, on the new scale
        const old = await q<{ date: string; close: number }>("SELECT date, close FROM prices WHERE symbol=$1 AND date <= $2 ORDER BY date", [symbol, bars[0].date]), joint = old[old.length - 1];
        if (joint?.date === bars[0].date && joint.close > 0) bars = [...old.slice(0, -1).map((b) => ({ date: b.date, close: (b.close * bars[0].close) / joint.close })), ...bars];
      }
      await storeBars(symbol, bars, p.name, replace);
      await logFetch(symbol, p.name, true, bars.length);
      return { symbol, ok: true, provider: p.name, rows: bars.length, lastDate: bars[bars.length - 1].date };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      errors.push(`${p.name}: ${msg}`);
      await logFetch(symbol, p.name, false, 0, msg);
    }
  }
  return { symbol, ok: false, rows: 0, lastDate: last ?? undefined, error: errors.join(" | ") || "No provider configured" };
}

/**
 * What to refresh, most important first: the exchange rate, funds, everything held in a live portfolio,
 * then stocks with the oldest data. Symbols tried in the last 8 hours are left out, and ones that keep
 * failing are retried only every few days, because free price plans allow a few hundred calls a day.
 */
export async function refreshQueue(): Promise<string[]> {
  const [known, last, log, held, ideas] = await Promise.all([
    listAssets(false),
    q<{ symbol: string; last: string }>(`SELECT symbol, max(date) AS last FROM prices GROUP BY symbol`),
    q<{ symbol: string; ok_recent: boolean; tried_recent: boolean; fails: number }>(
      `SELECT symbol, bool_or(ok AND ts > $1) AS ok_recent, bool_or(ts > greatest($1, now() - interval '6 hours')) AS tried_recent,
              (count(DISTINCT ts::date) FILTER (WHERE NOT ok) * (CASE WHEN bool_or(ok) THEN 0 ELSE 1 END))::int AS fails
       FROM price_fetch_log WHERE ts > now() - interval '5 days' GROUP BY symbol`, [freshSince()]),
    q<{ symbol: string }>(`SELECT DISTINCT jsonb_object_keys(weights) AS symbol FROM portfolio_targets WHERE archived_at IS NULL AND deleted_at IS NULL
                           UNION SELECT symbol FROM paper_positions`),
    q<{ symbol: string }>(`SELECT jsonb_object_keys(weights) AS symbol FROM candidate_mixes WHERE deleted_at IS NULL UNION SELECT symbol FROM analyst_picks WHERE deleted_at IS NULL`),
  ]);
  const lastOf = new Map(last.map((r) => [r.symbol, r.last])), logOf = new Map(log.map((r) => [r.symbol, r])), heldSet = new Set([...held, ...ideas].map((r) => r.symbol));
  // the optimiser's list, and anything measured somewhere even if the optimiser does not use it
  const assets = known.filter((a) => a.active || a.role === "view" || heldSet.has(a.symbol));
  const expected = lastExpectedSession();
  const all: { symbol: string; kind: string; role?: string }[] = [...SERIES.map((x) => ({ symbol: x.symbol, kind: x.symbol === FX_SYMBOL || x.symbol === INDEX_SYMBOL ? "fx" : "series" })), ...assets];
  const rank = (a: { symbol: string; kind: string; role?: string }) => (a.kind === "fx" ? 0 : a.role === "past" ? 5 : a.kind === "etf" || a.kind === "series" ? 1 : heldSet.has(a.symbol) ? 2 : lastOf.has(a.symbol) ? 3 : 4);
  return all.filter((a) => {
    const l = logOf.get(a.symbol);
    if ((lastOf.get(a.symbol) ?? "") >= expected || l?.ok_recent) return false;
    return !(l && (l.tried_recent || l.fails >= 3) && rank(a) >= 3);
  }).sort((a, b) => rank(a) - rank(b) || (lastOf.get(a.symbol) ?? "").localeCompare(lastOf.get(b.symbol) ?? "")).map((a) => a.symbol);
}

export async function refreshPrices(symbols?: string[], opts: { years?: number; force?: boolean; concurrency?: number; budgetMs?: number } = {}): Promise<RefreshResult[]> {
  const list = symbols ?? [...(await listAssets()).map((a) => a.symbol), FX_SYMBOL, INDEX_SYMBOL];
  const out: RefreshResult[] = [];
  const deadline = opts.budgetMs ? Date.now() + opts.budgetMs : Infinity;
  let i = 0;
  const worker = async () => {
    while (i < list.length && Date.now() < deadline) {
      const s = list[i++];
      out.push(await refreshSymbol(s, opts.years, opts.force));
    }
  };
  await Promise.all(Array.from({ length: Math.min(opts.concurrency ?? 40, list.length) }, worker));
  return out;
}

/**
 * Yahoo sometimes leaves out a day or runs days late. For the symbols given, ask the keyed provider for sessions
 * missing in the last two weeks, up to the latest close, and store only those, scaled to our own series. SPY goes first: if it has no bar for a day
 * either, the exchange was closed and nobody else is asked.
 */
export async function fillGaps(symbols: string[], days = 14, budgetMs = 5 * 60_000) {
  const others = getProviders().filter((p) => !["yfinance", "yahoo", "ecb"].includes(p.name)), list = [...new Set(symbols)].filter((s) => !s.endsWith(".TA") && !s.includes("="));
  if (!others.length || !list.length) return { filled: 0, asked: 0 };
  const from = addDays(today(), -days), rows = await q<{ symbol: string; date: string; close: number }>(`SELECT symbol, date::text AS date, close::float8 AS close FROM prices WHERE symbol = ANY($1) AND date >= $2::date ORDER BY date`, [list, from]);
  const closed = new Set(await getSetting<string[]>("closed_days", [])), deadline = Date.now() + budgetMs;
  let filled = 0, asked = 0;
  const until = lastExpectedSession();
  for (const s of list) {
    if (Date.now() > deadline) break;
    const have = new Map(rows.filter((r) => r.symbol === s).map((r) => [r.date, r.close])), known = [...have.keys()];
    if (known.length < 2) continue;
    const gaps: string[] = [];
    for (let d = addDays(known[0], 1); d <= until; d = addDays(d, 1)) { const w = new Date(d + "T00:00:00Z").getUTCDay(); if (w !== 0 && w !== 6 && !have.has(d) && !closed.has(d)) gaps.push(d); }
    if (!gaps.length) continue;
    for (const p of others.filter((x) => x.supports?.(s) ?? true)) {
      try {
        asked++;
        const bars = new Map((await p.history(s, known[0])).map((b) => [b.date, b.close])), add: { date: string; close: number }[] = [];
        const newest = [...bars.keys()].sort().pop() ?? "";
        for (const g of gaps) {
          const near = known.filter((d) => d < g && bars.has(d)).pop(), c = bars.get(g);
          if (c != null && near) add.push({ date: g, close: (c * have.get(near)!) / bars.get(near)! });
          else if (c == null && near && s === "SPY" && g < newest) closed.add(g);   // after its newest bar the provider may just be late
        }
        if (add.length) { await storeBars(s, add, p.name, false); filled += add.length; }
        break;
      } catch { /* next provider */ }
    }
  }
  await setSetting("closed_days", [...closed].filter((d) => d >= from));
  return { filled, asked };
}

export interface PriceMatrix {
  dates: string[];
  /** USD prices per symbol aligned to `dates`; null before a symbol's first bar. */
  prices: Record<string, (number | null)[]>;
  assets: Record<string, Asset>;
  /** Symbols requested but with no stored history at all. */
  missing: string[];
  /** USD/ILS rate aligned to `dates` (forward-filled); absent when the rate is not stored. */
  fx?: (number | null)[];
  /** S&P 500 index from long before the first date here, for market regimes. */
  market?: { dates: string[]; prices: number[] };
  /** Days each US stock spent in the S&P 500 or the Nasdaq-100. Absent until the lists are loaded. */
  members?: Record<string, [string, string | null][]>;
}
/** Could this have been picked on that day? Stocks only while they were in an index; what has no record always may. */
export function mayPick(m: PriceMatrix, s: string, date: string): boolean {
  const spans = m.members?.[s];
  return !spans || m.assets[s]?.kind !== "stock" || spans.some(([a, z]) => a <= date && (!z || date < z));
}

interface Block { symbol: string; year: number; v: string; days: number[]; closes: number[] }
const kept = new Map<string, Block>();
/** All prices are 37 MB on the wire and the free database allows 5 GB a month, so only years that changed are read again. */
async function readBlocks(symbols: string[], from: number, to: number): Promise<Block[]> {
  const where = `FROM price_blocks WHERE symbol = ANY($1) AND year BETWEEN $2 AND $3`, id = (b: { symbol: string; year: number }) => `${b.symbol}|${b.year}`;
  const now = await q<Block>(`SELECT symbol, year, ctid::text || '/' || xmin::text AS v ${where}`, [symbols, from, to]);
  const stale = now.filter((b) => kept.get(id(b))?.v !== b.v);
  if (stale.length) for (const b of await q<Block>(`SELECT p.symbol, p.year, p.ctid::text || '/' || p.xmin::text AS v, p.days, p.closes FROM price_blocks p JOIN unnest($1::text[], $2::int[]) AS w(s, y) ON p.symbol = w.s AND p.year = w.y`, [stale.map((b) => b.symbol), stale.map((b) => b.year)])) kept.set(id(b), b);
  return now.flatMap((b) => kept.get(id(b)) ?? []);
}

/**
 * Aligned USD price matrix from the stored history. Tel-Aviv quotes (agorot) are converted
 * with the stored USD/ILS series. Gaps are forward-filled (holidays differ between markets).
 */
export async function loadMatrix(opts: { symbols?: string[]; start?: string; end?: string; includeInactive?: boolean } = {}): Promise<PriceMatrix> {
  const all = await listAssets(!opts.includeInactive);
  const wanted = opts.symbols ? all.filter((a) => opts.symbols!.includes(a.symbol)) : all;
  const assets: Record<string, Asset> = Object.fromEntries(wanted.map((a) => [a.symbol, a]));
  const symbols = wanted.map((a) => a.symbol);
  const from = opts.start ? dayNo(opts.start) : -Infinity, to = opts.end ? dayNo(opts.end) : Infinity;
  const blocks = await readBlocks([...symbols, FX_SYMBOL], Number((opts.start ?? "1900").slice(0, 4)), Number((opts.end ?? "2999").slice(0, 4)));
  const raw: Record<string, typeof blocks> = {};
  const daySet = new Set<number>();
  for (const b of blocks) {
    let any = false;
    for (const d of b.days) if (d >= from && d <= to) { any = true; if (b.symbol !== FX_SYMBOL) daySet.add(d); }
    if (any) (raw[b.symbol] ??= []).push(b);
  }
  const days = [...daySet].sort((a, b) => a - b), at = new Map(days.map((d, i) => [d, i])), dates = days.map(dayIso);
  // Holidays are bridged, but a series that simply stops (delisted, or no longer refreshed) ends after two
  // weeks: carried forward forever it would look like a riskless asset and the optimisers would load up on it.
  const ffill = (own: typeof blocks, maxTail = MAX_STALE): (number | null)[] => {
    const col: (number | null)[] = new Array(days.length).fill(null);
    for (const b of own) b.days.forEach((d, k) => { const i = at.get(d); if (i != null) col[i] = b.closes[k]; });
    let last: number | null = null, lastAt = -1;
    for (let i = 0; i < col.length; i++) if (col[i] != null) { last = col[i]; lastAt = i; } else col[i] = last;
    for (let i = lastAt + 1 + maxTail; i < col.length; i++) col[i] = null;
    return col;
  };
  const fx = raw[FX_SYMBOL] ? ffill(raw[FX_SYMBOL], Infinity) : [];
  const prices: Record<string, (number | null)[]> = {};
  const missing: string[] = [];
  for (const s of symbols) {
    if (!raw[s]) { missing.push(s); continue; }
    const col = ffill(raw[s]);
    prices[s] = assets[s].currency === "ILA"
      ? col.map((v, i) => (v != null && fx[i] ? v / 100 / fx[i]! : null))
      : col;
    if (prices[s].every((v) => v == null)) { delete prices[s]; missing.push(s); }
  }
  const index = opts.symbols ? [] : await q<{ days: number[]; closes: number[] }>(`SELECT days, closes FROM price_blocks WHERE symbol = $1 ORDER BY year`, [INDEX_SYMBOL]);
  const market = index.flatMap((b) => b.days.map((d, k) => [d, b.closes[k]] as const)).filter(([d]) => d <= to);
  const members = await memberDays(symbols);
  return { dates, prices, assets, missing, members: Object.keys(members).length ? members : undefined, fx: fx.length ? fx : undefined, market: market.length ? { dates: market.map(([d]) => dayIso(d)), prices: market.map(([, c]) => c) } : undefined };
}

export async function latestCloses(symbols: string[]): Promise<Record<string, { close: number; date: string }>> {
  const rows = await q<{ symbol: string; close: number; date: string }>(
    `SELECT DISTINCT ON (symbol) symbol, close, date FROM prices WHERE symbol = ANY($1) ORDER BY symbol, date DESC`, [symbols]);
  return Object.fromEntries(rows.map((r) => [r.symbol, { close: r.close, date: r.date }]));
}

/** Latest USD price per asset (stored close, converted for Tel-Aviv listings). */
export async function latestUsdPrices(symbols: string[]): Promise<Record<string, { price: number; date: string }>> {
  const assets = Object.fromEntries((await listAssets(false)).map((a) => [a.symbol, a]));
  const closes = await latestCloses([...symbols, FX_SYMBOL]);
  const fx = closes[FX_SYMBOL]?.close;
  const out: Record<string, { price: number; date: string }> = {};
  for (const s of symbols) {
    const c = closes[s];
    if (!c) continue;
    if (assets[s]?.currency === "ILA") { if (fx) out[s] = { price: c.close / 100 / fx, date: c.date }; }
    else out[s] = { price: c.close, date: c.date };
  }
  return out;
}

export interface QuoteOut extends LiveQuote { symbol: string; source: string; asOf?: string }

/** Live quote through the provider chain; falls back to the last stored close (labelled as such), never to invented numbers. */
export async function liveQuote(symbol: string): Promise<QuoteOut | null> {
  for (const p of getProviders()) {
    if (!p.quote) continue;
    try { return { symbol, source: p.name, ...(await p.quote(symbol)) }; } catch { /* next provider */ }
  }
  try {
    const rows = await q<{ close: number; date: string }>("SELECT close, date FROM prices WHERE symbol=$1 ORDER BY date DESC LIMIT 2", [symbol]);
    if (rows.length) return { symbol, source: "stored-close", price: rows[0].close, prevClose: rows[1]?.close ?? rows[0].close, asOf: rows[0].date };
  } catch { /* db not available */ }
  return null;
}

export async function dataHealth() {
  const expected = lastExpectedSession();
  const assets = await listAssets();
  const cov = await q<{ symbol: string; first: string; last: string; n: number; source: string }>(
    `SELECT symbol, min(date) AS first, max(date) AS last, count(*)::int AS n, (array_agg(source ORDER BY date DESC))[1] AS source FROM prices GROUP BY symbol`);
  const covMap = new Map(cov.map((c) => [c.symbol, c]));
  const recent = await q<{ provider: string; ok: boolean; n: number; last: string; error: string | null }>(
    `SELECT provider, ok, count(*)::int AS n, max(ts) AS last, (array_agg(error ORDER BY ts DESC))[1] AS error
     FROM price_fetch_log WHERE ts > now() - interval '2 days' GROUP BY provider, ok`);
  const providers = allProviders().map((p) => {
    const ok = recent.find((r) => r.provider === p.name && r.ok);
    const bad = recent.find((r) => r.provider === p.name && !r.ok);
    return { name: p.name, configured: p.configured(), successes48h: ok?.n ?? 0, failures48h: bad?.n ?? 0, lastSuccess: ok?.last ?? null, lastError: bad?.error ?? null };
  });
  const symbols = [...assets.filter((a) => a.role !== "past").map((a) => a.symbol), FX_SYMBOL].map((s) => {
    const c = covMap.get(s);
    return { symbol: s, bars: c?.n ?? 0, first: c?.first ?? null, last: c?.last ?? null, source: c?.source ?? null, fresh: !!c && c.last >= addDays(expected, -4) };
  });
  return {
    expectedSession: expected,
    providers,
    symbols,
    summary: {
      total: symbols.length,
      withData: symbols.filter((s) => s.bars > 0).length,
      fresh: symbols.filter((s) => s.fresh).length,
      noData: symbols.filter((s) => s.bars === 0).map((s) => s.symbol),
      stale: symbols.filter((s) => s.bars > 0 && !s.fresh).map((s) => s.symbol),
    },
  };
}

/** Store bars pushed from outside the provider chain (an operator loading history from a network where a provider is reachable). */
export async function ingestBars(symbol: string, bars: Bar[], source: string): Promise<{ symbol: string; rows: number; first: string; last: string }> {
  const clean = bars.filter((b) => /^\d{4}-\d{2}-\d{2}$/.test(b.date) && Number.isFinite(b.close) && b.close > 0).sort((a, b) => a.date.localeCompare(b.date));
  if (!clean.length) throw new Error("No valid bars");
  await storeBars(symbol, clean, source, true);
  await logFetch(symbol, source, true, clean.length);
  return { symbol, rows: clean.length, first: clean[0].date, last: clean[clean.length - 1].date };
}
