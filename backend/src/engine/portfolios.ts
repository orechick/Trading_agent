/**
 * The portfolio book: every proposal the system or the investor creates, how it has done since it was saved,
 * how the same weights would have done over a chosen past period, and which ones move to the archive.
 */
import { q, q1, getSetting, setSetting } from "../db.js";
import { addDays, loadMatrix, today, type PriceMatrix } from "../data/prices.js";
import { listAssets, normalizeSymbol } from "../data/universe.js";
import { computeMetrics, type Metrics } from "./metrics.js";
import { downsample, indexOnOrAfter } from "./backtest.js";
import { capitalUsd, getProfile } from "./learning.js";
import { pricesUpdatedAt, valuePortfolios, type Money } from "./valuation.js";

export interface BookSettings { periodYears: number; autoArchive: boolean; maxActive: number }
const DEFAULT_BOOK: BookSettings = { periodYears: 3, autoArchive: true, maxActive: 15 };
export const PERIODS = [1, 3, 5, 10];
export const getBook = async (): Promise<BookSettings> => ({ ...DEFAULT_BOOK, ...(await getSetting<Partial<BookSettings>>("book", {})) });
export async function saveBook(b: any): Promise<BookSettings> {
  const cur = await getBook();
  const next: BookSettings = {
    periodYears: PERIODS.includes(Number(b?.periodYears)) ? Number(b.periodYears) : cur.periodYears,
    autoArchive: typeof b?.autoArchive === "boolean" ? b.autoArchive : cur.autoArchive,
    maxActive: Number.isFinite(Number(b?.maxActive)) ? Math.max(3, Math.min(50, Math.round(Number(b.maxActive)))) : cur.maxActive,
  };
  await setSetting("book", next);
  return next;
}

export interface FixedResult { metrics: Metrics; equity: { date: string; value: number }[]; coverage: number; missing: string[]; benchmark: Metrics | null; benchmarkEquity: { date: string; value: number }[]; spy: Metrics | null }

/** Daily value of fixed weights, put back to target at the start of each month (10 bps on what is traded). */
export function fixedCurve(m: PriceMatrix, weights: Record<string, number>, from: number, rebalance = true, costBps = 10): { dates: string[]; equity: number[]; coverage: number; missing: string[] } | null {
  const total = Object.values(weights).reduce((a, b) => a + b, 0);
  const have = Object.entries(weights).filter(([s, w]) => w > 0 && m.prices[s]?.[from] != null);
  const covered = have.reduce((a, [, w]) => a + w, 0);
  if (total <= 0 || covered <= 0 || m.dates.length - from < 2) return null;
  // cash in the plan stays cash; holdings with no price yet are spread over the others and reported
  const k = Math.min(1, total) / covered, target = have.map(([s, w]) => [s, w * k] as const), cashW = 1 - Math.min(1, total);
  let nav = 1, cash = cashW, h = target.map(([, w]) => w);
  const dates = [m.dates[from]], equity = [1];
  for (let t = from + 1; t < m.dates.length; t++) {
    h = h.map((v, i) => { const c = m.prices[target[i][0]], a = c[t - 1], b = c[t]; return a != null && b != null && a > 0 ? (v * b) / a : v; });
    nav = cash + h.reduce((a, b) => a + b, 0);
    if (rebalance && m.dates[t].slice(0, 7) !== m.dates[t - 1].slice(0, 7)) {
      nav -= h.reduce((a, v, i) => a + Math.abs(v - target[i][1] * nav), 0) * (costBps / 10000);
      h = target.map(([, w]) => w * nav); cash = cashW * nav;
    }
    dates.push(m.dates[t]); equity.push(nav);
  }
  return { dates, equity, coverage: covered / total, missing: Object.keys(weights).filter((s) => weights[s] > 0 && m.prices[s]?.[from] == null) };
}

/** The plain alternative at the same risk: the portfolio's stock-like share in SPY and the rest in BND. */
export function matchedBenchmark(m: PriceMatrix, weights: Record<string, number>): Record<string, number> {
  let risky = 0, all = 0;
  for (const [s, w] of Object.entries(weights)) { all += w; if (m.assets[s]?.asset_class !== "bond") risky += w; }
  const share = all > 0 ? risky / all : 1;
  return { SPY: share, BND: 1 - share };
}

export function backtestFixed(m: PriceMatrix, weights: Record<string, number>, years: number): FixedResult | null {
  if (!m.dates.length) return null;
  const from = indexOnOrAfter(m.dates, addDays(m.dates[m.dates.length - 1], -Math.round(years * 365.25)));
  const c = fixedCurve(m, weights, from);
  if (!c || c.dates.length < 40) return null;
  const b = fixedCurve(m, matchedBenchmark(m, weights), from), s = fixedCurve(m, { SPY: 1 }, from);
  return { spy: s ? computeMetrics(s.dates, s.equity) : null, metrics: computeMetrics(c.dates, c.equity), equity: downsample(c.dates, c.equity), coverage: c.coverage, missing: c.missing,
    benchmark: b ? computeMetrics(b.dates, b.equity) : null, benchmarkEquity: b ? downsample(b.dates, b.equity) : [] };
}

/** What actually happened since the portfolio was saved: buy and hold from the last close at that time. */
export function sinceSaved(m: PriceMatrix, weights: Record<string, number>, savedOn: string) {
  let from = -1; for (let i = 0; i < m.dates.length && m.dates[i] <= savedOn; i++) from = i;
  if (from < 0) return null;
  const c = fixedCurve(m, weights, from, false);
  if (!c) return { start: m.dates[from], days: 0, ret: 0, benchmark: 0, spy: 0 as number | null, equity: [] as { date: string; value: number }[], drift: {} as Record<string, number>, holdings: [] as { symbol: string; weight: number; ret: number; contribution: number }[] };
  const b = fixedCurve(m, matchedBenchmark(m, weights), from, false), spy = fixedCurve(m, { SPY: 1 }, from, false);
  const T = m.dates.length - 1, nav = c.equity[c.equity.length - 1], drift: Record<string, number> = {};
  for (const [s, w] of Object.entries(weights)) { const a = m.prices[s]?.[from], z = m.prices[s]?.[T] ?? null; if (a != null && z != null) drift[s] = (w * z) / a / nav; }
  // bought once and held, so each holding's share of the result is its weight times its own return, and they add up to the total
  const total = Object.values(weights).reduce((x, y) => x + y, 0), k = Math.min(1, total) / (c.coverage * total);
  const holdings = Object.entries(weights).filter(([s, w]) => w > 0 && m.prices[s]?.[from] != null).map(([symbol, w]) => {
    const p = m.prices[symbol]; let z = p[from]!; for (let t = from + 1; t <= T && p[t] != null; t++) z = p[t]!;
    const ret = z / p[from]! - 1; return { symbol, weight: w * k, ret, contribution: w * k * ret };
  });
  // the calendar moves on when any market trades; without a new price for these holdings there is no result yet
  const days = holdings.some((h) => h.ret !== 0) ? c.dates.length - 1 : 0;
  return { holdings, start: c.dates[0], days, ret: nav - 1, benchmark: b ? b.equity[b.equity.length - 1] - 1 : null, spy: spy ? spy.equity[spy.equity.length - 1] - 1 : null, equity: downsample(c.dates, c.equity, 120), drift };
}

const matrixFor = async (years: number, symbols: Iterable<string>) => loadMatrix({ start: addDays(today(), -Math.round(years * 365.25) - 20), symbols: [...new Set([...symbols, "SPY", "BND"])], includeInactive: true });

export interface BookRow {
  id: number; name: string; origin: string; status: string; pinned: boolean; reviewer: string | null; note: string | null; strategy: string; riskLevel: number; createdAt: string;
  archivedAt: string | null; archiveReason: string | null; parentId: number | null; top: { symbol: string; weight: number }[]; holdings: number;
  score: { cagr: number; sharpe: number; vol: number; maxDrawdown: number; benchmarkCagr: number | null; spyCagr: number | null; coverage: number; spark: number[] } | null;
  live: Omit<Money, "holdings"> & { best: Money["holdings"][number] | null; worst: Money["holdings"][number] | null };
}

export async function listBook(view: "active" | "archive" = "active", years?: number): Promise<{ settings: BookSettings; portfolios: BookRow[]; counts: { active: number; archive: number }; updatedAt: string | null }> {
  const settings = await getBook(), y = years ?? settings.periodYears;
  const rows = await q<any>(`SELECT * FROM portfolio_targets WHERE deleted_at IS NULL AND archived_at IS ${view === "archive" ? "NOT NULL" : "NULL"} ORDER BY id DESC LIMIT 100`);
  const counts = (await q1<any>(`SELECT count(*) FILTER (WHERE archived_at IS NULL)::int AS active, count(*) FILTER (WHERE archived_at IS NOT NULL)::int AS archive FROM portfolio_targets WHERE deleted_at IS NULL`))!;
  const m = rows.length ? await matrixFor(y, rows.flatMap((r) => Object.keys(r.weights))) : null, money = await valuePortfolios(rows);
  const portfolios = rows.map((r): BookRow => {
    const s = m && backtestFixed(m, r.weights, y), { holdings: parts, ...live } = money.get(r.id)!, ranked = [...parts].sort((a, b) => b.contribution - a.contribution);
    const w = Object.entries(r.weights as Record<string, number>).sort((a, b) => b[1] - a[1]);
    return {
      id: r.id, name: r.name ?? defaultName(r), origin: r.origin, status: r.status, pinned: r.pinned, reviewer: r.explain?.analyst?.provider ?? null, note: r.note, strategy: r.explain?.strategy?.name ?? r.strategy_key, riskLevel: r.risk_level,
      createdAt: r.created_at, archivedAt: r.archived_at, archiveReason: r.archive_reason, parentId: r.parent_id, top: w.slice(0, 5).map(([symbol, weight]) => ({ symbol, weight })), holdings: w.length,
      score: s ? { cagr: s.metrics.cagr, sharpe: s.metrics.sharpe, vol: s.metrics.vol, maxDrawdown: s.metrics.maxDrawdown, benchmarkCagr: s.benchmark?.cagr ?? null, spyCagr: s.spy?.cagr ?? null, coverage: s.coverage, spark: thin(s.equity.map((e) => e.value), 40) } : null,
      live: { ...live, best: ranked[0]?.contribution > 0 ? ranked[0] : null, worst: ranked[ranked.length - 1]?.contribution < 0 ? ranked[ranked.length - 1] : null },
    };
  });
  return { settings, portfolios, counts, updatedAt: await pricesUpdatedAt() };
}
const thin = (v: number[], n: number) => (v.length <= n ? v : Array.from({ length: n }, (_, i) => v[Math.round((i * (v.length - 1)) / (n - 1))]));
export const defaultName = (r: any) => `${r.origin === "daily" ? "Daily" : "Portfolio"} ${new Date(r.created_at).toISOString().slice(0, 10)}`;

/** Clean a hand-made weight list: known symbols, positive numbers, percent or fractions; the total is scaled to 100%. */
export async function cleanWeights(raw: any): Promise<Record<string, number>> {
  if (!raw || typeof raw !== "object") throw new Error("Weights are required.");
  const known = new Set((await listAssets(false)).map((a) => a.symbol)), out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    const s = normalizeSymbol(k), w = Number(v);
    if (!s || !known.has(s)) throw new Error(`${k} is not in the universe. Add it in Market first.`);
    if (!Number.isFinite(w) || w < 0) throw new Error(`The weight of ${s} must be zero or more.`);
    if (w > 0) out[s] = (out[s] ?? 0) + w;
  }
  const total = Object.values(out).reduce((a, b) => a + b, 0);
  if (!Object.keys(out).length) throw new Error("Add at least one holding.");
  if (Object.keys(out).length > 60) throw new Error("A portfolio can hold up to 60 securities.");
  for (const s of Object.keys(out)) out[s] /= total;
  return out;
}

export async function createPortfolio(b: any): Promise<number> {
  const weights = await cleanWeights(b.weights), profile = await getProfile(), cap = await capitalUsd(profile);
  const strategy = typeof b.strategyKey === "string" ? await q1<any>(`SELECT key, name, family, origin, rationale FROM strategies WHERE key = $1`, [b.strategyKey]) : null;
  const parent = Number.isInteger(b.parentId) ? await q1<any>(`SELECT id, origin FROM portfolio_targets WHERE id = $1 AND deleted_at IS NULL`, [b.parentId]) : null;
  const name = String(b.name ?? "").trim().slice(0, 60) || null;
  const explain = { strategy: strategy ? { ...strategy } : { key: "custom", name: "My own mix", family: "custom" } };
  const row = await q1<{ id: number }>(
    `INSERT INTO portfolio_targets (risk_level, horizon_days, capital_usd, strategy_key, weights, base_weights, metrics, forecast, explain, name, origin, pinned, parent_id)
     VALUES ($1,$2,$3,$4,$5,$5,'{}','{}',$6,$7,$8,TRUE,$9) RETURNING id`,
    [Math.max(1, Math.min(10, Math.round(Number(b.riskLevel) || profile.riskLevel))), profile.horizonDays, cap.usd, strategy?.key ?? "custom", JSON.stringify(weights), JSON.stringify(explain), name, strategy && !parent ? "optimizer" : "custom", parent?.id ?? null]);
  // an edited copy of your own mix replaces it; system portfolios stay as they were
  if (parent?.origin === "custom" && b.replace !== false) await setArchived(parent.id, true, "Replaced by an edited version");
  return row!.id;
}

/** Deleting hides a portfolio from every list; the row stays, so it can be undone and its forecasts can still be graded. */
export async function deletePortfolio(id: number): Promise<{ wasActive: boolean } | null> {
  const r = await q1<{ was: string }>(`UPDATE portfolio_targets t SET deleted_at = now(), status = CASE WHEN t.status = 'active' THEN 'superseded' ELSE t.status END FROM (SELECT id, status AS was FROM portfolio_targets WHERE id = $1 FOR UPDATE) o WHERE t.id = o.id AND t.deleted_at IS NULL RETURNING o.was`, [id]);
  return r ? { wasActive: r.was === "active" } : null;
}
/** Bring a deleted portfolio back as it was, for an hour. If it was the chosen one it is chosen again, unless another took its place. */
export async function undoDelete(id: number, wasActive = false): Promise<boolean> {
  return (await q(`UPDATE portfolio_targets SET deleted_at = NULL, status = CASE WHEN $2 AND NOT EXISTS (SELECT 1 FROM portfolio_targets WHERE status = 'active' AND deleted_at IS NULL) THEN 'active' ELSE status END
                   WHERE id = $1 AND NOT draft AND deleted_at > now() - interval '1 hour' RETURNING id`, [id, wasActive])).length > 0;
}
/** A search result is kept out of the lists until the investor tracks it, and counts from that day. */
export const hideDraft = (id: number) => q(`UPDATE portfolio_targets SET deleted_at = now(), draft = TRUE WHERE id = $1`, [id]);
export async function trackDraft(id: number): Promise<boolean> {
  await q(`UPDATE portfolio_targets SET deleted_at = NULL, draft = FALSE, created_at = now(), pinned = TRUE WHERE id = $1 AND draft`, [id]);
  return !!(await q1(`SELECT 1 FROM portfolio_targets WHERE id = $1 AND deleted_at IS NULL`, [id]));
}

export async function setArchived(id: number, archived: boolean, reason = "Archived by you"): Promise<boolean> {
  const r = archived
    ? await q(`UPDATE portfolio_targets SET archived_at = now(), archive_reason = $2 WHERE id = $1 AND archived_at IS NULL AND deleted_at IS NULL RETURNING id`, [id, reason])
    // restored by hand means keep it: pinned portfolios are never archived automatically
    : await q(`UPDATE portfolio_targets SET archived_at = NULL, archive_reason = NULL, pinned = TRUE WHERE id = $1 AND deleted_at IS NULL RETURNING id`, [id]);
  return r.length > 0;
}

/**
 * After each daily run: portfolios the system made that trail the plain benchmark over the default period go to
 * the archive, then the weakest beyond the list limit. Pinned, active and today's portfolios are never touched.
 */
export async function archiveWeak(newest: number[] = []): Promise<{ id: number; name: string; reason: string }[]> {
  const { settings, portfolios } = await listBook("active");
  if (!settings.autoArchive) return [];
  const eligible = portfolios.filter((p) => ["daily", "reviewed"].includes(p.origin) && !p.pinned && p.status !== "active" && !newest.includes(p.id) && p.score);
  const pc = (x: number) => `${(x * 100).toFixed(1)}%`, out: { id: number; name: string; reason: string }[] = [];
  for (const p of eligible) if (p.score!.benchmarkCagr != null && p.score!.cagr < p.score!.benchmarkCagr)
    out.push({ id: p.id, name: p.name, reason: `${pc(p.score!.cagr)} a year over ${settings.periodYears}y, below the ${pc(p.score!.benchmarkCagr)} of a plain SPY/BND mix` });
  const gone = new Set(out.map((o) => o.id)), left = eligible.filter((p) => !gone.has(p.id)).sort((a, b) => a.score!.sharpe - b.score!.sharpe);
  let over = portfolios.length - gone.size - settings.maxActive;
  for (const p of left) { if (over-- <= 0) break; out.push({ id: p.id, name: p.name, reason: `Lowest risk-adjusted return over ${settings.periodYears}y with more than ${settings.maxActive} portfolios in the list` }); }
  for (const o of out) await setArchived(o.id, true, o.reason);
  return out;
}

/** What tonight's run did against the portfolio followed before, kept for the feed. `id` is the portfolio followed from now on. */
export async function recordDaily(id: number, archived: { id: number; name: string; reason: string }[], review: object | null = null, step: { decision?: object; previousId?: number | null; candidateId?: number | null } = {}) {
  const one = (x: number | null | undefined) => (x ? q1<any>(`SELECT id, weights, name, origin, created_at, explain FROM portfolio_targets WHERE id = $1`, [x]) : null);
  const cur = await one(id), prev = step.previousId !== undefined ? await one(step.previousId) : await q1<any>(`SELECT id, weights FROM portfolio_targets WHERE origin = 'daily' AND id < $1 ORDER BY id DESC LIMIT 1`, [id]);
  if (!cur) return;
  const a = cur.weights as Record<string, number>, b = (prev?.weights ?? {}) as Record<string, number>;
  const detail = {
    targetId: id, name: cur.name ?? defaultName(cur), strategy: cur.explain?.strategy?.name ?? null, previousId: prev?.id ?? null,
    added: Object.keys(a).filter((s) => !b[s]).sort((x, y) => a[y] - a[x]).slice(0, 12), removed: prev ? Object.keys(b).filter((s) => !a[s]).slice(0, 12) : [],
    changed: prev ? Object.keys(a).filter((s) => b[s] && Math.abs(a[s] - b[s]) >= 0.01).map((s) => ({ symbol: s, from: b[s], to: a[s] })).slice(0, 12) : [], archived, review, decision: step.decision ?? null, candidateId: step.candidateId ?? null,
  };
  await q(`INSERT INTO learning_log (kind, detail) VALUES ('daily_portfolio', $1)`, [JSON.stringify(detail)]);
}

export async function comparePortfolios(ids: number[], years: number) {
  const rows = await q<any>(`SELECT * FROM portfolio_targets WHERE id = ANY($1) AND deleted_at IS NULL`, [ids]);
  if (!rows.length) return { portfolios: [] };
  const m = await matrixFor(years, rows.flatMap((r) => Object.keys(r.weights)));
  return { years, portfolios: ids.map((id) => rows.find((r) => r.id === id)).filter(Boolean).map((r) => ({ id: r.id, name: r.name ?? defaultName(r), weights: r.weights, result: backtestFixed(m, r.weights, years) })) };
}
export async function portfolioRow(id: number) { return q1<any>(`SELECT * FROM portfolio_targets WHERE id = $1 AND deleted_at IS NULL`, [id]); }
export async function portfolioPerformance(r: any, years: number) {
  const m = await matrixFor(years, Object.keys(r.weights));
  return { years, backtest: backtestFixed(m, r.weights, years) };
}
