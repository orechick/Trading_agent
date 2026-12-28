/**
 * The learning loop. Everything here runs in simulation only:
 *  - a paper portfolio that follows each new proposal,
 *  - forecasts that are later compared with what really happened,
 *  - trust weights per strategy updated from those realised results,
 *  - new candidate strategies proposed by an LLM from recent research.
 */
import { CORE } from "./core.js";
import { q, q1, getSetting, setSetting } from "../db.js";
import { addDays, latestUsdPrices, loadMatrix, today, type PriceMatrix } from "../data/prices.js";
import { FX_SYMBOL } from "../data/universe.js";
import { callLLM, parseJson } from "./llmRouter.js";
import { MAX_STOCK, sanitizeSpec } from "./strategies.js";
import { DEFAULT_MIX, type RegionMix } from "./regions.js";
import { fetchAllResearch } from "../services/research.js";

export interface Profile { riskLevel: number; horizonDays: number; capital: { usd: number; ils: number }; backtestYears: number; taxRate: number;
  /** The strategy is chosen on prices up to the end of this year and checked on everything after it. Null: the first three quarters of the history. */
  learnUntilYear: number | null;
  /** How the share part is divided between the US, Israel and the world. Null: the strategy decides. */
  mix: RegionMix | null;
  /** Largest share of the portfolio in one stock. */
  maxStock: number }
export const DEFAULT_PROFILE: Profile = { riskLevel: 5, horizonDays: 365, capital: { usd: 4100, ils: 85000 }, backtestYears: 10, taxRate: 0.25, learnUntilYear: 2020, mix: DEFAULT_MIX, maxStock: MAX_STOCK };
export const getProfile = async (): Promise<Profile> => ({ ...DEFAULT_PROFILE, ...(await getSetting<Partial<Profile>>("profile", {})) });

/** The part of a strategy search that comes from the investor's settings, the same for the daily run and the page. */
export function sweepOptions(p: Profile) {
  // a chosen cut-off uses all the history there is, so both sides of it are as long as possible
  return { start: p.learnUntilYear ? CORE.from : addDays(today(), -Math.round(365.25 * p.backtestYears)), horizonDays: p.horizonDays, taxRate: p.taxRate, learnUntil: p.learnUntilYear ? `${p.learnUntilYear}-12-31` : null, mix: p.mix, maxStock: p.maxStock };
}

export async function capitalUsd(p: Profile): Promise<{ usd: number; fx: number | null; note?: string }> {
  const fx = await q1<{ close: number }>(`SELECT close FROM prices WHERE symbol = $1 ORDER BY date DESC LIMIT 1`, [FX_SYMBOL]);
  if (!fx) return { usd: p.capital.usd, fx: null, note: "USD/ILS rate not loaded yet; ILS capital is not included." };
  return { usd: p.capital.usd + p.capital.ils / fx.close, fx: fx.close };
}

/** Evaluation window for the learning loop, tied to the investor's horizon (a week for short horizons, a month for long ones). */
export const evalDays = (horizonDays: number) => Math.round(Math.max(7, Math.min(30, horizonDays / 12)));

// ---------- paper portfolio ----------
const COST_BPS = 10;

export async function paperState() {
  const acct = await q1<{ cash: number; started_at: string }>(`SELECT cash, started_at FROM paper_account WHERE id = 1`);
  if (!acct) return null;
  const pos = await q<{ symbol: string; shares: number; avg_cost: number }>(`SELECT symbol, shares, avg_cost FROM paper_positions ORDER BY symbol`);
  const px = await latestUsdPrices(pos.map((p) => p.symbol));
  const positions = pos.map((p) => ({ ...p, price: px[p.symbol]?.price ?? null, value: px[p.symbol] ? p.shares * px[p.symbol].price : null }));
  const invested = positions.reduce((a, p) => a + (p.value ?? p.shares * p.avg_cost), 0);
  const nav = acct.cash + invested;
  return { cash: acct.cash, nav, startedAt: acct.started_at, positions: positions.map((p) => ({ ...p, weight: nav > 0 && p.value != null ? p.value / nav : null })) };
}

/** Move the paper portfolio to the target weights at the latest stored closes. Simulation only — no broker is contacted. */
export async function rebalancePaper(targetId: number, weights: Record<string, number>, startCapital: number): Promise<{ trades: number; nav: number; skipped: string[] }> {
  if (!(await q1(`SELECT 1 FROM paper_account WHERE id = 1`))) await q(`INSERT INTO paper_account (id, cash) VALUES (1, $1)`, [startCapital]);
  const state = (await paperState())!;
  const symbols = [...new Set([...Object.keys(weights), ...state.positions.map((p) => p.symbol)])];
  const px = await latestUsdPrices(symbols);
  const skipped = symbols.filter((s) => !px[s]);
  let cash = state.cash, trades = 0;
  const held = new Map(state.positions.map((p) => [p.symbol, p]));
  const orders = symbols.filter((s) => px[s]).map((s) => {
    const cur = held.get(s)?.shares ?? 0;
    return { symbol: s, cur, delta: ((weights[s] ?? 0) * state.nav) / px[s].price - cur, price: px[s].price };
  }).sort((a, b) => a.delta - b.delta);   // sells first so the buys are funded
  for (const o of orders) {
    const notional = Math.abs(o.delta) * o.price;
    if (notional < Math.max(1, state.nav * 0.0005)) continue;
    const cost = notional * (COST_BPS / 10000);
    let shares = o.delta;
    if (shares > 0 && notional + cost > cash) shares = Math.max(0, (cash / (1 + COST_BPS / 10000)) / o.price);
    if (Math.abs(shares) * o.price < 1) continue;
    cash -= shares * o.price + Math.abs(shares) * o.price * (COST_BPS / 10000);
    const next = o.cur + shares;
    const prev = held.get(o.symbol);
    const avg = shares > 0 ? ((prev?.avg_cost ?? 0) * o.cur + shares * o.price) / next : prev?.avg_cost ?? o.price;
    if (next * o.price < 0.5) await q(`DELETE FROM paper_positions WHERE symbol = $1`, [o.symbol]);
    else await q(`INSERT INTO paper_positions (symbol, shares, avg_cost) VALUES ($1,$2,$3) ON CONFLICT (symbol) DO UPDATE SET shares = EXCLUDED.shares, avg_cost = EXCLUDED.avg_cost`, [o.symbol, next, avg]);
    await q(`INSERT INTO paper_trades (target_id, symbol, side, shares, price, cost) VALUES ($1,$2,$3,$4,$5,$6)`,
      [targetId, o.symbol, shares > 0 ? "BUY" : "SELL", Math.abs(shares), o.price, Math.abs(shares) * o.price * (COST_BPS / 10000)]);
    trades++;
  }
  await q(`UPDATE paper_account SET cash = $1 WHERE id = 1`, [cash]);
  const nav = await markPaper();
  return { trades, nav: nav ?? state.nav, skipped };
}

export async function markPaper(): Promise<number | null> {
  const s = await paperState();
  if (!s) return null;
  await q(`INSERT INTO paper_nav (date, nav, cash) VALUES ($1,$2,$3) ON CONFLICT (date) DO UPDATE SET nav = EXCLUDED.nav, cash = EXCLUDED.cash`, [today(), s.nav, s.cash]);
  return s.nav;
}

// ---------- forecasts and trust weights ----------
export interface ForecastInput { strategyKey: string; weights: Record<string, number>; predicted: number; p10?: number | null; p90?: number | null }

export async function recordForecasts(targetId: number, horizonDays: number, items: ForecastInput[], madeOn: string): Promise<number> {
  const h = evalDays(horizonDays);
  for (const f of items)
    await q(`INSERT INTO forecasts (target_id, strategy_key, weights, made_on, due_on, horizon_days, predicted_return, predicted_p10, predicted_p90) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [targetId, f.strategyKey, JSON.stringify(f.weights), madeOn, addDays(madeOn, h), h, f.predicted, f.p10 ?? null, f.p90 ?? null]);
  return items.length;
}

/** Buy-and-hold return of a weight set between two dates, from stored prices (cash earns nothing). */
export function realizedReturn(m: PriceMatrix, weights: Record<string, number>, from: string, to: string): number | null {
  const at = (date: string) => { let i = -1; for (let k = 0; k < m.dates.length && m.dates[k] <= date; k++) i = k; return i; };
  const a = at(from), b = at(to);
  if (a < 0 || b <= a) return null;
  let r = 0, covered = 0;
  for (const [s, w] of Object.entries(weights)) {
    const p0 = m.prices[s]?.[a], p1 = m.prices[s]?.[b];
    if (p0 == null || p1 == null) continue;
    r += w * (p1 / p0 - 1); covered += w;
  }
  const total = Object.values(weights).reduce((x, y) => x + y, 0);
  return covered >= total * 0.9 ? r : null;
}

/**
 * Exponentiated-gradient update: strategies that did better than their peers over the same
 * window gain trust, the others lose it. Weights stay in [0.2, 5] and average 1.
 */
export function updateMetaWeights(current: Record<string, number>, realized: Record<string, number>, eta = 0.3): Record<string, number> {
  const keys = Object.keys(realized);
  if (keys.length < 2) return { ...current };
  const vals = keys.map((k) => realized[k]);
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length);
  if (sd < 1e-9) return { ...current };
  const out = { ...current };
  for (const k of keys) out[k] = Math.max(0.2, Math.min(5, (current[k] ?? 1) * Math.exp(eta * Math.max(-2, Math.min(2, (realized[k] - mean) / sd)))));
  const all = Object.values(out), avg = all.reduce((a, b) => a + b, 0) / all.length;
  for (const k of Object.keys(out)) out[k] = Math.max(0.2, Math.min(5, out[k] / avg));
  return out;
}

export const TILT_KEY = "#tilted";

/** Compare every forecast that has come due with what actually happened, then adapt. */
export async function evaluateDueForecasts(asOf = today()): Promise<{ evaluated: number; updated: number; tiltStrength?: number; bias?: number }> {
  const due = await q<any>(`SELECT id, target_id, strategy_key, weights, made_on, due_on, predicted_return FROM forecasts WHERE evaluated_at IS NULL AND due_on <= $1 ORDER BY due_on`, [asOf]);
  if (!due.length) return { evaluated: 0, updated: 0 };
  const m = await loadMatrix({ start: addDays(due[0].made_on, -10), end: asOf });
  const realized: Record<string, number[]> = {};
  const tiltDiffs: number[] = [], errors: number[] = [];
  const baseByTarget = new Map<number, number>(), tiltByTarget = new Map<number, number>();
  let evaluated = 0;
  for (const f of due) {
    const r = realizedReturn(m, f.weights, f.made_on, f.due_on);
    if (r == null) { if (addDays(f.due_on, 10) < asOf) await q(`UPDATE forecasts SET evaluated_at = now() WHERE id = $1`, [f.id]); continue; }
    await q(`UPDATE forecasts SET realized_return = $2, evaluated_at = now() WHERE id = $1`, [f.id, r]);
    evaluated++;
    errors.push(r - f.predicted_return);
    if (f.strategy_key.endsWith(TILT_KEY)) tiltByTarget.set(f.target_id, r);
    else { (realized[f.strategy_key] ??= []).push(r); if (!baseByTarget.has(f.target_id)) baseByTarget.set(f.target_id, r); }
  }
  for (const [t, r] of tiltByTarget) if (baseByTarget.has(t)) tiltDiffs.push(r - baseByTarget.get(t)!);

  const avg: Record<string, number> = {};
  for (const [k, v] of Object.entries(realized)) avg[k] = v.reduce((a, b) => a + b, 0) / v.length;
  const rows = await q<{ key: string; meta_weight: number }>(`SELECT key, meta_weight FROM strategies WHERE status <> 'retired'`);
  const before = Object.fromEntries(rows.map((r) => [r.key, r.meta_weight]));
  const after = updateMetaWeights(before, Object.fromEntries(Object.entries(avg).filter(([k]) => k in before)));
  const changed = Object.keys(after).filter((k) => Math.abs(after[k] - before[k]) > 1e-6);
  for (const k of changed) await q(`UPDATE strategies SET meta_weight = $2 WHERE key = $1`, [k, after[k]]);

  // did listening to sentiment help? nudge how hard the tilt is allowed to push
  let tiltStrength: number | undefined;
  if (tiltDiffs.length) {
    const cur = await getSetting("tilt_strength", 0.5);
    const d = tiltDiffs.reduce((a, b) => a + b, 0) / tiltDiffs.length;
    tiltStrength = Math.max(0, Math.min(1, cur + (d > 0 ? 0.05 : -0.05)));
    await setSetting("tilt_strength", tiltStrength);
  }
  // running bias of our return forecasts (realised − predicted), used to de-bias the next ones
  let bias: number | undefined;
  if (errors.length) {
    const prev = await getSetting("forecast_bias", 0);
    bias = 0.8 * prev + 0.2 * (errors.reduce((a, b) => a + b, 0) / errors.length);
    await setSetting("forecast_bias", bias);
  }
  if (evaluated)
    await q(`INSERT INTO learning_log (kind, detail) VALUES ('evaluation', $1)`, [JSON.stringify({
      asOf, evaluated, strategies: Object.keys(avg).length,
      best: Object.entries(avg).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([key, r]) => ({ key, realized: r })),
      worst: Object.entries(avg).sort((a, b) => a[1] - b[1]).slice(0, 3).map(([key, r]) => ({ key, realized: r })),
      weightChanges: changed.map((k) => ({ key: k, from: before[k], to: after[k] })).sort((a, b) => Math.abs(b.to - b.from) - Math.abs(a.to - a.from)).slice(0, 8),
      tiltStrength, forecastBias: bias, tiltEdge: tiltDiffs.length ? tiltDiffs.reduce((a, b) => a + b, 0) / tiltDiffs.length : undefined,
    })]);
  return { evaluated, updated: changed.length, tiltStrength, bias };
}

// ---------- new strategies from research ----------
const DSL = `Allowed strategy families and parameters (you may ONLY choose values, never write code):
- "inverse_vol" | "min_variance": {scope: "etf"|"all", lookback: 40-504 trading days}
- "risk_parity": {lookback: 40-504}
- "max_utility" (shrunk mean-variance): {scope, lookback: 60-504, riskAversion: 1-20, shrink: 0-1}
- "momentum" | "dual_momentum" (cross-sectional / with absolute-momentum filter): {scope, lookback: 40-378, topK: 2-20, skip: 0-42, weighting: "invvol"|"equal"}
- "fixed_mix": {classWeights: {equity, bond, gold, commodity, reit}}  (fractions)
- "trend" (fixed mix, each risky sleeve held only above its moving average): {classWeights, sma: 50-300}
- "ml_ridge" (ridge regression of next-month relative return on momentum/volatility/reversal features, refitted every month on past data only; holds the top-K predicted): {scope, topK: 2-20, alpha: 0.01-100 (shrinkage), horizon: 10-42}
- "pso" (particle swarm, return minus tail loss with a limit on the number of holdings): {scope, lookback: 252-504, maxNames: 3-25, riskAversion: 1-20}
- "cem" (cross-entropy search, tail-loss and drawdown limits first, return last): {scope, lookback: 252-504, maxNames: 3-25, riskLimit: 0.4-1.2 (share of an equal-weight mix's risk)}
- "schur_hrp" (hierarchical risk parity bent toward minimum variance): {scope, lookback: 126-504, gamma: 0-1}
- "ml_ensemble" (bagged ridge, lasso and trees on the same features): {scope, topK: 2-20, horizon: 10-42}
- "rank_boost" (LambdaMART learning to rank) | "sharpe_net" (LSTM trained on the Sharpe ratio after costs) | "ml_adaptive" (picks its own model type and training window): {scope, topK: 3-20}
- "jump_regime" (statistical jump model: momentum in good market regimes, bonds in bad ones): {scope, lookback: 63-378, topK: 3-20, penalty: 5-200 (higher means fewer switches)}
- "blend": {components: [{key: "<existing strategy key>", weight}]}  (2-4 existing strategies)
"scope":"all" includes individual stocks; "etf" is ETFs only.`;

/** Ask the complex-tier model for new candidates, grounded in recent papers and in what is currently working. Candidates are sim-only. */
export async function proposeStrategies(maxNew = 5): Promise<{ added: { key: string; name: string }[]; model?: string; skipped?: string }> {
  const ranked = await q<any>(
    `SELECT b.strategy_key AS key, s.name, avg(b.fitness) AS fit FROM backtests b JOIN strategies s ON s.key = b.strategy_key
     WHERE b.run_id = (SELECT max(id) FROM runs WHERE kind = 'scenarios' AND status = 'done') AND b.segment = 'validation'
     GROUP BY 1, 2 ORDER BY fit DESC`);
  const existing = await q<{ key: string }>(`SELECT key FROM strategies`);
  const known = new Set(existing.map((r) => r.key));
  let papers: { title: string; link: string; snippet: string }[] = [];
  try { papers = (await fetchAllResearch()).filter((r) => r.category === "paper").slice(0, 12); } catch { /* research feeds are optional */ }
  const prompt = `You design systematic portfolio strategies for a long-only universe of US ETFs (equity sectors, bonds, gold, commodities, REITs), ~30 large US stocks and ~10 large Israeli stocks. Monthly rebalance.

${DSL}

Best performers on the latest validation window (higher is better):
${ranked.slice(0, 8).map((r) => `${r.key}  fit=${Number(r.fit).toFixed(2)}`).join("\n") || "no runs yet"}
Worst performers:
${ranked.slice(-5).map((r) => `${r.key}  fit=${Number(r.fit).toFixed(2)}`).join("\n") || "n/a"}

Recent quantitative-finance research headlines (use them as inspiration where they translate into the allowed parameters):
${papers.map((p, i) => `${i + 1}. ${p.title} — ${p.snippet.slice(0, 160)}`).join("\n") || "none available"}

Propose up to ${maxNew} NEW strategies that are meaningfully different from the existing keys and plausibly robust out-of-sample (avoid over-fitting to the best performers).
Return JSON only: [{"family": "...", "name": "short descriptive name", "params": {...}, "rationale": "why this should work and which idea/paper it comes from", "paper": <number of the headline it draws on, or null>}]`;
  let res;
  try { res = await callLLM("complex", prompt, { json: true, maxTokens: 3000 }); }
  catch (e) { return { added: [], skipped: e instanceof Error ? e.message : String(e) }; }
  const arr = parseJson<any[]>(res.text);
  if (!Array.isArray(arr)) return { added: [], model: res.model, skipped: "model response was not a JSON array" };
  const added: { key: string; name: string }[] = [];
  for (const raw of arr.slice(0, maxNew)) {
    const spec = sanitizeSpec(raw, known);
    if (!spec || known.has(spec.key)) continue;
    const paper = typeof raw.paper === "number" ? papers[raw.paper - 1] : undefined;
    await q(`INSERT INTO strategies (key, name, family, params, origin, status, rationale, source_ref) VALUES ($1,$2,$3,$4,'llm','candidate',$5,$6) ON CONFLICT (key) DO NOTHING`,
      [spec.key, spec.name, spec.family, JSON.stringify(spec.params), spec.rationale ?? null, paper ? `${paper.title} — ${paper.link}` : `model: ${res.model}`]);
    known.add(spec.key); added.push({ key: spec.key, name: spec.name });
  }
  if (added.length) await q(`INSERT INTO learning_log (kind, detail) VALUES ('new_strategies', $1)`, [JSON.stringify({ model: res.model, added })]);
  return { added, model: res.model };
}

/** After a sweep: promote LLM candidates that earned a place, retire the ones that have lost all trust. */
export async function reviewCandidates(runId: number): Promise<{ promoted: string[]; retired: string[] }> {
  const rows = await q<{ key: string; fit: number; status: string; origin: string; meta_weight: number }>(
    `SELECT s.key, avg(b.fitness)::float AS fit, s.status, s.origin, s.meta_weight FROM backtests b JOIN strategies s ON s.key = b.strategy_key
     WHERE b.run_id = $1 AND b.segment = 'validation' GROUP BY s.key, s.status, s.origin, s.meta_weight ORDER BY fit DESC`, [runId]);
  if (rows.length < 4) return { promoted: [], retired: [] };
  const median = rows[Math.floor(rows.length / 2)].fit;
  const promoted = rows.filter((r) => r.status === "candidate" && r.fit >= median).map((r) => r.key);
  const retired = rows.filter((r) => r.origin === "llm" && r.meta_weight <= 0.25).map((r) => r.key);
  if (promoted.length) await q(`UPDATE strategies SET status = 'active' WHERE key = ANY($1)`, [promoted]);
  if (retired.length) await q(`UPDATE strategies SET status = 'retired' WHERE key = ANY($1)`, [retired]);
  if (promoted.length || retired.length) await q(`INSERT INTO learning_log (kind, detail) VALUES ('pool_review', $1)`, [JSON.stringify({ runId, promoted, retired })]);
  return { promoted, retired };
}
