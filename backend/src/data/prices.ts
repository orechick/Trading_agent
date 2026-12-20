import { q, q1 } from "../db.js";
import { getProviders, allProviders, type Bar, type LiveQuote } from "./providers.js";
import { listAssets, FX_SYMBOL, type Asset } from "./universe.js";

const DAY = 86400000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
export const today = () => iso(new Date());
export const addDays = (date: string, n: number) => iso(new Date(new Date(date + "T00:00:00Z").getTime() + n * DAY));

/** Most recent weekday strictly before today (UTC) — the latest session we can expect a daily close for. */
export function lastExpectedSession(now = new Date()): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - DAY);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setTime(d.getTime() - DAY);
  return iso(d);
}

async function logFetch(symbol: string, provider: string, ok: boolean, rows: number, error?: string) {
  await q("INSERT INTO price_fetch_log(symbol,provider,ok,rows,error) VALUES($1,$2,$3,$4,$5)", [symbol, provider, ok, rows, error?.slice(0, 300) ?? null]);
}

async function storeBars(symbol: string, bars: Bar[], source: string, replace: boolean) {
  if (replace) await q("DELETE FROM prices WHERE symbol=$1", [symbol]);
  for (let i = 0; i < bars.length; i += 1000) {
    const chunk = bars.slice(i, i + 1000);
    await q(
      `INSERT INTO prices(symbol,date,close,source)
       SELECT $1, d::date, c, $2 FROM unnest($3::text[], $4::numeric[]) AS t(d,c)
       ON CONFLICT(symbol,date) DO UPDATE SET close=EXCLUDED.close, source=EXCLUDED.source`,
      [symbol, source, chunk.map((b) => b.date), chunk.map((b) => b.close)],
    );
  }
}

export interface RefreshResult { symbol: string; ok: boolean; provider?: string; rows: number; lastDate?: string; error?: string; skipped?: boolean }

/**
 * Bring one symbol's stored history up to date through the provider chain.
 * Adjusted closes are restated when a dividend is paid, so an incremental fetch whose
 * overlap disagrees with what is stored triggers a full reload instead of a splice.
 */
export async function refreshSymbol(symbol: string, years = 12, force = false): Promise<RefreshResult> {
  const have = await q1<{ last: string | null; n: number }>("SELECT max(date) AS last, count(*)::int AS n FROM prices WHERE symbol=$1", [symbol]);
  const fullFrom = addDays(today(), -Math.round(years * 365.25));
  const last = have?.last ?? null;
  if (!force && last && last >= lastExpectedSession()) return { symbol, ok: true, rows: 0, lastDate: last, skipped: true };

  const errors: string[] = [];
  for (const p of getProviders()) {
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

export async function refreshPrices(symbols?: string[], opts: { years?: number; force?: boolean; concurrency?: number } = {}): Promise<RefreshResult[]> {
  const list = symbols ?? [...(await listAssets()).map((a) => a.symbol), FX_SYMBOL];
  const out: RefreshResult[] = [];
  let i = 0;
  const worker = async () => {
    while (i < list.length) {
      const s = list[i++];
      out.push(await refreshSymbol(s, opts.years, opts.force));
    }
  };
  await Promise.all(Array.from({ length: Math.min(opts.concurrency ?? 4, list.length) }, worker));
  return out;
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
}

/**
 * Aligned USD price matrix from the stored history. Tel-Aviv quotes (agorot) are converted
 * with the stored USD/ILS series. Gaps are forward-filled (holidays differ between markets).
 */
export async function loadMatrix(opts: { symbols?: string[]; start?: string; end?: string } = {}): Promise<PriceMatrix> {
  const all = await listAssets();
  const wanted = opts.symbols ? all.filter((a) => opts.symbols!.includes(a.symbol)) : all;
  const assets: Record<string, Asset> = Object.fromEntries(wanted.map((a) => [a.symbol, a]));
  const symbols = wanted.map((a) => a.symbol);
  const rows = await q<{ symbol: string; date: string; close: number }>(
    `SELECT symbol, date, close FROM prices WHERE symbol = ANY($1) AND date >= $2 AND date <= $3 ORDER BY date`,
    [[...symbols, FX_SYMBOL], opts.start ?? "1900-01-01", opts.end ?? "2999-12-31"],
  );
  const raw: Record<string, Map<string, number>> = {};
  const dateSet = new Set<string>();
  for (const r of rows) {
    (raw[r.symbol] ??= new Map()).set(r.date, r.close);
    if (r.symbol !== FX_SYMBOL) dateSet.add(r.date);
  }
  const dates = [...dateSet].sort();
  const ffill = (m: Map<string, number> | undefined): (number | null)[] => {
    let last: number | null = null;
    return dates.map((d) => { const v = m?.get(d); if (v != null) last = v; return last; });
  };
  const fx = raw[FX_SYMBOL] ? ffill(raw[FX_SYMBOL]) : [];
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
  return { dates, prices, assets, missing, fx: fx.length ? fx : undefined };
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
  const symbols = [...assets.map((a) => a.symbol), FX_SYMBOL].map((s) => {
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
