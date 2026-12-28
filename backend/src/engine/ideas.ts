/**
 * Ideas from outside the optimiser, measured on this app's own prices: a ranked board of candidate mixes over one
 * fixed window, and a log of analyst picks. Everything is in dollars, with dividends, beside SPY over the same days.
 */
import { sameRisk } from "./core.js";
import { q, q1 } from "../db.js";
import { addDays, lastExpectedSession, loadMatrix, refreshSymbol, today, type PriceMatrix } from "../data/prices.js";
import { listAssets, normalizeSymbol } from "../data/universe.js";
import { computeMetrics } from "./metrics.js";
import { cleanWeights, createPortfolio, defaultName, fixedCurve } from "./portfolios.js";

export const BOARD_START = "2024-01-01";
export const BOARD_MONTHS = [3, 6, 12, 36];
export const PICK_MONTHS = [3, 6, 12, 36];
/** A checkpoint before its day has no numbers. After it, a missing return means the security had no price then. */
export interface Checkpoint { months: number; due: string; reached: boolean; ret: number | null; spy: number | null }

/** The same day n months later, or the last day of a shorter month. */
export function addMonths(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number), last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}
/** Last session on or before a day; -1 when there is none. */
const upTo = (dates: string[], day: string) => { let i = -1; while (i + 1 < dates.length && dates[i + 1] <= day) i++; return i; };

export function checkpoints(dates: string[], start: string, months: number[], value: (i: number) => number | null, spy: (i: number) => number | null): Checkpoint[] {
  return months.map((n) => {
    const due = addMonths(start, n), reached = dates.length > 0 && due <= dates[dates.length - 1], i = reached ? upTo(dates, due) : -1;
    return { months: n, due, reached, ret: i >= 0 ? value(i) : null, spy: i >= 0 ? spy(i) : null };
  });
}

// ---------- candidate mixes ----------
export interface BoardRow {
  key: string; kind: "candidate" | "tracked"; id: number; rank: number | null; name: string; source: string | null; url: string | null; note: string | null;
  weights: Record<string, number>; adoptedId: number | null; missing: string[];
  toDate: { ret: number; spy: number; same: number | null } | null; maxDrawdown: number | null; checkpoints: Checkpoint[];
}

/** One mix over the window: bought at the last close up to the start, put back to its weights monthly at 10 bps. */
export function scoreMix(m: PriceMatrix, weights: Record<string, number>, start = BOARD_START): Pick<BoardRow, "toDate" | "maxDrawdown" | "checkpoints" | "missing"> | null {
  const from = upTo(m.dates, start), c = from >= 0 ? fixedCurve(m, weights, from) : null, s = from >= 0 ? fixedCurve(m, { SPY: 1 }, from, false) : null;
  if (!c || !s) return null;
  const T = c.equity.length - 1;
  return { missing: c.missing, toDate: { ret: c.equity[T] - 1, spy: s.equity[T] - 1, same: ((x) => (x ? x.line.equity[x.line.equity.length - 1] - 1 : null))(sameRisk(m, c, c.dates[0], c.dates[T])) }, maxDrawdown: computeMetrics(c.dates, c.equity).maxDrawdown,
    checkpoints: checkpoints(c.dates, start, BOARD_MONTHS, (i) => c.equity[i] - 1, (i) => s.equity[i] - 1) };
}

export async function listBoard() {
  const [mixes, tracked] = await Promise.all([
    q<any>(`SELECT c.*, p.id AS live_id FROM candidate_mixes c LEFT JOIN portfolio_targets p ON p.id = c.adopted_id AND p.deleted_at IS NULL WHERE c.deleted_at IS NULL ORDER BY c.id`),
    q<any>(`SELECT id, name, origin, created_at, weights, explain->'strategy'->>'name' AS strategy FROM portfolio_targets WHERE deleted_at IS NULL AND archived_at IS NULL ORDER BY id DESC LIMIT 50`),
  ]);
  const adopted = new Set(mixes.map((c) => c.live_id)), others = tracked.filter((p) => !adopted.has(p.id));
  const m = await loadMatrix({ start: addDays(BOARD_START, -20), includeInactive: true, symbols: [...new Set(["SPY", "BND", ...[...mixes, ...others].flatMap((r) => Object.keys(r.weights))])] });
  const none = { toDate: null, maxDrawdown: null, checkpoints: [] };
  const rows: BoardRow[] = [
    ...mixes.map((c) => ({ key: `c${c.id}`, kind: "candidate" as const, id: c.id, rank: null, name: c.name, source: c.source, url: c.url, note: c.note, weights: c.weights, adoptedId: c.live_id ?? null, ...(scoreMix(m, c.weights) ?? { ...none, missing: Object.keys(c.weights) }) })),
    ...others.map((p) => ({ key: `p${p.id}`, kind: "tracked" as const, id: p.id, rank: null, name: p.name ?? defaultName(p), source: p.strategy, url: null, note: null, weights: p.weights, adoptedId: p.id, ...(scoreMix(m, p.weights) ?? { ...none, missing: Object.keys(p.weights) }) })),
  ];
  // a mix with a holding that had no price at the start is not the mix as written, so it is shown without a rank
  const fair = (r: BoardRow) => !!r.toDate && !r.missing.length;
  rows.sort((a, b) => Number(fair(b)) - Number(fair(a)) || (b.toDate?.ret ?? -9) - (a.toDate?.ret ?? -9));
  rows.forEach((r, i) => { if (fair(r)) r.rank = i + 1; });
  return { start: BOARD_START, end: m.dates[m.dates.length - 1] ?? null, months: BOARD_MONTHS, spy: scoreMix(m, { SPY: 1 }), rows };
}

const text = (v: unknown, n: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : null);
function link(v: unknown): string | null {
  const s = text(v, 500); if (!s) return null;
  try { const u = new URL(s); if (u.protocol === "http:" || u.protocol === "https:") return u.href; } catch { /* reported below */ }
  throw new Error("The link must start with http:// or https://.");
}

export async function addMix(b: any): Promise<number> {
  const weights = await cleanWeights(b.weights), name = text(b.name, 60) ?? `Mix ${today()}`;
  return (await q1<{ id: number }>(`INSERT INTO candidate_mixes (name, weights, source, url, note) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [name, JSON.stringify(weights), text(b.source, 80), link(b.url), text(b.note, 500)]))!.id;
}
export const removeMix = async (id: number) => (await q(`UPDATE candidate_mixes SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING id`, [id])).length > 0;

/** Start tracking a candidate as a portfolio. Asking twice gives the same portfolio. */
export async function adoptMix(id: number): Promise<number | null> {
  const c = await q1<any>(`SELECT c.*, p.id AS live_id FROM candidate_mixes c LEFT JOIN portfolio_targets p ON p.id = c.adopted_id AND p.deleted_at IS NULL WHERE c.id = $1 AND c.deleted_at IS NULL`, [id]);
  if (!c) return null;
  if (c.live_id) return c.live_id;
  const pid = await createPortfolio({ name: c.name, weights: c.weights });
  await q(`UPDATE candidate_mixes SET adopted_id = $2 WHERE id = $1`, [id, pid]);
  return pid;
}

/** The outside mix to compare with. Added once: removing it from the board keeps it removed. */
export async function seedBoard(): Promise<void> {
  // known and priced, but not active, so the optimiser's own list of funds stays as it was
  await q(`INSERT INTO assets (symbol, name, market, kind, asset_class, currency, active) VALUES ('GOVT', 'US Treasuries, all maturities', 'US', 'etf', 'bond', 'USD', FALSE) ON CONFLICT (symbol) DO NOTHING`);
  await q(`INSERT INTO candidate_mixes (seed, name, weights, source) VALUES ('israel-world', 'Israel + World', $1, 'Muse') ON CONFLICT (seed) DO NOTHING`,
    [JSON.stringify({ "LUMI.TA": 0.25, "TEVA.TA": 0.15, SPY: 0.4, GOVT: 0.2 })]);
}

// ---------- analyst picks ----------
export interface PickRow {
  id: number; symbol: string; name: string; currency: string; analyst: string | null; firm: string | null; url: string; note: string | null; recommendedOn: string;
  entryDate: string | null; entryPrice: number | null; now: { ret: number; spy: number } | null; checkpoints: Checkpoint[];
  /** Logged by the nightly run, with the firm's rating and price target. Picks entered by hand count as "buy". */
  auto: boolean; rating: "buy" | "hold" | "sell" | null; grade: string | null; action: string | null; target: number | null; targetBefore: number | null;
}
export interface Score { of: number; hits: number; excess: number | null }
export interface AnalystRow { analyst: string | null; firm: string | null; picks: number; now: Score; at: (Score & { months: number })[] }

const MAX_GAP = 10;   // days between a recommendation and the first close after it
/** The first full close on or after a day. A day that has not closed yet has none. */
export const firstClose = (symbol: string, day: string) =>
  q1<{ date: string; close: number }>(`SELECT date::text AS date, close FROM prices WHERE symbol = $1 AND date >= $2::date AND date <= $3::date ORDER BY date LIMIT 1`, [symbol, day, lastExpectedSession()]);

export async function addPick(b: any): Promise<number> {
  const symbol = normalizeSymbol(String(b.symbol ?? "")), analyst = text(b.analyst, 80), firm = text(b.firm, 80), url = link(b.url), day = String(b.recommendedOn ?? today());
  if (!symbol) throw new Error("Enter a ticker such as NVDA or LUMI.TA.");
  if (!analyst && !firm) throw new Error("Enter the analyst or the firm.");
  if (!url) throw new Error("Add a link to the recommendation.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day)) || day > today()) throw new Error("The recommendation date must be a day up to today.");
  if (!(await listAssets(false)).some((a) => a.symbol === symbol)) {
    // priced for this log only; the optimiser does not get a new stock because an analyst named it
    const il = symbol.endsWith(".TA");
    await q(`INSERT INTO assets (symbol, name, market, kind, asset_class, currency, active) VALUES ($1, $1, $2, 'stock', 'equity', $3, FALSE) ON CONFLICT (symbol) DO NOTHING`, [symbol, il ? "IL" : "US", il ? "ILA" : "USD"]);
    const r = await refreshSymbol(symbol, 12, true);
    if (!r.ok) { await q(`DELETE FROM assets WHERE symbol = $1 AND NOT active`, [symbol]); throw new Error(`No price source has data for ${symbol}.`); }
  } else await refreshSymbol(symbol);
  const e = await firstClose(symbol, day);
  if (e ? e.date > addDays(day, MAX_GAP) : day < addDays(today(), -MAX_GAP)) throw new Error(`There is no stored price for ${symbol} near ${day}.`);
  try {
    return (await q1<{ id: number }>(`INSERT INTO analyst_picks (symbol, analyst, firm, url, note, recommended_on, entry_date, entry_price) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [symbol, analyst, firm, url, text(b.note, 500), day, e?.date ?? null, e?.close ?? null]))!.id;
  } catch (err: any) { if (err?.code === "23505") throw new Error("This recommendation is already in the log."); throw err; }
}
export const removePick = async (id: number) => (await q(`UPDATE analyst_picks SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING id`, [id])).length > 0;

/** Which way a pick has to go to be right: a buy ahead of SPY, a sell behind it. A hold makes no claim and is not scored. */
const claim = (p: { auto?: boolean; rating?: string | null }) => (p.rating === "sell" ? -1 : p.rating === "buy" || (!p.auto && p.rating == null) ? 1 : 0);
const score = (list: { sign: number; at: { ret: number | null; spy: number | null } | null }[]): Score => {
  const d = list.flatMap(({ sign, at: x }) => (sign && x && x.ret != null && x.spy != null ? [sign * (x.ret - x.spy)] : []));
  return { of: d.length, hits: d.filter((x) => x > 0).length, excess: d.length ? d.reduce((a, b) => a + b, 0) / d.length : null };
};
/** Per analyst: how often a pick went the right way against SPY at each checkpoint, and by how much on average. */
export function analystScores(picks: (Pick<PickRow, "analyst" | "firm" | "now" | "checkpoints"> & Partial<Pick<PickRow, "auto" | "rating">>)[]): AnalystRow[] {
  const by = new Map<string, typeof picks>();
  for (const p of picks) { const k = `${p.analyst ?? ""}|${p.firm ?? ""}`.toLowerCase(); by.set(k, [...(by.get(k) ?? []), p]); }
  return [...by.values()].map((g) => ({ analyst: g[0].analyst, firm: g[0].firm, picks: g.length, now: score(g.map((p) => ({ sign: claim(p), at: p.now }))), at: PICK_MONTHS.map((months) => ({ months, ...score(g.map((p) => ({ sign: claim(p), at: p.checkpoints.find((c) => c.months === months && c.reached) ?? null }))) })) }))
    .sort((a, b) => b.now.of - a.now.of || b.picks - a.picks || (b.now.excess ?? -9) - (a.now.excess ?? -9));
}

const SHOWN = 300;   // rows sent to the page; every logged pick counts in the hit rates
export async function listPicks(): Promise<{ asOf: string | null; months: number[]; picks: PickRow[]; total: number; analysts: AnalystRow[] }> {
  const rows = await q<any>(`SELECT p.*, p.recommended_on::text AS day, coalesce(p.entry_from, p.recommended_on)::text AS from_day, p.entry_date::text AS entry, a.name AS asset_name, a.currency FROM analyst_picks p JOIN assets a USING (symbol) WHERE p.deleted_at IS NULL ORDER BY p.recommended_on DESC, p.id DESC LIMIT 5000`);
  if (!rows.length) return { asOf: null, months: PICK_MONTHS, picks: [], total: 0, analysts: [] };
  for (const r of rows) if (!r.entry) { // logged before that day's close was in
    const e = await firstClose(r.symbol, r.from_day); if (!e) continue;
    await q(`UPDATE analyst_picks SET entry_date = $2, entry_price = $3 WHERE id = $1`, [r.id, e.date, e.close]); r.entry = e.date; r.entry_price = e.close;
  }
  const first = rows.reduce((a, r) => (r.day < a ? r.day : a), today());
  const m = await loadMatrix({ start: addDays(first, -20), includeInactive: true, symbols: [...new Set(["SPY", ...rows.map((r) => r.symbol)])] }), T = m.dates.length - 1;
  const picks = rows.map((r): PickRow => {
    const from = r.entry ? upTo(m.dates, r.entry) : -1;
    const since = (s: string) => (i: number) => { const a = m.prices[s]?.[from], z = m.prices[s]?.[i]; return a != null && z != null ? z / a - 1 : null; };
    const ret = from >= 0 ? since(r.symbol)(T) : null, spy = from >= 0 ? since("SPY")(T) : null;
    return { id: r.id, symbol: r.symbol, name: r.asset_name, currency: r.currency, analyst: r.analyst, firm: r.firm, url: r.url, note: r.note, recommendedOn: r.day, entryDate: r.entry, entryPrice: r.entry_price == null ? null : Number(r.entry_price),
      now: ret != null && spy != null && T > from ? { ret, spy } : null, checkpoints: checkpoints(from >= 0 ? m.dates : [], r.entry ?? r.day, PICK_MONTHS, since(r.symbol), since("SPY")),
      auto: r.auto, rating: r.rating, grade: r.grade, action: r.action, target: r.target == null ? null : Number(r.target), targetBefore: r.target_before == null ? null : Number(r.target_before) };
  });
  return { asOf: m.dates[T] ?? null, months: PICK_MONTHS, picks: [...picks.filter((p) => !p.auto), ...picks.filter((p) => p.auto)].slice(0, SHOWN), total: picks.length, analysts: analystScores(picks) };
}
