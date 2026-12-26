/**
 * What was tried in Build. Every backtest is stored with its settings and result, so it can be opened, compared and
 * tracked later, and the form itself is kept as a draft. None of this touches the nightly settings.
 */
import { q, q1, getSetting, setSetting } from "../db.js";
import { loadMatrix } from "../data/prices.js";
import { applyWealth } from "../wealth/limits.js";
import { wealthRule } from "../wealth/view.js";
import { drawdownBudget, type Metrics } from "./metrics.js";
import type { RegionMix } from "./regions.js";
import { capitalUsd, getProfile, paperState, type Profile } from "./learning.js";
import { createPortfolio, trackDraft } from "./portfolios.js";
import { currentWeights, loadPool } from "./scenarios.js";
import { followed, profileKey, switchCost } from "./switching.js";
import { plainName } from "./strategies.js";

export interface BuildSettings { riskLevel: number; horizonDays: number; learnUntilYear: number | null; mix: RegionMix | null; maxStock: number; capital: { usd: number; ils: number } | null; pick: string }
/** One portfolio on offer: its place in the ranking, how it did on the days the choice never saw, and what it holds. */
export interface BuildOption { place: number; key: string; name: string; riskLevel: number; score: number | null; metrics: Metrics | null; weights: Record<string, number>; models?: number | null }

export const settingsOf = (p: Profile, pick = ""): BuildSettings => ({ riskLevel: p.riskLevel, horizonDays: p.horizonDays, learnUntilYear: p.learnUntilYear, mix: p.mix, maxStock: p.maxStock, capital: p.capital, pick });

export const getDraft = () => getSetting<{ value: unknown; at: string } | null>("build_draft", null);
export const saveDraft = (value: unknown) => setSetting("build_draft", { value, at: new Date().toISOString() });

export async function saveBuild(settings: BuildSettings, result: { options: BuildOption[] } & Record<string, unknown>, targetId: number): Promise<number> {
  return (await q1<{ id: number }>(`INSERT INTO build_runs (settings, result, target_id) VALUES ($1, $2, $3) RETURNING id`, [JSON.stringify(settings), JSON.stringify(result), targetId]))!.id;
}

/** Backtests made before runs were kept: what is still known about them comes from the portfolio each one left behind. */
export async function seedBuilds(): Promise<void> {
  await q(`INSERT INTO build_runs (settings, result, target_id, tracked, created_at)
    SELECT jsonb_build_object('riskLevel', risk_level, 'horizonDays', horizon_days, 'learnUntilYear', left(explain#>>'{selection,learnUntil}', 4)::int, 'mix', explain#>'{selection,mix}', 'maxStock', explain#>'{selection,maxStock}', 'capital', NULL, 'pick', ''),
      jsonb_build_object('learnUntil', explain#>'{selection,learnUntil}', 'tested', explain#>'{selection,strategiesTested}', 'rank', explain->'unseenRank', 'spy', explain->'spy', 'matched', jsonb_build_object('metrics', explain->'matched'), 'forward', explain->'forward',
        'options', jsonb_build_array(jsonb_build_object('place', 1, 'key', strategy_key, 'name', explain#>>'{strategy,name}', 'riskLevel', risk_level, 'score', explain#>'{strategy,score}', 'metrics', metrics->'test', 'weights', weights, 'models', explain#>'{committee,consensusScore}'))),
      id, CASE WHEN draft THEN '{}'::jsonb ELSE jsonb_build_object('1', id) END, created_at
    FROM portfolio_targets t WHERE origin = 'optimizer' AND explain ? 'selection' AND (draft OR deleted_at IS NULL) AND NOT EXISTS (SELECT 1 FROM build_runs b WHERE b.target_id = t.id)`);
}

/** Places whose portfolio is still tracked. */
async function stillTracked(maps: Record<string, number>[]): Promise<Set<number>> {
  const ids = maps.flatMap((m) => Object.values(m));
  return new Set((await q<{ id: number }>(`SELECT id FROM portfolio_targets WHERE id = ANY($1) AND deleted_at IS NULL`, [ids])).map((r) => r.id));
}
const only = (m: Record<string, number>, alive: Set<number>) => Object.fromEntries(Object.entries(m).filter(([, id]) => alive.has(id)));

export async function listBuilds(limit = 200) {
  const rows = await q<any>(`SELECT id, created_at, settings, tracked, result->'options'->0 AS top, (result#>>'{spy,cagr}')::float8 AS spy, result->>'learnUntil' AS learn_until, jsonb_array_length(result->'options') AS options FROM build_runs ORDER BY created_at DESC, id DESC LIMIT $1`, [limit]);
  const alive = await stillTracked(rows.map((r) => r.tracked));
  return rows.map((r) => {
    const m = r.top?.metrics as Metrics | null, w = Object.entries((r.top?.weights ?? {}) as Record<string, number>).sort((a, b) => b[1] - a[1]);
    return { id: r.id as number, createdAt: r.created_at as string, settings: r.settings as BuildSettings, tracked: Object.keys(only(r.tracked, alive)).length > 0,
      top: r.top && { name: r.top.name as string, score: r.top.score as number | null, cagr: m?.cagr ?? null, spy: r.spy as number | null, sharpe: m?.sharpe ?? null, vol: m?.vol ?? null, maxDrawdown: m?.maxDrawdown ?? null, from: m?.start ?? null, to: m?.end ?? null, holdings: w.length, weights: w.slice(0, 6).map(([symbol, weight]) => ({ symbol, weight })) } };
  });
}

/**
 * How often the same later years were looked at: different settings whose test covers most of the days this one covers.
 * The more backtests are compared on the same years, the more likely the best of them is only luck.
 */
export async function looksAt(learnUntilYear: number | null): Promise<number> {
  return (await q1<{ n: number }>(`SELECT count(DISTINCT settings - 'capital')::int AS n FROM build_runs WHERE coalesce((settings->>'learnUntilYear')::int, 9999) BETWEEN $1::int - 1 AND $1::int + 1`, [learnUntilYear ?? 9999]))?.n ?? 0;
}

/** One stored backtest, with what moving the followed portfolio to each option would take today. */
export async function openBuild(id: number) {
  const r = await q1<any>(`SELECT * FROM build_runs WHERE id = $1`, [id]); if (!r) return null;
  const [paper, profile, alive] = [await paperState(), await getProfile(), await stillTracked([r.tracked])];
  const moves = paper ? (r.result.options as BuildOption[]).map((o) => switchCost(paper.positions, paper.cash, o.weights, profile.taxRate)) : null;
  return { id: r.id as number, createdAt: r.created_at as string, settings: r.settings as BuildSettings, ...r.result, dropLimit: drawdownBudget(r.settings.riskLevel), tracked: only(r.tracked, alive), moves, looks: await looksAt(r.settings.learnUntilYear ?? null) };
}

/** Track one option of a stored backtest. Asking twice gives the same portfolio. */
export async function trackBuild(id: number, place: number): Promise<number | null> {
  const r = await q1<any>(`SELECT * FROM build_runs WHERE id = $1`, [id]), o = (r?.result.options as BuildOption[] | undefined)?.find((x) => x.place === place); if (!r || !o) return null;
  const known = only(r.tracked, await stillTracked([r.tracked]))[String(place)]; if (known) return known;
  const first = r.result.options[0].place === place;
  let pid = first && r.target_id && (await trackDraft(r.target_id)) ? (r.target_id as number) : null;
  if (!pid) {
    pid = await createPortfolio({ name: plainName(o.name).slice(0, 60), weights: o.weights, strategyKey: o.key, riskLevel: o.riskLevel });
    const s = r.settings as BuildSettings;
    if (s.capital) await q(`UPDATE portfolio_targets SET horizon_days = $2, capital_usd = $3 WHERE id = $1`, [pid, s.horizonDays, (await capitalUsd({ ...(await getProfile()), capital: s.capital })).usd]);
  }
  await q(`UPDATE build_runs SET tracked = tracked || jsonb_build_object($2::text, $3::int) WHERE id = $1`, [id, String(place), pid]);
  return pid;
}

/** What the followed portfolio would have to trade to follow these settings: its strategy stays, its limits change. */
export async function previewSettings(p: Profile) {
  const f = await followed(), rule = await wealthRule().catch(() => null);
  if (!f || f.dropped) return { following: false as const };
  if (f.settings === profileKey(p, rule?.avoid)) return { following: true as const, same: true, strategy: f.strategyName, turnover: 0, costUsd: 0, taxUsd: 0 };
  const m = await loadMatrix(), pool = await loadPool(), spec = pool.find((s) => s.key === f.strategyKey), paper = await paperState();
  if (!spec || !paper) return { following: true as const, same: false, strategy: f.strategyName, turnover: null, costUsd: null, taxUsd: null };
  const { nav: _nav, ...move } = switchCost(paper.positions, paper.cash, applyWealth(currentWeights(m, spec, pool, p.riskLevel, p.mix, p.maxStock), m, rule).weights, p.taxRate);
  return { following: true as const, same: false, strategy: f.strategyName, ...move };
}
