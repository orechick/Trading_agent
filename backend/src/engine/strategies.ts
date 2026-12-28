/**
 * Strategy library. A strategy is a pure rule: given only the price history available
 * on a rebalance date, return long-only target weights. No strategy sees future data.
 */
import type { Asset } from "../data/universe.js";
import { adaptiveScores, bullMarket, LEARNER_HISTORY, netScores, rankScores } from "./learners.js";
import { cemWeights, ensembleScores, psoWeights, schurWeights, screen } from "./optimizers.js";

export type Family =
  | "equal_weight" | "fixed_mix" | "inverse_vol" | "risk_parity" | "min_variance"
  | "max_utility" | "momentum" | "dual_momentum" | "trend" | "blend" | "ml_ridge"
  | "pso" | "cem" | "schur_hrp" | "ml_ensemble"
  | "jump_regime" | "rank_boost" | "sharpe_net" | "ml_adaptive"
  | "core";

/** Plain names for the method picker. */
export const FAMILY_LABELS: Record<Family, string> = {
  equal_weight: "Equal weight", fixed_mix: "Fixed mix", inverse_vol: "Inverse volatility", risk_parity: "Risk parity", min_variance: "Minimum variance",
  max_utility: "Mean-variance", momentum: "Momentum", dual_momentum: "Dual momentum", trend: "Trend filter", blend: "Blend", ml_ridge: "Machine learning: ridge",
  pso: "Particle swarm (PSO)", cem: "Cross-entropy method (CEM)", schur_hrp: "Hierarchical risk parity (Schur)", ml_ensemble: "Machine learning: ensemble",
  jump_regime: "Bull/bear regimes (jump model)", rank_boost: "Learning to rank (LambdaMART)", sharpe_net: "Neural network (LSTM on Sharpe)", ml_adaptive: "Self-selecting model (ATOMS)", core: "Index core",
};

export interface StrategySpec {
  key: string;
  name: string;
  family: Family;
  params: Record<string, any>;
  origin: "builtin" | "grid" | "llm" | "ensemble";
  rationale?: string;
}

export interface Window {
  /** Eligible symbols (have the full lookback of prices), in column order. */
  symbols: string[];
  assets: Asset[];
  /** prices[t][i] over the lookback window, oldest first; last row is the rebalance date. */
  prices: number[][];
  /** Date of each row; models refitted per quarter or half-year use it to find where that period began. */
  dates?: string[];
  /** The whole index history, for market regimes; it is only ever read up to the window's last date. */
  market?: { dates: string[]; prices: number[]; since?: string };
  /** Fitted models kept between rebalances of one price matrix. */
  models?: Map<string, unknown>;
  /** The whole market up to the first session of the current quarter or half-year: what the learning rules train on. */
  lesson?: (months: 3 | 6) => Window | null;
}

/** How often a learning rule is trained again. */
export const refitMonths = (f: Family): 3 | 6 => (f === "ml_adaptive" ? 3 : 6);

/** Tactical families may legitimately sit in bonds/cash, so the risk floor is not forced on them. */
export const TACTICAL: Family[] = ["dual_momentum", "trend", "jump_regime"];

// ---------- small numeric helpers ----------
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
const mean = (a: number[]) => (a.length ? sum(a) / a.length : 0);

export function dailyReturns(prices: number[][], lookback: number): number[][] {
  const start = Math.max(1, prices.length - lookback);
  const out: number[][] = [];
  for (let t = start; t < prices.length; t++) out.push(prices[t].map((p, i) => p / prices[t - 1][i] - 1));
  return out;
}

export function volatilities(rets: number[][]): number[] {
  const n = rets[0]?.length ?? 0;
  return Array.from({ length: n }, (_, i) => {
    const col = rets.map((r) => r[i]);
    const m = mean(col);
    return Math.sqrt(sum(col.map((x) => (x - m) ** 2)) / Math.max(1, col.length - 1)) || 1e-6;
  });
}

/** Sample covariance shrunk toward its diagonal (stabilises the optimisers on short windows). */
export function covariance(rets: number[][], shrink = 0.3): number[][] {
  const T = rets.length, n = rets[0]?.length ?? 0;
  const mu = Array.from({ length: n }, (_, i) => mean(rets.map((r) => r[i])));
  const cov = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (const r of rets) for (let i = 0; i < n; i++) { const di = r[i] - mu[i]; for (let j = i; j < n; j++) cov[i][j] += di * (r[j] - mu[j]); }
  for (let i = 0; i < n; i++) for (let j = i; j < n; j++) {
    const v = cov[i][j] / Math.max(1, T - 1);
    cov[i][j] = cov[j][i] = i === j ? v : v * (1 - shrink);
  }
  return cov;
}

/** Euclidean projection onto { 0 <= w_i <= cap_i, sum w = min(1, sum cap) }. */
export function projectCapped(v: number[], caps: number[]): number[] {
  const total = Math.min(1, sum(caps));
  let lo = Math.min(...v) - 1, hi = Math.max(...v);
  for (let k = 0; k < 60; k++) {
    const th = (lo + hi) / 2;
    const s = sum(v.map((x, i) => Math.min(caps[i], Math.max(0, x - th))));
    if (s > total) lo = th; else hi = th;
  }
  return v.map((x, i) => Math.min(caps[i], Math.max(0, x - hi)));
}

/** Rescale non-negative raw weights to sum to 1 while respecting per-asset caps (excess is redistributed pro rata). */
export function capAndNormalize(raw: number[], caps: number[]): number[] {
  let w = raw.map((x) => Math.max(0, x));
  const total = sum(w);
  if (total <= 0) return w.map(() => 0);
  w = w.map((x) => x / total);
  const target = Math.min(1, sum(caps));
  for (let k = 0; k < 50; k++) {
    const over = w.map((x, i) => x > caps[i] + 1e-12);
    const fixed = sum(w.map((x, i) => (over[i] ? caps[i] : 0)));
    const free = sum(w.map((x, i) => (over[i] ? 0 : x)));
    if (!over.some(Boolean) && Math.abs(sum(w) - target) < 1e-9) break;
    const scale = free > 0 ? (target - fixed) / free : 0;
    w = w.map((x, i) => (over[i] ? caps[i] : x * scale));
  }
  return w.map((x, i) => Math.min(x, caps[i]));
}

const matVec = (m: number[][], v: number[]) => m.map((row) => sum(row.map((x, j) => x * v[j])));

// ---------- scope and caps ----------
function inScope(a: Asset, scope: string | undefined): boolean {
  return scope === "all" ? true : a.kind === "etf";
}
function caps(assets: Asset[], p: Record<string, any>, mask: boolean[]): number[] {
  const maxStock = p.maxStock ?? MAX_STOCK, maxEtf = p.maxEtf ?? 0.35;
  return assets.map((a, i) => (mask[i] ? (a.kind === "stock" ? maxStock : maxEtf) : 0));
}
const trailingReturn = (prices: number[][], i: number, lookback: number, skip = 0) => {
  const end = prices.length - 1 - skip, start = Math.max(0, end - lookback);
  return prices[end][i] / prices[start][i] - 1;
};

/** Lookback (in sessions) a spec needs before its first rebalance. */
export function requiredHistory(spec: StrategySpec): number {
  const p = spec.params;
  if (spec.family === "trend") return (p.sma ?? 200) + 5;
  if (spec.family === "equal_weight" || spec.family === "fixed_mix" || spec.family === "core") return 30;
  if (spec.family === "rank_boost" || spec.family === "sharpe_net" || spec.family === "ml_adaptive") return LEARNER_HISTORY + 5;
  if (spec.family === "ml_ridge" || spec.family === "ml_ensemble") return ML_FEATURE_LOOKBACK + (p.horizon ?? 21) + (p.train ?? 378) + 5;
  return (p.lookback ?? 126) + (p.skip ?? 0) + 5;
}

// ---------- machine-learned return model ----------
export const ML_FEATURE_LOOKBACK = 126;
export const ML_FEATURES = ["1m return", "6m-1m momentum", "3m return", "3m volatility", "distance from 6m high", "1w reversal"];

export function zscore(v: number[]): number[] {
  const m = mean(v), sd = Math.sqrt(sum(v.map((x) => (x - m) ** 2)) / Math.max(1, v.length - 1)) || 1;
  return v.map((x) => (x - m) / sd);
}
/** Cross-sectionally standardised features for the assets in `idx` on window row `t`. */
export function mlFeatures(prices: number[][], t: number, idx: number[]): number[][] {
  const cols = ML_FEATURES.map(() => [] as number[]);
  for (const i of idx) {
    const p = (k: number) => prices[k][i];
    let hi = 0, s1 = 0, s2 = 0;
    for (let k = t - ML_FEATURE_LOOKBACK; k <= t; k++) hi = Math.max(hi, p(k));
    for (let k = t - 62; k <= t; k++) { const r = p(k) / p(k - 1) - 1; s1 += r; s2 += r * r; }
    const vol = Math.sqrt(Math.max(0, s2 / 63 - (s1 / 63) ** 2));
    [p(t) / p(t - 21) - 1, p(t - 21) / p(t - ML_FEATURE_LOOKBACK) - 1, p(t) / p(t - 63) - 1, vol, p(t) / hi - 1, p(t) / p(t - 5) - 1]
      .forEach((x, f) => cols[f].push(x));
  }
  const z = cols.map(zscore);
  return idx.map((_, a) => z.map((c) => c[a]));
}
/** Solve A x = b for a small dense symmetric system (Gaussian elimination with partial pivoting). */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    [M[c], M[piv]] = [M[piv], M[c]];
    const d = M[c][c] || 1e-12;
    for (let r = 0; r < n; r++) { if (r === c) continue; const f = M[r][c] / d; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => r[n] / (r[i] || 1e-12));
}
/**
 * Ridge regression of each asset's next-`horizon` return (relative to its peers) on its price
 * features, fitted only on dates whose outcome is already known inside the window. Returns the
 * coefficients and the predicted relative score per asset for the window's last date.
 */
export function ridgeModel(w: Window, idx: number[], p: Record<string, any>): { beta: number[]; scores: number[]; samples: number } {
  const hz = p.horizon ?? 21, alpha = p.alpha ?? 1, F = ML_FEATURES.length;
  const T = w.prices.length - 1;
  const xtx = Array.from({ length: F }, () => new Array<number>(F).fill(0)), xty = new Array<number>(F).fill(0);
  let n = 0;
  for (let t = ML_FEATURE_LOOKBACK; t + hz <= T; t += 5) {
    const X = mlFeatures(w.prices, t, idx);
    const y = zscore(idx.map((i) => w.prices[t + hz][i] / w.prices[t][i] - 1));
    X.forEach((x, a) => { for (let f = 0; f < F; f++) { xty[f] += x[f] * y[a]; for (let g = f; g < F; g++) xtx[f][g] += x[f] * x[g]; } n++; });
  }
  if (n < 50) return { beta: new Array(F).fill(0), scores: idx.map(() => 0), samples: n };
  const A = xtx.map((row, f) => row.map((_, g) => (g >= f ? xtx[f][g] : xtx[g][f]) / n + (f === g ? alpha : 0)));
  const beta = solve(A, xty.map((v) => v / n));
  const scores = mlFeatures(w.prices, T, idx).map((x) => sum(x.map((v, f) => v * beta[f])));
  return { beta, scores, samples: n };
}

// ---------- families ----------
function fixedMix(w: Window, classWeights: Record<string, number>, mask: boolean[]): number[] {
  const out = new Array<number>(w.symbols.length).fill(0);
  for (const [cls, cw] of Object.entries(classWeights)) {
    const idx = w.assets.map((a, i) => (mask[i] && a.kind === "etf" && a.asset_class === cls ? i : -1)).filter((i) => i >= 0);
    for (const i of idx) out[i] = cw / idx.length;
  }
  const s = sum(out);
  return s > 0 ? out.map((x) => x / s) : out;
}

export function computeWeights(spec: StrategySpec, w: Window): number[] {
  const p = spec.params;
  const n = w.symbols.length;
  const mask = w.assets.map((a) => inScope(a, p.scope));
  if (!mask.some(Boolean)) return new Array(n).fill(0);
  const cap = caps(w.assets, p, mask);
  const lookback = p.lookback ?? 126;

  const holdable = () => { const keep = new Set(screen(w, mask.map((m, i) => (m ? i : -1)).filter((i) => i >= 0), 40)); return mask.map((_, i) => keep.has(i)); };
  switch (spec.family) {
    case "core": return capAndNormalize(w.symbols.map((s) => (s === "SPY" ? 1 - (p.nasdaq ?? 0) : s === "QQQ" ? p.nasdaq ?? 0 : 0)), cap);   // inside a blend: the share part alone
    // rules that would hold everything stay at a number of positions a private account can actually buy
    case "equal_weight":
      return capAndNormalize(holdable().map((m) => (m ? 1 : 0)), cap);

    case "fixed_mix":
      return fixedMix(w, p.classWeights ?? { equity: 0.6, bond: 0.4 }, w.assets.map(() => true));

    case "inverse_vol": {
      const vol = volatilities(dailyReturns(w.prices, lookback));
      const ok = holdable();
      return capAndNormalize(vol.map((v, i) => (ok[i] ? 1 / v : 0)), cap);
    }

    case "risk_parity": {
      const idx = mask.map((m, i) => (m ? i : -1)).filter((i) => i >= 0);
      const rets = dailyReturns(w.prices, lookback).map((r) => idx.map((i) => r[i]));
      const cov = covariance(rets);
      let x = volatilities(rets).map((v) => 1 / v);
      x = x.map((v) => v / sum(x));
      for (let k = 0; k < 80; k++) {             // equalise risk contributions x_i * (Σx)_i
        const mrc = matVec(cov, x);
        const rc = x.map((v, i) => v * mrc[i]);
        const target = sum(rc) / rc.length;
        x = x.map((v, i) => v * Math.sqrt(target / Math.max(rc[i], 1e-18)));
        const s = sum(x); x = x.map((v) => v / s);
      }
      const full = new Array<number>(n).fill(0);
      idx.forEach((i, k) => (full[i] = x[k]));
      return capAndNormalize(full, cap);
    }

    case "pso": case "cem": case "schur_hrp": {
      const idx = mask.map((m, i) => (m ? i : -1)).filter((i) => i >= 0);
      return spec.family === "pso" ? psoWeights(w, idx, cap, p) : spec.family === "cem" ? cemWeights(w, idx, cap, p) : schurWeights(w, idx, cap, p);
    }

    case "min_variance":
    case "max_utility": {
      const idx = screen(w, mask.map((m, i) => (m ? i : -1)).filter((i) => i >= 0), 60);
      const rets = dailyReturns(w.prices, lookback).map((r) => idx.map((i) => r[i]));
      const cov = covariance(rets).map((row) => row.map((v) => v * 252));
      const c = idx.map((i) => cap[i]);
      let mu = new Array<number>(idx.length).fill(0);
      const lambda = spec.family === "max_utility" ? p.riskAversion ?? 6 : 1;
      if (spec.family === "max_utility") {
        const raw = idx.map((_, k) => mean(rets.map((r) => r[k])) * 252);
        const grand = mean(raw), keep = p.shrink ?? 0.5;   // shrink noisy sample means toward the cross-sectional mean
        mu = raw.map((m) => keep * m + (1 - keep) * grand);
      }
      const step = 1 / Math.max(lambda * sum(cov.map((row, i) => row[i])), 1e-9);
      let x = projectCapped(new Array(idx.length).fill(1 / idx.length), c);
      for (let k = 0; k < 150; k++) {
        const g = matVec(cov, x);
        x = projectCapped(x.map((v, i) => v + step * (mu[i] - lambda * g[i])), c);
      }
      const full = new Array<number>(n).fill(0);
      idx.forEach((i, k) => (full[i] = x[k]));
      return full;
    }

    case "momentum":
    case "dual_momentum": {
      const skip = p.skip ?? 21;                    // classic 12-1 style: ignore the most recent month
      const scores = w.assets.map((_, i) => (mask[i] ? trailingReturn(w.prices, i, lookback, skip) : -Infinity));
      const risky = scores.map((s, i) => ({ s, i })).filter((x) => x.s > -Infinity && w.assets[x.i].asset_class !== "bond");
      risky.sort((a, b) => b.s - a.s);
      const topK = Math.min(p.topK ?? 5, risky.length);
      let picks = risky.slice(0, topK);
      if (spec.family === "dual_momentum") {
        // absolute-momentum filter: only hold winners that beat short-term Treasuries; the rest of the budget goes defensive
        const cashIdx = w.symbols.indexOf("SHY");
        const hurdle = cashIdx >= 0 ? trailingReturn(w.prices, cashIdx, lookback, skip) : 0;
        picks = picks.filter((x) => x.s > hurdle);
      }
      const vol = volatilities(dailyReturns(w.prices, Math.min(lookback, 126)));
      const raw = new Array<number>(n).fill(0);
      for (const x of picks) raw[x.i] = p.weighting === "equal" ? 1 : 1 / vol[x.i];
      const share = topK > 0 ? picks.length / topK : 0;  // unfilled slots stay un-invested → defensive sleeve
      return capAndNormalize(raw, cap).map((x) => x * share);
    }

    case "jump_regime": {   // the good regime holds the chosen rule, the bad one leaves everything to the bond sleeve
      if (!bullMarket(w, p)) return new Array(n).fill(0);
      return p.classWeights ? fixedMix(w, p.classWeights, w.assets.map(() => true)) : computeWeights({ ...spec, family: "momentum" }, w);
    }

    case "rank_boost": case "sharpe_net": case "ml_adaptive": {
      const tradable = (x: Window) => x.assets.flatMap((a, i) => (inScope(a, p.scope) && a.asset_class !== "bond" ? [i] : [])), idx = tradable(w);
      if (idx.length < 2 || w.prices.length < requiredHistory(spec) - 4) return new Array(n).fill(0);
      const q = { ...p, key: spec.key }, market = w.lesson?.(refitMonths(spec.family)), from = market ? { w: market, idx: tradable(market) } : undefined;
      const scores = spec.family === "rank_boost" ? rankScores(w, idx, q, from) : spec.family === "sharpe_net" ? netScores(w, idx, q, from) : adaptiveScores(w, idx, q, from).scores;
      if (Math.max(...scores) - Math.min(...scores) < 1e-12) return new Array(n).fill(0);   // nothing learned: stay defensive
      const picks = idx.map((i, k) => ({ i, s: scores[k] })).sort((a, b) => b.s - a.s || a.i - b.i).slice(0, p.topK ?? 10), vol = volatilities(dailyReturns(w.prices, 126)), raw = new Array<number>(n).fill(0);
      // the network was trained to size positions itself; the rankers only order them
      for (const x of picks) raw[x.i] = spec.family === "sharpe_net" ? Math.exp(x.s - picks[0].s) : 1 / vol[x.i];
      return capAndNormalize(raw, cap);
    }

    case "ml_ridge": case "ml_ensemble": {
      const idx = screen(w, mask.map((m, i) => (m && w.assets[i].asset_class !== "bond" ? i : -1)).filter((i) => i >= 0), 150);
      if (idx.length < 4 || w.prices.length < requiredHistory(spec) - 4) return new Array(n).fill(0);
      const { scores } = spec.family === "ml_ensemble" ? ensembleScores(w, idx, p) : ridgeModel(w, idx, p);
      const topK = Math.min(p.topK ?? 5, idx.length);
      const picks = idx.map((i, k) => ({ i, s: scores[k] })).sort((a, b) => b.s - a.s).slice(0, topK).filter((x) => x.s > 0);
      const vol = volatilities(dailyReturns(w.prices, 126));
      const raw = new Array<number>(n).fill(0);
      for (const x of picks) raw[x.i] = 1 / vol[x.i];
      return capAndNormalize(raw, cap).map((x) => x * (topK > 0 ? picks.length / topK : 0));
    }

    case "trend": {
      const sma = p.sma ?? 200;
      const base = fixedMix(w, p.classWeights ?? { equity: 0.6, bond: 0.4 }, w.assets.map(() => true));
      return base.map((bw, i) => {
        if (bw === 0 || w.assets[i].asset_class === "bond") return bw;
        const slice = w.prices.slice(-sma).map((r) => r[i]);
        return w.prices[w.prices.length - 1][i] >= mean(slice) ? bw : 0;   // below trend → that slice goes defensive
      });
    }

    default:
      return new Array(n).fill(0);
  }
}

// ---------- risk overlay ----------
export const MAX_STOCK = 0.08;
export const riskyCap = (riskLevel: number) => Math.min(1, 0.2 + 0.08 * riskLevel);     // 1 → 28%, 5 → 60%, 10 → 100%
export const riskyFloor = (riskLevel: number) => Math.max(0, riskyCap(riskLevel) - 0.35);

/**
 * Map a strategy's raw weights to the user's risk level: the share held outside bonds is
 * clamped into [floor, cap] for that level and the remainder sits in a short-duration-leaning
 * bond sleeve (inverse-volatility across the bond ETFs).
 */
export function applyRiskOverlay(base: number[], assets: Asset[], bondSleeve: number[], riskLevel: number, tactical: boolean): number[] {
  const isBond = assets.map((a) => a.asset_class === "bond");
  const risky = sum(base.map((x, i) => (isBond[i] ? 0 : x)));
  const cap = riskyCap(riskLevel), floor = tactical ? 0 : riskyFloor(riskLevel);
  const target = risky <= 1e-9 ? 0 : Math.max(floor, Math.min(cap, risky));
  let scale = risky > 1e-9 ? target / risky : 0;
  // never lever a single stock past its cap just to reach the risk floor
  if (scale > 1) base.forEach((x, i) => { if (assets[i].kind === "stock" && x > 1e-9) scale = Math.max(1, Math.min(scale, MAX_STOCK / x)); });
  const invested = risky * scale;
  const out = base.map((x, i) => (isBond[i] ? 0 : x * scale));
  const bondBudget = 1 - invested;
  const baseBond = sum(base.map((x, i) => (isBond[i] ? x : 0)));
  const sleeveTotal = sum(bondSleeve);
  for (let i = 0; i < out.length; i++) {
    if (!isBond[i]) continue;
    if (baseBond > 1e-9) out[i] = (base[i] / baseBond) * bondBudget;
    else if (sleeveTotal > 1e-9) out[i] = (bondSleeve[i] / sleeveTotal) * bondBudget;
  }
  return out;   // sums to 1 when any bond ETF is available, otherwise the shortfall is cash
}

export function bondSleeve(w: Window): number[] {
  const vol = volatilities(dailyReturns(w.prices, 126));
  return w.assets.map((a, i) => (a.asset_class === "bond" && a.kind === "etf" ? 1 / vol[i] : 0));
}

// ---------- pool ----------
const MIXES: Record<string, Record<string, number>> = {
  "60/40": { equity: 0.6, bond: 0.4 },
  "40/60": { equity: 0.4, bond: 0.6 },
  "80/20": { equity: 0.8, bond: 0.2 },
  "All-Weather": { equity: 0.3, bond: 0.55, gold: 0.075, commodity: 0.075 },
  "Permanent": { equity: 0.25, bond: 0.5, gold: 0.25 },
  "Diversified Growth": { equity: 0.6, bond: 0.2, gold: 0.1, reit: 0.1 },
};

export function specKey(family: string, params: Record<string, any>): string {
  const parts = Object.keys(params).sort().map((k) => `${k}=${typeof params[k] === "object" ? JSON.stringify(params[k]) : params[k]}`);
  return `${family}(${parts.join(",")})`;
}

/** The systematic candidate pool: every family across a grid of sensible parameters. */
export function buildDefaultPool(): StrategySpec[] {
  const pool: StrategySpec[] = [];
  const add = (family: Family, name: string, params: Record<string, any>, origin: StrategySpec["origin"] = "grid") =>
    pool.push({ key: specKey(family, params), name, family, params, origin });
  const scopeName = (s: string) => (s === "all" ? "ETFs+stocks" : "ETFs");

  for (const scope of ["etf", "all"]) add("equal_weight", `Equal Weight · ${scopeName(scope)}`, { scope }, "builtin");
  for (const [label, classWeights] of Object.entries(MIXES)) add("fixed_mix", `Fixed Mix ${label}`, { classWeights, label }, "builtin");
  for (const scope of ["etf", "all"]) for (const lookback of [63, 126, 252]) add("inverse_vol", `Inverse Volatility ${lookback}d · ${scopeName(scope)}`, { scope, lookback });
  for (const lookback of [126, 252]) add("risk_parity", `Risk Parity ${lookback}d`, { scope: "etf", lookback });
  for (const scope of ["etf", "all"]) for (const lookback of [126, 252]) add("min_variance", `Minimum Variance ${lookback}d · ${scopeName(scope)}`, { scope, lookback });
  for (const scope of ["etf", "all"]) for (const lookback of [126, 252]) for (const riskAversion of [3, 8])
    add("max_utility", `Mean-Variance ${lookback}d λ${riskAversion} · ${scopeName(scope)}`, { scope, lookback, riskAversion });
  for (const lookback of [126, 252]) {
    for (const topK of [3, 5]) add("momentum", `Momentum ${lookback}d top ${topK} · ETFs`, { scope: "etf", lookback, topK });
    for (const topK of [8, 12]) add("momentum", `Momentum ${lookback}d top ${topK} · ETFs+stocks`, { scope: "all", lookback, topK });
    for (const topK of [3, 5]) add("dual_momentum", `Dual Momentum ${lookback}d top ${topK} · ETFs`, { scope: "etf", lookback, topK });
    add("dual_momentum", `Dual Momentum ${lookback}d top 10 · ETFs+stocks`, { scope: "all", lookback, topK: 10 });
  }
  add("ml_ridge", "ML Ridge top 4 · ETFs", { scope: "etf", topK: 4, alpha: 1, horizon: 21 });
  add("ml_ridge", "ML Ridge top 8 · ETFs+stocks", { scope: "all", topK: 8, alpha: 1, horizon: 21 });
  add("ml_ridge", "ML Ridge top 12 · ETFs+stocks (strong shrinkage)", { scope: "all", topK: 12, alpha: 10, horizon: 21 });
  add("ml_ensemble", "ML Ensemble top 5 · ETFs", { scope: "etf", topK: 5, horizon: 21 });
  add("ml_ensemble", "ML Ensemble top 12 · ETFs+stocks", { scope: "all", topK: 12, horizon: 21 });
  for (const [scope, maxNames] of [["etf", 7], ["all", 15]] as const) {
    add("pso", `Particle Swarm max ${maxNames} · ${scopeName(scope)}`, { scope, lookback: 378, maxNames, riskAversion: 4 });
    add("cem", `Cross-Entropy max ${maxNames} · ${scopeName(scope)}`, { scope, lookback: 378, maxNames, riskLimit: 0.8 });
    add("schur_hrp", `Schur HRP γ0.5 · ${scopeName(scope)}`, { scope, lookback: 252, gamma: 0.5 });
  }
  add("pso", "Particle Swarm max 7, no gradient · ETFs", { scope: "etf", lookback: 378, maxNames: 7, riskAversion: 4, gradient: false });   // control: the paper itself found plain PSO stronger at equal effort
  add("schur_hrp", "Hierarchical Risk Parity · ETFs", { scope: "etf", lookback: 252, gamma: 0 });
  for (const [scope, topK] of [["etf", 5], ["all", 12]] as const) {
    add("rank_boost", `Learning to Rank top ${topK} · ${scopeName(scope)}`, { scope, topK });
    add("sharpe_net", `Sharpe Network top ${topK} · ${scopeName(scope)}`, { scope, topK });
    add("ml_adaptive", `Self-Selecting Model top ${topK} · ${scopeName(scope)}`, { scope, topK });
  }
  add("jump_regime", "Regime Switching on Diversified Growth", { scope: "etf", classWeights: MIXES["Diversified Growth"], label: "Diversified Growth", penalty: 50 });
  add("jump_regime", "Regime Switching on Momentum top 12 · ETFs+stocks", { scope: "all", lookback: 252, topK: 12, penalty: 50 });
  for (const sma of [150, 200]) for (const label of ["60/40", "Diversified Growth"])
    add("trend", `Trend Filter ${sma}d on ${label}`, { sma, classWeights: MIXES[label], label });
  return pool;
}

const num = (v: unknown, lo: number, hi: number, dflt: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : dflt);

/**
 * Validate an externally proposed spec (e.g. from an LLM) against the allowed families and
 * parameter ranges. LLMs can only choose points in this declarative space — they never supply code.
 */
export function sanitizeSpec(raw: any, knownKeys: Set<string> = new Set()): StrategySpec | null {
  if (!raw || typeof raw !== "object") return null;
  const family = raw.family as Family;
  const p = raw.params ?? {};
  const scope = p.scope === "all" ? "all" : "etf";
  let params: Record<string, any>;
  switch (family) {
    case "inverse_vol": case "risk_parity": case "min_variance":
      params = { scope: family === "risk_parity" ? "etf" : scope, lookback: Math.round(num(p.lookback, 40, 504, 126)) }; break;
    case "max_utility":
      params = { scope, lookback: Math.round(num(p.lookback, 60, 504, 126)), riskAversion: num(p.riskAversion, 1, 20, 6), shrink: num(p.shrink, 0, 1, 0.5) }; break;
    case "momentum": case "dual_momentum":
      params = { scope, lookback: Math.round(num(p.lookback, 40, 378, 126)), topK: Math.round(num(p.topK, 2, 20, 5)), skip: Math.round(num(p.skip, 0, 42, 21)), weighting: p.weighting === "equal" ? "equal" : "invvol" }; break;
    case "ml_ridge":
      params = { scope, topK: Math.round(num(p.topK, 2, 20, 6)), alpha: num(p.alpha, 0.01, 100, 1), horizon: Math.round(num(p.horizon, 10, 42, 21)) }; break;
    case "ml_ensemble":
      params = { scope, topK: Math.round(num(p.topK, 2, 20, 8)), horizon: Math.round(num(p.horizon, 10, 42, 21)) }; break;
    case "rank_boost": case "sharpe_net": case "ml_adaptive":
      params = { scope, topK: Math.round(num(p.topK, 3, 20, 10)) }; break;
    case "jump_regime":
      params = { scope, lookback: Math.round(num(p.lookback, 63, 378, 252)), topK: Math.round(num(p.topK, 3, 20, 10)), penalty: Math.round(num(p.penalty, 5, 200, 50)) }; break;
    case "pso":
      params = { scope, lookback: Math.round(num(p.lookback, 252, 504, 378)), maxNames: Math.round(num(p.maxNames, 3, 25, 10)), riskAversion: num(p.riskAversion, 1, 20, 4) }; break;
    case "cem":
      params = { scope, lookback: Math.round(num(p.lookback, 252, 504, 378)), maxNames: Math.round(num(p.maxNames, 3, 25, 12)), riskLimit: num(p.riskLimit, 0.4, 1.2, 0.8) }; break;
    case "schur_hrp":
      params = { scope, lookback: Math.round(num(p.lookback, 126, 504, 252)), gamma: num(p.gamma, 0, 1, 0.5) }; break;
    case "fixed_mix": case "trend": {
      const cw: Record<string, number> = {};
      for (const cls of ["equity", "bond", "gold", "commodity", "reit"]) { const v = num(p.classWeights?.[cls], 0, 1, 0); if (v > 0) cw[cls] = v; }
      const total = Object.values(cw).reduce((a, b) => a + b, 0);
      if (total <= 0) return null;
      for (const k of Object.keys(cw)) cw[k] = Math.round((cw[k] / total) * 1000) / 1000;
      params = family === "trend" ? { classWeights: cw, sma: Math.round(num(p.sma, 50, 300, 200)) } : { classWeights: cw };
      break;
    }
    case "blend": {
      const comps = (Array.isArray(p.components) ? p.components : [])
        .filter((c: any) => c && knownKeys.has(c.key) && typeof c.weight === "number" && c.weight > 0).slice(0, 4);
      if (comps.length < 2) return null;
      const total = comps.reduce((a: number, c: any) => a + c.weight, 0);
      params = { components: comps.map((c: any) => ({ key: c.key, weight: Math.round((c.weight / total) * 1000) / 1000 })) };
      break;
    }
    default: return null;
  }
  const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 80) : `${family} (LLM)`;
  return { key: specKey(family, params), name, family, params, origin: "llm", rationale: typeof raw.rationale === "string" ? raw.rationale.slice(0, 600) : undefined };
}

/** True when the rule may hold single stocks; the rest only ever need the fund columns. */
export const usesStocks = (spec: StrategySpec) => spec.params.scope === "all";

/** Strategy names in words: "Momentum 252d top 12 · ETFs+stocks" is "12-month Momentum top 12 · funds and stocks". */
export const plainName = (s: string | null | undefined): string => (s ?? "")
  .replace(/Ensemble: /g, "Blend of ").replace(/((?:Dual )?Momentum|Mean-Variance|Inverse Volatility|Risk Parity|Minimum Variance) (63|126|252)d/g, (_, n, d) => `${Number(d) / 21}-month ${n}`)
  .replace(/Trend Filter (\d+)d/g, "$1-day Trend Filter").replace(/ λ(\d+)/g, (_, x) => (Number(x) < 5 ? ", bolder" : ", careful")).replace(/ γ[\d.]+/g, "").replace(/ETFs\+stocks/g, "funds and stocks").replace(/\bETFs\b/g, "funds");
