/**
 * How much of a winning backtest is luck? When hundreds of strategy × risk-level combinations
 * are tried, the best one looks good partly because it was the best of many. Two standard checks:
 *
 *  - Deflated Sharpe Ratio (Bailey & López de Prado, 2014): the probability that the winner's
 *    Sharpe is above what the best of N unskilled strategies would show by chance.
 *  - Probability of Backtest Overfitting via combinatorially symmetric cross-validation (CSCV):
 *    how often the in-sample winner lands in the bottom half out-of-sample.
 *
 * Both only ever see the selection window (train + validation); the test segment stays untouched.
 */
import { RISK_FREE } from "./metrics.js";

export function normCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804014327 * Math.exp((-x * x) / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}

/** Inverse standard normal CDF (Acklam's rational approximation, |error| < 1.2e-9). */
export function normInv(p: number): number {
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const lo = 0.02425;
  if (p < lo) { const q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  if (p > 1 - lo) return -normInv(1 - p);
  const q = p - 0.5, r = q * q;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
function moments(r: number[]) {
  const m = mean(r), n = r.length;
  let v = 0, s = 0, k = 0;
  for (const x of r) { const d = x - m; v += d * d; s += d * d * d; k += d * d * d * d; }
  v /= Math.max(1, n - 1);
  const sd = Math.sqrt(v) || 1e-12;
  return { mean: m, sd, skew: s / n / sd ** 3, kurt: k / n / sd ** 4 };
}

export interface Robustness {
  /** Strategies compared at this risk level. */
  trials: number;
  /** Trials after discounting for how correlated the strategies are with each other. */
  effectiveTrials: number;
  /** Annualised Sharpe of the pick on the selection window. */
  sharpe: number;
  /** Annualised Sharpe the luckiest of `effectiveTrials` unskilled strategies would be expected to show. */
  expectedMaxSharpe: number;
  /** Probability (0–1) that the pick's Sharpe is genuinely above that luck threshold. */
  deflatedSharpe: number;
  /** Probability of backtest overfitting (0–1); null when the window is too short. */
  pbo: number | null;
  /** Median share of in-sample Sharpe the in-sample winner kept out-of-sample (0–1). */
  retention: number | null;
  /** The pick's return after shrinking its excess over cash by `retention`. */
  adjustedCagr: number | null;
  verdict: "robust" | "plausible" | "fragile";
}

/**
 * @param returns  per-strategy daily returns on the selection window, all the same length
 * @param selected index of the chosen strategy
 * @param cagr     the chosen strategy's CAGR on that window (for the adjusted figure)
 */
export function assessRobustness(returns: number[][], selected: number, cagr: number, ppy = 252): Robustness | null {
  const N = returns.length, T = returns[0]?.length ?? 0;
  if (N < 2 || T < 120 || returns.some((r) => r.length !== T)) return null;
  const rf = RISK_FREE / ppy;
  const mo = returns.map(moments);
  const sr = mo.map((m) => (m.mean - rf) / m.sd);                 // per-period Sharpe of every trial

  // average pairwise correlation → effective number of independent trials
  let csum = 0, pairs = 0;
  const stride = Math.max(1, Math.floor(N / 24));                 // sample pairs on big pools
  for (let i = 0; i < N; i += stride) for (let j = i + 1; j < N; j += stride) {
    let c = 0;
    for (let t = 0; t < T; t++) c += (returns[i][t] - mo[i].mean) * (returns[j][t] - mo[j].mean);
    csum += c / (T - 1) / (mo[i].sd * mo[j].sd); pairs++;
  }
  const rho = pairs ? Math.max(0, Math.min(0.99, csum / pairs)) : 0;
  const nEff = Math.max(2, 1 + (N - 1) * (1 - rho));

  const srMean = mean(sr);
  const srVar = sr.reduce((s, x) => s + (x - srMean) ** 2, 0) / (N - 1);
  const gamma = 0.5772156649;
  const sr0 = Math.sqrt(srVar) * ((1 - gamma) * normInv(1 - 1 / nEff) + gamma * normInv(1 - 1 / (nEff * Math.E)));
  const s = sr[selected], m = mo[selected];
  const denom = Math.sqrt(Math.max(1e-9, 1 - m.skew * s + ((m.kurt - 1) / 4) * s * s));
  const dsr = normCdf(((s - sr0) * Math.sqrt(T - 1)) / denom);

  // CSCV: 8 blocks, every 4-vs-4 split
  const S = 8, size = Math.floor(T / S);
  let pbo: number | null = null, retention: number | null = null;
  if (size >= 20) {
    const bs = returns.map((r) => Array.from({ length: S }, (_, b) => {
      let a = 0, q = 0;
      for (let t = b * size; t < (b + 1) * size; t++) { const x = r[t] - rf; a += x; q += x * x; }
      return [a, q];
    }));
    const sharpeOn = (i: number, blocks: number[]) => {
      let a = 0, q = 0;
      for (const b of blocks) { a += bs[i][b][0]; q += bs[i][b][1]; }
      const n = blocks.length * size, mu = a / n, v = q / n - mu * mu;
      return v > 1e-18 ? mu / Math.sqrt(v) : 0;
    };
    let below = 0, combos = 0;
    const keep: number[] = [];
    for (let mask = 0; mask < 1 << S; mask++) {
      const is: number[] = [], oos: number[] = [];
      for (let b = 0; b < S; b++) (mask & (1 << b) ? is : oos).push(b);
      if (is.length !== S / 2) continue;
      let best = 0, bestSr = -Infinity;
      for (let i = 0; i < N; i++) { const v = sharpeOn(i, is); if (v > bestSr) { bestSr = v; best = i; } }
      const o = returns.map((_, i) => sharpeOn(i, oos));
      const rank = o.filter((v) => v <= o[best]).length / (N + 1);
      if (rank <= 0.5) below++;
      if (bestSr > 1e-9) keep.push(Math.max(0, Math.min(1, o[best] / bestSr)));
      combos++;
    }
    pbo = combos ? below / combos : null;
    if (keep.length) { keep.sort((x, y) => x - y); retention = keep[Math.floor(keep.length / 2)]; }
  }

  const ann = Math.sqrt(ppy);
  const verdict: Robustness["verdict"] = pbo != null && pbo > 0.5 ? "fragile" : dsr >= 0.9 && (pbo ?? 0) <= 0.25 ? "robust" : dsr < 0.5 ? "fragile" : "plausible";
  return {
    trials: N, effectiveTrials: Math.round(nEff * 10) / 10,
    sharpe: s * ann, expectedMaxSharpe: sr0 * ann, deflatedSharpe: dsr, pbo, retention,
    adjustedCagr: retention == null ? null : RISK_FREE + (cagr - RISK_FREE) * retention,
    verdict,
  };
}

/** Daily returns of an equity curve between two dates (inclusive). */
export function returnsBetween(dates: string[], equity: number[], start: string, end: string): number[] {
  const out: number[] = [];
  for (let i = 1; i < dates.length; i++) if (dates[i] > start && dates[i] <= end) out.push(equity[i] / equity[i - 1] - 1);
  return out;
}
