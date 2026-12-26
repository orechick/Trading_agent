/**
 * Recent portfolio-construction methods, each adapted from a 2026 paper (see docs/research):
 *   pso         adaptive hybrid particle swarm (arXiv 2608.11258): mean/CVaR with at most K holdings
 *   cem         tiered cross-entropy method (arXiv 2610.01319): risk limits first, return last
 *   schur_hrp   Schur-complement hierarchical risk parity (arXiv 2612.25190)
 *   ml_ensemble bagged ensemble of different return predictors (arXiv 2611.12389)
 *
 * PSO and CEM are used only where the problem is not convex (a limit on the number of holdings, ordered
 * risk limits); plain mean-variance is already solved exactly elsewhere. The papers behind them are not
 * about portfolios, so these are our transfer of the method, and the backtest decides whether they earn a place.
 * Random numbers come from a generator seeded by the decision date: the same day gives the same weights.
 */
import { hash } from "./recall.js";
import { capAndNormalize, covariance, dailyReturns, ML_FEATURE_LOOKBACK, mlFeatures, projectCapped, zscore, type Window } from "./strategies.js";

const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
const mean = (a: number[]) => (a.length ? sum(a) / a.length : 0);
const std = (a: number[]) => { const m = mean(a); return Math.sqrt(sum(a.map((x) => (x - m) ** 2)) / Math.max(1, a.length)); };

export function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
/** The random draws depend on the decision date alone. Tied to the prices, every dividend that rescales a history would redraw them and reshuffle the ranking. */
const windowSeed = (w: Window) => hash(w.dates?.[w.dates.length - 1] ?? `row ${w.prices.length}`);

/**
 * Keep the optimisers to a size their data can support: funds stay, and of the stocks only those with the best
 * trailing return per unit of risk and those with the lowest volatility. Uses the window only, so no hindsight.
 */
export function screen(w: Window, idx: number[], maxNames: number): number[] {
  if (idx.length <= maxNames) return idx;
  const etfs = idx.filter((i) => w.assets[i].kind === "etf"), stocks = idx.filter((i) => w.assets[i].kind !== "etf");
  const room = Math.max(4, maxNames - etfs.length);
  const T = w.prices.length - 1, from = Math.max(1, T - 126);
  const stat = stocks.map((i) => {
    let s = 0, s2 = 0; const n = T - from + 1;
    for (let t = from; t <= T; t++) { const r = w.prices[t][i] / w.prices[t - 1][i] - 1; s += r; s2 += r * r; }
    const vol = Math.sqrt(Math.max(1e-12, s2 / n - (s / n) ** 2));
    return { i, vol, mom: s / n / vol };
  });
  const keep = new Set<number>(stat.slice().sort((a, b) => b.mom - a.mom).slice(0, Math.ceil(room / 2)).map((x) => x.i));
  for (const x of stat.slice().sort((a, b) => a.vol - b.vol)) { if (keep.size >= room) break; keep.add(x.i); }
  return [...etfs, ...stocks.filter((i) => keep.has(i))].sort((a, b) => a - b);
}

/** Non-overlapping 5-session returns, newest window last. */
function weekly(w: Window, idx: number[], lookback: number): number[][] {
  const T = w.prices.length - 1, rows: number[][] = [];
  for (let t = T; t - 5 >= Math.max(0, T - lookback); t -= 5) rows.push(idx.map((i) => w.prices[t][i] / w.prices[t - 5][i] - 1));
  return rows.reverse();
}
const TAIL = 0.1;
/** Average loss in the worst tenth of weeks, and which weeks those are. */
function cvar(R: number[][], x: number[]): { value: number; tail: number[]; port: number[] } {
  const port = R.map((r) => { let s = 0; for (let j = 0; j < x.length; j++) s += r[j] * x[j]; return s; });
  const k = Math.max(1, Math.ceil(R.length * TAIL));
  const tail = port.map((_, i) => i).sort((a, b) => port[a] - port[b]).slice(0, k);
  return { value: -mean(tail.map((i) => port[i])), tail, port };
}
/** Keep the K largest weights and spread the rest over them within the caps. */
function limitNames(x: number[], caps: number[], K: number): number[] {
  if (K >= x.length) return projectCapped(x, caps);
  const top = new Set(x.map((v, i) => [v, i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]).slice(0, K).map((v) => v[1]));
  const c = caps.map((v, i) => (top.has(i) ? v : 0));
  return projectCapped(x.map((v, i) => (top.has(i) ? v : 0)), c);
}
const shrunkMean = (R: number[][], keep: number) => {
  const raw = R[0].map((_, j) => mean(R.map((r) => r[j])) * 50.4), g = mean(raw);
  return raw.map((m) => keep * m + (1 - keep) * g);
};
const spread = (n: number, idx: number[], x: number[]) => { const out = new Array<number>(n).fill(0); idx.forEach((i, k) => (out[i] = x[k])); return out; };

// ---------- particle swarm ----------
export interface PsoParams { lookback?: number; maxNames?: number; riskAversion?: number; shrink?: number; gradient?: boolean; particles?: number; iterations?: number }

/** Maximise yearly return - aversion * CVaR over portfolios of at most `maxNames` holdings. */
export function psoWeights(w: Window, idx0: number[], capAll: number[], p: PsoParams): number[] {
  const n = w.symbols.length, idx = screen(w, idx0, 30);
  const R = weekly(w, idx, p.lookback ?? 378);
  if (idx.length < 2 || R.length < 20) return new Array(n).fill(0);
  const caps = idx.map((i) => capAll[i]), d = idx.length;
  // enough names to be fully invested within the per-asset caps
  const sorted = [...caps].sort((a, b) => a - b); let need = 0, acc = 0;
  while (need < d && acc < 1) acc += sorted[need++];
  const K = Math.min(d, Math.max(p.maxNames ?? 10, need));
  const mu = shrunkMean(R, p.shrink ?? 0.4), lam = p.riskAversion ?? 4;
  const score = (x: number[]) => { let s = 0; for (let j = 0; j < d; j++) s += mu[j] * x[j]; return s - lam * cvar(R, x).value; };
  const grad = (x: number[]) => { const { tail } = cvar(R, x); return mu.map((m, j) => m + (lam * sum(tail.map((t) => R[t][j]))) / tail.length); };
  const rnd = seededRandom(windowSeed(w));
  const N = p.particles ?? 24, iters = p.iterations ?? 45;
  const vol = R[0].map((_, j) => std(R.map((r) => r[j])) || 1e-6);
  const starts = [caps.map(() => 1), vol.map((v) => 1 / v), mu.map((m) => Math.max(0, m))];
  const X = Array.from({ length: N }, (_, k) => limitNames((() => { const s = starts[k] ?? caps.map(() => -Math.log(1 - rnd())); const t = sum(s) || 1; return s.map((v) => v / t); })(), caps, K));
  const V = X.map(() => new Array<number>(d).fill(0)), G2 = X.map(() => new Array<number>(d).fill(0)), D2 = X.map(() => new Array<number>(d).fill(0));
  const best = X.map((x) => [...x]), bestF = X.map(score);
  let g = bestF.indexOf(Math.max(...bestF)), gx = [...best[g]], gf = bestF[g];
  const diversity = () => mean(caps.map((_, j) => std(X.map((x) => x[j]))));
  const D0 = diversity();
  for (let t = 0; t < iters; t++) {
    const inertia = 0.9 - (0.5 * t) / Math.max(1, iters - 1);
    // gradient influence rises as the swarm converges
    const alpha = D0 > 1e-12 ? 0.1 + 0.9 / (1 + Math.exp(5 * (diversity() / D0 - 0.3))) : 0.1;
    for (let k = 0; k < N; k++) {
      const x = X[k], v = V[k];
      const moved = x.map((xj, j) => {
        const lim = 0.2 * caps[j];
        v[j] = Math.max(-lim, Math.min(lim, inertia * v[j] + 2 * rnd() * (best[k][j] - xj) + 2 * rnd() * (gx[j] - xj)));
        return xj + v[j];
      });
      let nx = limitNames(moved, caps, K);
      for (let j = 0; j < d; j++) if (Math.abs(nx[j] - moved[j]) > lim(caps[j])) v[j] = 0;
      if (p.gradient !== false) {
        const gr = grad(nx);
        nx = limitNames(nx.map((xj, j) => {
          if (xj <= 0) return 0;                             // steps stay inside the current set of holdings
          G2[k][j] = 0.95 * G2[k][j] + 0.05 * gr[j] ** 2;
          const step = (Math.sqrt(D2[k][j] + 1e-6) / Math.sqrt(G2[k][j] + 1e-6)) * gr[j];
          D2[k][j] = 0.95 * D2[k][j] + 0.05 * step ** 2;
          return Math.max(1e-9, xj + alpha * step);
        }), caps, K);
      }
      X[k] = nx;
      const f = score(nx);
      if (f > bestF[k]) { bestF[k] = f; best[k] = [...nx]; if (f > gf) { gf = f; gx = [...nx]; g = k; } }
    }
  }
  return spread(n, idx, gx);
}
const lim = (cap: number) => 0.05 * cap;

// ---------- cross-entropy method ----------
export interface CemParams { lookback?: number; maxNames?: number; riskLimit?: number; shrink?: number; samples?: number; iterations?: number }

const drawdown = (port: number[]) => { let v = 1, peak = 1, dd = 0; for (const r of port) { v *= 1 + r; peak = Math.max(peak, v); dd = Math.max(dd, 1 - v / peak); } return dd; };

/**
 * Ordered goals: first keep tail losses under a share of what an equal-weight mix suffered, then the same for the
 * deepest drawdown, and only among portfolios that pass both look for return.
 */
export function cemWeights(w: Window, idx0: number[], capAll: number[], p: CemParams): number[] {
  const n = w.symbols.length, idx = screen(w, idx0, 30);
  const R = weekly(w, idx, p.lookback ?? 378);
  if (idx.length < 2 || R.length < 20) return new Array(n).fill(0);
  const caps = idx.map((i) => capAll[i]), d = idx.length;
  const sorted = [...caps].sort((a, b) => a - b); let need = 0, acc = 0;
  while (need < d && acc < 1) acc += sorted[need++];
  const K = Math.min(d, Math.max(p.maxNames ?? 12, need));
  const mu = shrunkMean(R, p.shrink ?? 0.4);
  const ew = projectCapped(caps.map(() => 1 / d), caps), ref = cvar(R, ew), share = p.riskLimit ?? 0.8;
  const limC = share * Math.max(ref.value, 0.002), limD = share * Math.max(drawdown(ref.port), 0.01);
  interface Cand { x: number[]; m: [number, number, number] }
  const evaluate = (x: number[]): Cand => { const c = cvar(R, x); let ret = 0; for (let j = 0; j < d; j++) ret += mu[j] * x[j]; return { x, m: [limC - c.value + 1e-9, limD - drawdown(c.port) + 1e-9, ret] }; };
  const tierOf = (c: Cand) => (c.m[0] <= 0 ? 0 : c.m[1] <= 0 ? 1 : 2);
  const better = (a: Cand, b: Cand) => tierOf(b) - tierOf(a) || b.m[tierOf(b)] - a.m[tierOf(a)];
  const rnd = seededRandom(windowSeed(w) ^ 0x9e3779b9);
  const S = p.samples ?? 160, iters = p.iterations ?? 14, elite = Math.max(12, Math.round(S * 0.12));
  let m = [...ew], sd = caps.map((c) => Math.max(0.02, c / 2));
  let best = evaluate(limitNames(ew, caps, K));
  for (let it = 0; it < iters; it++) {
    const cands = Array.from({ length: S }, () => evaluate(limitNames(m.map((v, j) => v + sd[j] * gauss(rnd)), caps, K))).sort(better);
    if (better(cands[0], best) < 0) best = cands[0];
    const el = cands.slice(0, elite), floor = 0.005 * (1 - it / iters);
    m = m.map((v, j) => 0.7 * mean(el.map((c) => c.x[j])) + 0.3 * v);
    sd = sd.map((v, j) => Math.max(floor, 0.7 * std(el.map((c) => c.x[j])) + 0.3 * v));
  }
  return spread(n, idx, best.x);
}

// ---------- Schur-complement hierarchical risk parity ----------
/** Solve M X = B for a symmetric positive-definite M by Cholesky (a tiny ridge is added if needed). */
function cholSolve(M: number[][], B: number[][]): number[][] {
  const n = M.length, L = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const eps = 1e-12 * (mean(M.map((r, i) => r[i])) || 1);
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
    let s = M[i][j]; for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
    L[i][j] = i === j ? Math.sqrt(Math.max(s, eps)) : s / L[j][j];
  }
  const m = B[0].length, X = B.map((r) => [...r]);
  for (let c = 0; c < m; c++) {
    for (let i = 0; i < n; i++) { let s = X[i][c]; for (let k = 0; k < i; k++) s -= L[i][k] * X[k][c]; X[i][c] = s / L[i][i]; }
    for (let i = n - 1; i >= 0; i--) { let s = X[i][c]; for (let k = i + 1; k < n; k++) s -= L[k][i] * X[k][c]; X[i][c] = s / L[i][i]; }
  }
  return X;
}
const transpose = (A: number[][]) => A[0].map((_, j) => A.map((r) => r[j]));
const mul = (A: number[][], B: number[][]) => A.map((r) => B[0].map((_, j) => { let s = 0; for (let k = 0; k < r.length; k++) s += r[k] * B[k][j]; return s; }));

/** Raw (unnormalised) allocation: gamma 0 is hierarchical risk parity, 1 is unconstrained minimum variance. */
export function schurAllocate(M: number[][], t: number[], gamma: number, split?: number): number[] {
  const n = M.length;
  if (n === 1) return [t[0] / M[0][0] ** gamma];
  const c = split && split > 0 && split < n ? split : n >> 1;
  const A = M.slice(0, c).map((r) => r.slice(0, c)), B = M.slice(0, c).map((r) => r.slice(c)), D = M.slice(c).map((r) => r.slice(c));
  const Bt = transpose(B), DinvBt = cholSolve(D, Bt), AinvB = cholSolve(A, B);
  const schur = (P: number[][], U: number[][], V: number[][]) => { const UV = mul(U, V); return P.map((r, i) => r.map((v, j) => v - (gamma * (UV[i][j] + UV[j][i])) / 2)); };
  const C = schur(A, B, DinvBt), E = schur(D, Bt, AinvB);
  const nu = (Q: number[][]) => { const u = Q.map((r, i) => 1 / Math.max(r[i], 1e-18)), s = sum(u), x = u.map((v) => v / s); return sum(Q.map((r, i) => x[i] * sum(r.map((v, j) => v * x[j])))); };
  const vA = nu(C), vD = nu(E);
  const sA = t.slice(0, c).map((v) => v * (1 - ((1 - gamma) * vA) / (vA + vD))), sD = t.slice(c).map((v) => v * (1 - ((1 - gamma) * vD) / (vA + vD)));
  const x1 = cholSolve(D, sD.map((v) => [v])), x2 = cholSolve(A, sA.map((v) => [v]));
  const bA = sA.map((v, i) => v - gamma * sum(B[i].map((b, j) => b * x1[j][0]))), bD = sD.map((v, i) => v - gamma * sum(Bt[i].map((b, j) => b * x2[j][0])));
  return [...schurAllocate(C, bA, gamma), ...schurAllocate(E, bD, gamma)];
}
/** Single-linkage leaf order of a distance matrix, and the size of the first branch at the root. */
export function clusterOrder(cov: number[][]): { order: number[]; split: number } {
  const n = cov.length;
  let groups = Array.from({ length: n }, (_, i) => [i]), split = n >> 1;
  const D = cov.map((r, i) => r.map((v, j) => Math.sqrt(Math.max(0, (1 - v / Math.sqrt(cov[i][i] * cov[j][j])) / 2))));
  while (groups.length > 1) {
    let a = 0, b = 1, lo = Infinity;
    for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) if (D[i][j] < lo) { lo = D[i][j]; a = i; b = j; }
    split = groups[a].length;
    groups[a] = [...groups[a], ...groups[b]];
    for (let j = 0; j < groups.length; j++) if (j !== a && j !== b) D[a][j] = D[j][a] = Math.min(D[a][j], D[b][j]);
    groups.splice(b, 1); D.splice(b, 1); for (const r of D) r.splice(b, 1);
  }
  return { order: groups[0], split };
}
export function schurWeights(w: Window, idx0: number[], capAll: number[], p: { lookback?: number; gamma?: number }): number[] {
  const n = w.symbols.length;
  const all = screen(w, idx0, 50), ret0 = dailyReturns(w.prices, p.lookback ?? 252);
  // near-cash funds would swallow the whole allocation
  const idx = all.filter((i) => std(ret0.map((r) => r[i])) * Math.sqrt(252) > 0.02);
  if (idx.length < 2) return new Array(n).fill(0);
  const cov = covariance(ret0.map((r) => idx.map((i) => r[i])));
  const { order, split } = clusterOrder(cov);
  const M = order.map((i) => order.map((j) => cov[i][j]));
  const run = (gamma: number) => schurAllocate(M, order.map(() => 1), gamma, split);
  let raw = run(Math.max(0, Math.min(1, p.gamma ?? 0.5)));
  const total = sum(raw);
  // near a zero budget the portfolio is undefined; plain hierarchical risk parity always exists
  if (!(total > 0) || sum(raw.map(Math.abs)) / total > 5) raw = run(0);
  const out = new Array<number>(n).fill(0);
  order.forEach((k, pos) => (out[idx[k]] = Math.max(0, raw[pos])));
  return capAndNormalize(out, capAll);
}

// ---------- ensemble of predictors ----------
type Predictor = (x: number[]) => number;
interface DateBlock { X: number[][]; y: number[]; xtx: number[][]; xty: number[] }

function linearFit(blocks: DateBlock[], feats: number[], l1: number, l2: number): Predictor {
  const F = feats.length, A = feats.map(() => new Array<number>(F).fill(0)), b = new Array<number>(F).fill(0); let n = 0;
  for (const bl of blocks) { n += bl.y.length; feats.forEach((f, i) => { b[i] += bl.xty[f]; feats.forEach((g, j) => (A[i][j] += bl.xtx[f][g])); }); }
  const beta = new Array<number>(F).fill(0);
  for (let it = 0; it < 60; it++) for (let i = 0; i < F; i++) {      // coordinate descent on the elastic-net objective
    let r = b[i] / n; for (let j = 0; j < F; j++) if (j !== i) r -= (A[i][j] / n) * beta[j];
    beta[i] = (Math.sign(r) * Math.max(0, Math.abs(r) - l1)) / (A[i][i] / n + l2);
  }
  return (x) => { let s = 0; for (let i = 0; i < F; i++) s += beta[i] * x[feats[i]]; return s; };
}
function treeFit(blocks: DateBlock[], feats: number[], depth: number): Predictor {
  const X = blocks.flatMap((b) => b.X), y = blocks.flatMap((b) => b.y);
  const CUTS = [-1.2, -0.7, -0.3, 0, 0.3, 0.7, 1.2], minLeaf = Math.max(20, X.length * 0.05);
  const grow = (rows: number[], d: number): Predictor => {
    const m = mean(rows.map((r) => y[r])); let best = { gain: 1e-9, f: -1, c: 0 };
    if (d > 0) for (const f of feats) for (const c of CUTS) {
      let nl = 0, sl = 0, st = 0; for (const r of rows) { st += y[r]; if (X[r][f] <= c) { nl++; sl += y[r]; } }
      const nr = rows.length - nl; if (nl < minLeaf || nr < minLeaf) continue;
      const gain = sl ** 2 / nl + (st - sl) ** 2 / nr - st ** 2 / rows.length; if (gain > best.gain) best = { gain, f, c };
    }
    if (best.f < 0) return () => m;
    const L = grow(rows.filter((r) => X[r][best.f] <= best.c), d - 1), R = grow(rows.filter((r) => X[r][best.f] > best.c), d - 1), { f, c } = best;
    return (x) => (x[f] <= c ? L(x) : R(x));
  };
  return grow(y.map((_, i) => i), depth);
}
const rankOf = (v: number[]) => { const o = v.map((_, i) => i).sort((a, b) => v[a] - v[b]), r = new Array<number>(v.length); o.forEach((i, k) => (r[i] = k)); return r; };
const corr = (a: number[], b: number[]) => { const ma = mean(a), mb = mean(b); let s = 0, x = 0, y = 0; a.forEach((v, i) => { s += (v - ma) * (b[i] - mb); x += (v - ma) ** 2; y += (b[i] - mb) ** 2; }); return x > 0 && y > 0 ? s / Math.sqrt(x * y) : NaN; };

/**
 * Ridge, lasso and shallow-tree members, each on its own bootstrap of past dates and half of the features. Members
 * that rank poorly on the most recent known outcomes are dropped; the rest vote equally. Labels always end before
 * the window's last row, with a gap between fitting and validation so no outcome is shared.
 */
export function ensembleScores(w: Window, idx: number[], p: { horizon?: number }): { scores: number[]; members: number; kept: number } {
  const hz = p.horizon ?? 21, T = w.prices.length - 1, F = 6, rnd = seededRandom(windowSeed(w) ^ 0x51ed27);
  const blocks: { t: number; b: DateBlock }[] = [];
  for (let t = T - hz; t >= ML_FEATURE_LOOKBACK; t -= 10) {
    const X = mlFeatures(w.prices, t, idx), y = zscore(idx.map((i) => w.prices[t + hz][i] / w.prices[t][i] - 1));
    const xtx = Array.from({ length: F }, () => new Array<number>(F).fill(0)), xty = new Array<number>(F).fill(0);
    X.forEach((x, a) => { for (let f = 0; f < F; f++) { xty[f] += x[f] * y[a]; for (let g = 0; g < F; g++) xtx[f][g] += x[f] * x[g]; } });
    blocks.push({ t, b: { X, y, xtx, xty } });
  }
  blocks.reverse();
  const nVal = Math.max(3, Math.round(blocks.length * 0.25)), val = blocks.slice(-nVal), train = blocks.filter((x) => x.t + hz <= (val[0]?.t ?? 0));
  if (train.length < 6) return { scores: idx.map(() => 0), members: 0, kept: 0 };
  const now = mlFeatures(w.prices, T, idx), members: { s: number[]; ic: number }[] = [];
  const kinds = [...[0.3, 1, 3, 1, 3, 0.3].map((l2) => ({ l1: 0, l2, depth: 0 })), ...[0.005, 0.01, 0.02, 0.01].map((l1) => ({ l1, l2: 0.05, depth: 0 })), ...[2, 2, 3, 3, 2, 3].map((depth) => ({ l1: 0, l2: 0, depth }))];
  // four samples per kind of model: with one, the luck of the draw alone moved the return of four backtest years by ±0.7 points a year; four samples halve that
  Array.from({ length: 4 }, () => kinds).flat().forEach((k, m) => {
    const boot = Array.from({ length: train.length }, () => train[Math.floor(rnd() * train.length)].b);
    const order = Array.from({ length: F }, (_, i) => i).sort(() => rnd() - 0.5), feats = [...new Set([m % F, ...order])].slice(0, 3);
    const f = k.depth ? treeFit(boot, feats, k.depth) : linearFit(boot, feats, k.l1, k.l2);
    const s = now.map(f);
    if (std(s) < 1e-12) return;
    const ics = val.map(({ b }) => corr(rankOf(b.X.map(f)), rankOf(b.y))).filter(Number.isFinite);
    if (ics.length) members.push({ s: zscore(s), ic: mean(ics) });
  });
  if (!members.length) return { scores: idx.map(() => 0), members: 4 * kinds.length, kept: 0 };
  const cut = mean(members.map((m) => m.ic)) - 1.5 * std(members.map((m) => m.ic));
  let kept = members.filter((m) => m.ic >= cut); if (kept.length < 3) kept = members;
  return { scores: idx.map((_, i) => mean(kept.map((m) => m.s[i]))), members: 4 * kinds.length, kept: kept.length };
}
