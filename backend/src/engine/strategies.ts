/**
 * Strategy library. A strategy is a pure rule: given only the price history available
 * on a rebalance date, return long-only target weights. No strategy sees future data.
 */
import type { Asset } from "../data/universe.js";

export type Family =
  | "equal_weight" | "fixed_mix" | "inverse_vol" | "risk_parity" | "min_variance"
  | "max_utility" | "momentum" | "dual_momentum" | "trend" | "blend";

export interface StrategySpec {
  key: string;
  name: string;
  family: Family;
  params: Record<string, any>;
  origin: "builtin" | "grid" | "llm";
  rationale?: string;
}

export interface Window {
  /** Eligible symbols (have the full lookback of prices), in column order. */
  symbols: string[];
  assets: Asset[];
  /** prices[t][i] over the lookback window, oldest first; last row is the rebalance date. */
  prices: number[][];
}

/** Tactical families may legitimately sit in bonds/cash, so the risk floor is not forced on them. */
export const TACTICAL: Family[] = ["dual_momentum", "trend"];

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
  if (spec.family === "equal_weight" || spec.family === "fixed_mix") return 30;
  return (p.lookback ?? 126) + (p.skip ?? 0) + 5;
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

  switch (spec.family) {
    case "equal_weight":
      return capAndNormalize(mask.map((m) => (m ? 1 : 0)), cap);

    case "fixed_mix":
      return fixedMix(w, p.classWeights ?? { equity: 0.6, bond: 0.4 }, w.assets.map(() => true));

    case "inverse_vol": {
      const vol = volatilities(dailyReturns(w.prices, lookback));
      return capAndNormalize(vol.map((v, i) => (mask[i] ? 1 / v : 0)), cap);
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

    case "min_variance":
    case "max_utility": {
      const idx = mask.map((m, i) => (m ? i : -1)).filter((i) => i >= 0);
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
