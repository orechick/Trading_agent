/**
 * Learned models, each chosen because published tests on real markets support the idea (see docs/research):
 *   jump_regime  statistical jump model for bull/bear regimes (arXiv 2402.05272)
 *   rank_boost   learning to rank with boosted trees, LambdaMART (arXiv 2012.07149)
 *   sharpe_net   variable selection + LSTM trained directly on the Sharpe ratio after costs,
 *                average of three seeds (arXiv 2603.01820 and 2607.00475)
 *   ml_adaptive  model type and length of the training window chosen together by a tournament,
 *                on a validation period that adapts too (arXiv 2512.23596)
 *
 * They are small versions that train on this app's own prices in seconds. Models that are refitted per
 * half-year only see prices up to the first session of that period, so nothing later can leak in through the cache.
 */
import { ML_FEATURE_LOOKBACK, zscore, type Window } from "./strategies.js";
import { seededRandom } from "./optimizers.js";
import { hash, pricePrint, Recall } from "./recall.js";

const sum = (a: ArrayLike<number>) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; };
const mean = (a: ArrayLike<number>) => (a.length ? sum(a) / a.length : 0);
const sdev = (a: ArrayLike<number>) => { const m = mean(a); let s = 0; for (let i = 0; i < a.length; i++) s += (a[i] - m) ** 2; return Math.sqrt(s / Math.max(1, a.length)); };
export const HORIZON = 21;
/** Sessions before a decision that rank_boost and sharpe_net need. */
export const LEARNER_HISTORY = 587;   // features 126 + outcome 21 + 440 to learn from (a literal: strategies.ts imports this file)

/** A fixed, unselected sample of names to learn from: picking by past return would teach the model its own selection. */
function sample(w: Window, idx: number[], n: number): number[] {
  return idx.length <= n ? idx : [...idx].sort((a, b) => hash(w.symbols[a]) - hash(w.symbols[b]) || a - b).slice(0, n).sort((a, b) => a - b);
}

/** Last row of the window that a model refitted every `months` may learn from: the first session of the current period. */
export function anchorRow(dates: string[] | undefined, last: number, months: 3 | 6): number {
  if (!dates) return last;
  const period = (d: string) => `${d.slice(0, 4)}-${Math.floor((Number(d.slice(5, 7)) - 1) / months)}`;
  let t = last; while (t > 0 && period(dates[t - 1]) === period(dates[last])) t--;
  return t;
}
function cached<T>(w: Window, key: string, make: () => T): T {
  if (!w.models) return make();
  if (!w.models.has(key)) w.models.set(key, make());
  return w.models.get(key) as T;
}
/** Trained models also outlive one price matrix: tomorrow's run only has to train what is new. */
const trained = new Recall<unknown>(1500);
/** Where a model learns. In a backtest that is the whole market up to the day the period began, so one model serves every month and every country of that period. */
export interface Lesson { w: Window; idx: number[] }
/** A model belongs to the names it learned from, so the answer never depends on what another run happened to train first. */
const learned = <T>(w: Window, key: string, names: number[], last: number, make: () => T): T => {
  const id = `${key}|${last}|${hash(names.map((i) => w.symbols[i]).join())}`;
  return cached(w, id, () => trained.get(id, pricePrint(w.symbols, w.prices, names, last), make) as T);
};

// ---------- features ----------
export const RANK_FEATURES = ["1w return", "1m return", "3m return", "6m return", "1m per risk", "3m per risk", "6m per risk", "3m volatility", "distance from 6m high", "trend 8/24", "trend 16/48", "trend 32/96"];
const F = RANK_FEATURES.length;

/** Feature table per requested row: values are ranks inside the cross-section, from -1 (lowest) to 1 (highest). */
export function rankFeatures(prices: number[][], rows: number[], idx: number[]): Map<number, Float64Array[]> {
  const want = new Set(rows), n = idx.length, T = Math.max(...rows), raw = new Map<number, Float64Array>(rows.map((t) => [t, new Float64Array(n * F)]));
  const spans = [8, 24, 16, 48, 32, 96], k = spans.map((s) => 1 / s);
  idx.forEach((i, a) => {
    const first = prices[0][i], ema = spans.map(() => first);
    for (let t = 1; t <= T; t++) {
      const p = prices[t][i];
      for (let e = 0; e < 6; e++) ema[e] += k[e] * (p - ema[e]);
      if (!want.has(t)) continue;
      let hi = 0; for (let j = Math.max(0, t - ML_FEATURE_LOOKBACK); j <= t; j++) hi = Math.max(hi, prices[j][i]);
      let s = 0, s2 = 0, ps = 0, ps2 = 0;
      for (let j = t - 62; j <= t; j++) { const r = prices[j][i] / prices[j - 1][i] - 1; s += r; s2 += r * r; ps += prices[j][i]; ps2 += prices[j][i] ** 2; }
      const vol = Math.sqrt(Math.max(1e-12, s2 / 63 - (s / 63) ** 2)), psd = Math.sqrt(Math.max(1e-12, ps2 / 63 - (ps / 63) ** 2));
      const ret = (d: number) => p / prices[t - d][i] - 1, r21 = ret(21), r63 = ret(63), r126 = ret(126);
      raw.get(t)!.set([ret(5), r21, r63, r126, r21 / vol, r63 / vol, r126 / vol, vol, p / hi - 1, (ema[0] - ema[1]) / psd, (ema[2] - ema[3]) / psd, (ema[4] - ema[5]) / psd], a * F);
    }
  });
  const out = new Map<number, Float64Array[]>();
  for (const [t, X] of raw) {
    const R = idx.map(() => new Float64Array(F));
    for (let f = 0; f < F; f++) {
      const order = idx.map((_, a) => a).sort((a, b) => X[a * F + f] - X[b * F + f] || a - b);
      order.forEach((a, pos) => (R[a][f] = n > 1 ? (2 * pos) / (n - 1) - 1 : 0));
    }
    out.set(t, R);
  }
  return out;
}
const range = (from: number, to: number, step: number) => { const out: number[] = []; for (let t = to; t >= from; t -= step) out.push(t); return out.reverse(); };

// ---------- learning to rank: LambdaMART ----------
const BINS = 16, GRADES = 5;
type Node = { f: number; c: number; l: Node; r: Node } | { v: number };
const leaf = (n: Node): n is { v: number } => "v" in n;
const evalTree = (n: Node, x: ArrayLike<number>): number => { while (!leaf(n)) n = x[n.f] <= n.c ? n.l : n.r; return n.v; };
const binOf = (x: number) => Math.min(BINS - 1, Math.max(0, Math.floor(((x + 1) / 2) * BINS)));
const edge = (b: number) => ((b + 1) / BINS) * 2 - 1;

/** Gradients that push better outcomes above worse ones, weighted by how much a swap would change NDCG. */
export function lambdas(score: Float64Array, grade: Int8Array): { g: Float64Array; h: Float64Array } {
  const n = score.length, g = new Float64Array(n), h = new Float64Array(n), order = Array.from({ length: n }, (_, i) => i).sort((a, b) => score[b] - score[a] || a - b);
  const disc = new Float64Array(n); order.forEach((i, r) => (disc[i] = 1 / Math.log2(r + 2)));
  const gain = Float64Array.from(grade, (x) => 2 ** x - 1), ideal = sum([...gain].sort((a, b) => b - a).map((x, r) => x / Math.log2(r + 2))) || 1;
  const e = Float64Array.from(score, Math.exp);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    if (grade[i] <= grade[j]) continue;
    const rho = e[j] / (e[i] + e[j]), d = ((gain[i] - gain[j]) * Math.abs(disc[i] - disc[j])) / ideal;
    g[i] += rho * d; g[j] -= rho * d; const c = rho * (1 - rho) * d; h[i] += c; h[j] += c;
  }
  return { g, h };
}

export interface RankParams { trees?: number; depth?: number; rate?: number; bags?: number }
export type Ranker = (x: ArrayLike<number>) => number;
/** The average opinion today, two weeks ago and four weeks ago: a name has to stay attractive, which halves needless trading. */
const LATELY = [0, 10, 20];
function steady(w: Window, idx: number[], model: Ranker): number[] {
  const T = w.prices.length - 1, X = rankFeatures(w.prices, LATELY.map((d) => T - d), idx);
  return idx.map((_, i) => mean(LATELY.map((d) => model(X.get(T - d)![i]))));
}
/** Fit on lists of (features, forward outcome), one list per past date. */
export function fitRanker(lists: { X: Float64Array[]; y: number[] }[], p: RankParams, seed: number): Ranker {
  const trees = p.trees ?? 40, depth = p.depth ?? 3, rate = p.rate ?? 0.1, bags = p.bags ?? 3, rnd = seededRandom(seed), all: Node[] = [];
  const data = lists.map(({ X, y }) => {
    const o = y.map((_, i) => i).sort((a, b) => y[a] - y[b]), grade = new Int8Array(y.length); o.forEach((i, r) => (grade[i] = Math.floor((r * GRADES) / y.length)));
    return { X, grade, bin: X.map((x) => Uint8Array.from(x, binOf)) };
  });
  for (let b = 0; b < bags; b++) {
    const boot = Array.from({ length: data.length }, () => data[Math.floor(rnd() * data.length)]), S = boot.map((d) => new Float64Array(d.X.length)), B = boot.flatMap((d) => d.bin), total = B.length, every = Int32Array.from({ length: total }, (_, i) => i);
    for (let k = 0; k < trees; k++) {
      const G = new Float64Array(total), H = new Float64Array(total); let at = 0;
      boot.forEach((d, q) => { const { g, h } = lambdas(S[q], d.grade); G.set(g, at); H.set(h, at); at += g.length; });
      const feats = Array.from({ length: F }, (_, f) => f).filter(() => rnd() < 0.6), minLeaf = Math.max(10, G.length * 0.04), L2 = 1 + sum(H) * 0.02;
      const grow = (rows: Int32Array, d: number): Node => {
        let g0 = 0, h0 = 0; for (const r of rows) { g0 += G[r]; h0 += H[r]; }
        let best = { gain: 1e-9, f: -1, b: 0 };
        if (d > 0) for (const f of feats) {
          const hg = new Float64Array(BINS), hh = new Float64Array(BINS), hn = new Int32Array(BINS);
          for (const r of rows) { const q = B[r][f]; hg[q] += G[r]; hh[q] += H[r]; hn[q]++; }
          let gl = 0, hl = 0, nl = 0;
          for (let q = 0; q < BINS - 1; q++) {
            gl += hg[q]; hl += hh[q]; nl += hn[q];
            if (nl < minLeaf || rows.length - nl < minLeaf) continue;
            const gain = gl ** 2 / (hl + L2) + (g0 - gl) ** 2 / (h0 - hl + L2) - g0 ** 2 / (h0 + L2);
            if (gain > best.gain) best = { gain, f, b: q };
          }
        }
        if (best.f < 0) return { v: (rate * g0) / (h0 + L2) };
        const { f, b: q } = best;
        return { f, c: edge(q) - 1e-9, l: grow(rows.filter((r) => B[r][f] <= q), d - 1), r: grow(rows.filter((r) => B[r][f] > q), d - 1) };
      };
      const tree = grow(every, depth);
      all.push(tree);
      boot.forEach((d, q) => d.X.forEach((x, i) => (S[q][i] += evalTree(tree, x))));
    }
  }
  return (x) => { let s = 0; for (const t of all) s += evalTree(t, x); return s / bags; };
}

export function rankScores(target: Window, idx: number[], p: RankParams & { key?: string }, from: Lesson = { w: target, idx }): number[] {
  const w = from.w, T = w.prices.length - 1, a = anchorRow(w.dates, T, 6), names = sample(w, from.idx, 120);
  const model = learned(w, `rank|${p.key}|${w.dates?.[a] ?? a}`, names, a, () => {
    const rows = range(ML_FEATURE_LOOKBACK, a - HORIZON, 10);
    if (names.length < 4 || rows.length < 8) return null;
    const X = rankFeatures(w.prices, rows, names);
    return fitRanker(rows.map((t) => ({ X: X.get(t)!, y: names.map((i) => w.prices[t + HORIZON][i] / w.prices[t][i] - 1) })), p, hash(p.key ?? "rank"));
  });
  return model ? steady(target, idx, model) : idx.map(() => 0);
}

// ---------- end-to-end network ----------
const STEPS = 8, STRIDE = 10, HID = 6, IN = F + HID + 1, P = F + 4 * HID * IN + HID;

interface Tape { gate: Float64Array; cand: Float64Array; c: Float64Array; h: Float64Array; x: Float64Array }
const tape = (): Tape => ({ gate: new Float64Array(STEPS * 3 * HID), cand: new Float64Array(STEPS * HID), c: new Float64Array((STEPS + 1) * HID), h: new Float64Array((STEPS + 1) * HID), x: new Float64Array(STEPS * IN) });
function selection(th: Float64Array): Float64Array {   // one softmax weight per feature, scaled to average 1
  const v = new Float64Array(F); let s = 0; for (let f = 0; f < F; f++) s += v[f] = Math.exp(th[f]);
  for (let f = 0; f < F; f++) v[f] *= F / s; return v;
}
function forward(th: Float64Array, v: Float64Array, seq: ArrayLike<number>[], k: Tape): number {
  for (let j = 0; j < HID; j++) k.c[j] = k.h[j] = 0;
  for (let t = 0; t < STEPS; t++) {
    const x0 = t * IN;
    for (let f = 0; f < F; f++) k.x[x0 + f] = seq[t][f] * v[f];
    for (let j = 0; j < HID; j++) k.x[x0 + F + j] = k.h[t * HID + j];
    k.x[x0 + IN - 1] = 1;
    for (let g = 0; g < 4; g++) for (let j = 0; j < HID; j++) {
      const o = F + (g * HID + j) * IN; let z = 0; for (let q = 0; q < IN; q++) z += th[o + q] * k.x[x0 + q];
      if (g < 3) k.gate[(t * 3 + g) * HID + j] = 1 / (1 + Math.exp(-z)); else k.cand[t * HID + j] = Math.tanh(z);
    }
    for (let j = 0; j < HID; j++) {
      const c = k.gate[t * 3 * HID + j] * k.c[t * HID + j] + k.gate[(t * 3 + 1) * HID + j] * k.cand[t * HID + j];
      k.c[(t + 1) * HID + j] = c; k.h[(t + 1) * HID + j] = k.gate[(t * 3 + 2) * HID + j] * Math.tanh(c);
    }
  }
  let s = 0; for (let j = 0; j < HID; j++) s += th[P - HID + j] * k.h[STEPS * HID + j];
  return s;
}
/** Adds d(score)/d(theta) * ds to grad. */
function backward(th: Float64Array, v: Float64Array, seq: ArrayLike<number>[], k: Tape, ds: number, grad: Float64Array, dv: Float64Array) {
  const dh = new Float64Array(HID), dc = new Float64Array(HID), dz = new Float64Array(4 * HID);
  for (let j = 0; j < HID; j++) { grad[P - HID + j] += ds * k.h[STEPS * HID + j]; dh[j] = ds * th[P - HID + j]; }
  for (let t = STEPS - 1; t >= 0; t--) {
    const x0 = t * IN;
    for (let j = 0; j < HID; j++) {
      const fg = k.gate[t * 3 * HID + j], ig = k.gate[(t * 3 + 1) * HID + j], og = k.gate[(t * 3 + 2) * HID + j], a = k.cand[t * HID + j], c = k.c[(t + 1) * HID + j], th_c = Math.tanh(c);
      const dC = dc[j] + dh[j] * og * (1 - th_c * th_c);
      dz[j] = dC * k.c[t * HID + j] * fg * (1 - fg); dz[HID + j] = dC * a * ig * (1 - ig); dz[2 * HID + j] = dh[j] * th_c * og * (1 - og); dz[3 * HID + j] = dC * ig * (1 - a * a);
      dc[j] = dC * fg;
    }
    dh.fill(0);
    for (let u = 0; u < 4 * HID; u++) {
      const o = F + u * IN, d = dz[u]; if (d === 0) continue;
      for (let q = 0; q < IN; q++) grad[o + q] += d * k.x[x0 + q];
      for (let f = 0; f < F; f++) dv[f] += d * th[o + f] * seq[t][f];
      for (let j = 0; j < HID; j++) dh[j] += d * th[o + F + j];
    }
  }
}

export interface NetBatch { seq: ArrayLike<number>[][]; ret: number[] }   // one per date: a sequence and the next return per name
const spare: Tape[] = [];   // kept between epochs: allocating thousands of small arrays costs more than the maths
/** Negative Sharpe ratio of the softmax portfolio after costs, with its gradient when asked for. */
export function sharpeLoss(th: Float64Array, days: NetBatch[], cost: number, grad?: Float64Array): number {
  const D = days.length, v = selection(th), one = spare[0] ?? (spare[0] = tape());
  let used = 1; const tapes = grad ? days.map((d) => d.seq.map(() => { const k = used++; return spare[k] ?? (spare[k] = tape()); })) : null;
  const W = days.map((d, i) => { const s = d.seq.map((q, a) => forward(th, v, q, tapes ? tapes[i][a] : one)), top = Math.max(...s), e = s.map((x) => Math.exp(x - top)), z = sum(e); return e.map((x) => x / z); });
  const R = days.map((d, i) => { let r = 0; for (let a = 0; a < d.ret.length; a++) r += W[i][a] * d.ret[a] - (i ? cost * Math.abs(W[i][a] - W[i - 1][a]) : 0); return r; });
  const mu = mean(R), sd = Math.max(sdev(R), 1e-6);
  if (grad && tapes) {
    const dR = R.map((r) => -1 / (D * sd) + (mu * (r - mu)) / (D * sd ** 3)), dv = new Float64Array(F);
    days.forEach((d, i) => {
      const g = d.ret.map((r, a) => dR[i] * r - (i ? dR[i] * cost * Math.sign(W[i][a] - W[i - 1][a]) : 0) + (i + 1 < D ? dR[i + 1] * cost * Math.sign(W[i + 1][a] - W[i][a]) : 0));
      let avg = 0; for (let a = 0; a < g.length; a++) avg += W[i][a] * g[a];
      for (let a = 0; a < g.length; a++) backward(th, v, d.seq[a], tapes[i][a], W[i][a] * (g[a] - avg), grad, dv);
    });
    let dot = 0; for (let f = 0; f < F; f++) dot += dv[f] * v[f];
    for (let f = 0; f < F; f++) grad[f] += v[f] * dv[f] - (v[f] * dot) / F;
  }
  return -mu / sd;
}
export function initNet(seed: number): Float64Array {
  const r = seededRandom(seed), th = new Float64Array(P);
  for (let i = F; i < P; i++) th[i] = (r() - 0.5) * 0.5;
  for (let j = 0; j < HID; j++) th[F + j * IN + IN - 1] = 1;   // start by remembering
  return th;
}
/** Adam on the training days; the parameters that did best on the later validation days are kept. */
export function fitNet(train: NetBatch[], val: NetBatch[], seed: number, epochs = 24, cost = 0.001): Float64Array {
  const th = initNet(seed), m = new Float64Array(P), s = new Float64Array(P); let best = Float64Array.from(th), low = sharpeLoss(th, val, cost), stale = 0;
  for (let e = 1; e <= epochs; e++) {
    const g = new Float64Array(P); sharpeLoss(th, train, cost, g);
    let norm = 0; for (let i = 0; i < P; i++) { g[i] += 1e-3 * th[i]; norm += g[i] ** 2; } const clip = Math.min(1, 1 / Math.sqrt(norm));
    for (let i = 0; i < P; i++) { const x = g[i] * clip; m[i] = 0.9 * m[i] + 0.1 * x; s[i] = 0.99 * s[i] + 0.01 * x * x; th[i] -= (0.03 * (m[i] / (1 - 0.9 ** e))) / (Math.sqrt(s[i] / (1 - 0.99 ** e)) + 1e-8); }
    const l = sharpeLoss(th, val, cost);
    if (l < low - 1e-4) { low = l; best = Float64Array.from(th); stale = 0; } else if (++stale >= 8) break;
  }
  return best;
}
const sequences = (X: Map<number, Float64Array[]>, t: number, names: number) => Array.from({ length: names }, (_, a) => Array.from({ length: STEPS }, (_, k) => X.get(t - (STEPS - 1 - k) * STRIDE)![a]));

export function netScores(target: Window, idx: number[], p: { key?: string; seeds?: number }, from: Lesson = { w: target, idx }): number[] {
  const w = from.w, T = w.prices.length - 1, a = anchorRow(w.dates, T, 6), names = sample(w, from.idx, 120);
  const nets = learned(w, `net|${p.key}|${w.dates?.[a] ?? a}`, names, a, () => {
    const rows = range(ML_FEATURE_LOOKBACK, a - HORIZON, 5), first = ML_FEATURE_LOOKBACK + (STEPS - 1) * STRIDE;
    if (names.length < 4 || rows.length < 45) return null;
    const X = rankFeatures(w.prices, rows, names), use = Math.min(30, names.length);
    const days = rows.filter((t) => t - (STEPS - 1) * STRIDE >= rows[0] && t >= first - 5).map((t) => ({ t, b: { seq: sequences(X, t, use), ret: names.slice(0, use).map((i) => w.prices[t + HORIZON][i] / w.prices[t][i] - 1) } }));
    if (days.length < 24) return null;
    const val = days.slice(-Math.round(days.length * 0.25)), train = days.filter((d) => d.t + HORIZON <= val[0].t);   // no outcome is shared
    if (train.length < 12) return null;
    return Array.from({ length: p.seeds ?? 3 }, (_, k) => fitNet(train.map((d) => d.b), val.map((d) => d.b), hash(`${p.key}${k}`)));
  });
  if (!nets) return idx.map(() => 0);
  const X = rankFeatures(target.prices, Array.from({ length: STEPS + 2 }, (_, k) => T - k * STRIDE), idx), k = tape();
  const each = nets.flatMap((th) => { const v = selection(th); return LATELY.map((d) => sequences(X, T - d, idx.length).map((q) => forward(th, v, q, k))); });
  return idx.map((_, i) => mean(each.map((s) => s[i])));   // averaged over seeds, because one network alone is mostly luck, and over the last month
}

// ---------- adaptive choice of model and training window ----------
/** Which of two models did better lately. The length of "lately" balances noise against stale evidence. */
export function adaptiveGap(diff: number[]): { gap: number; window: number } {
  const V = diff.length, tail = (n: number) => diff.slice(V - n), avg: number[] = [], err: number[] = [];
  for (let n = 1; n <= V; n++) { const x = tail(n); avg[n] = mean(x); err[n] = n < 3 ? Infinity : (1.5 * sdev(x)) / Math.sqrt(n); }
  let best = { score: Infinity, n: V };
  for (let n = 3; n <= V; n++) {
    let drift = 0; for (let k = 3; k < n; k++) drift = Math.max(drift, Math.abs(avg[n] - avg[k]) - err[n] - err[k]);
    if (drift + err[n] < best.score) best = { score: drift + err[n], n };
  }
  return { gap: avg[best.n], window: best.n };
}
/** Knock-out rounds against a random opponent until one model is left. `loss[c][d]`: loss of candidate c on validation date d. */
export function tournament(loss: number[][], rnd: () => number): number {
  let left = loss.map((_, i) => i);
  while (left.length > 1) {
    const pivot = left[Math.floor(rnd() * left.length)];
    const beat = left.filter((c) => c !== pivot && adaptiveGap(loss[c].map((l, d) => l - loss[pivot][d])).gap < 0);
    if (!beat.length) return pivot;
    left = beat;
  }
  return left[0];
}
const ranks = (v: ArrayLike<number>) => { const o = Array.from(v, (_, i) => i).sort((a, b) => v[a] - v[b] || a - b), r = new Array<number>(o.length); o.forEach((i, k) => (r[i] = k)); return r; };
export function rankCorr(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const x = ranks(a), y = ranks(b), mx = mean(x), my = mean(y); let s = 0, p = 0, q = 0; x.forEach((v, i) => { s += (v - mx) * (y[i] - my); p += (v - mx) ** 2; q += (y[i] - my) ** 2; });
  return p > 0 && q > 0 ? s / Math.sqrt(p * q) : 0;
}
interface Block { t: number; X: Float64Array[]; y: number[]; xx: Float64Array; xy: Float64Array }
function ridge(blocks: Block[], l2: number): Ranker {
  const A = Array.from({ length: F }, () => new Float64Array(F + 1)); let n = 0;
  for (const b of blocks) { n += b.y.length; for (let i = 0; i < F; i++) { for (let j = 0; j < F; j++) A[i][j] += b.xx[i * F + j]; A[i][F] += b.xy[i]; } }
  for (let i = 0; i < F; i++) A[i][i] += l2 * n;
  for (let c = 0; c < F; c++) for (let r = 0; r < F; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let k = c; k <= F; k++) A[r][k] -= f * A[c][k]; }   // positive definite: no pivoting needed
  const beta = A.map((r, i) => r[F] / r[i]);
  return (x) => { let s = 0; for (let f = 0; f < F; f++) s += beta[f] * x[f]; return s; };
}
export function adaptiveScores(target: Window, idx: number[], p: { key?: string }, from: Lesson = { w: target, idx }): { scores: number[]; pick: string | null } {
  const w = from.w, last = w.prices.length - 1, T = anchorRow(w.dates, last, 3), names = sample(w, from.idx, 150);
  const best = learned(w, `adaptive|${p.key}|${w.dates?.[T] ?? T}`, names, T, () => chooseModel(w, names, T, p.key ?? "adaptive"));
  return best ? { scores: steady(target, idx, best.model), pick: best.pick } : { scores: idx.map(() => 0), pick: null };
}
function chooseModel(w: Window, names: number[], T: number, key: string): { model: Ranker; pick: string } | null {
  const rows = range(ML_FEATURE_LOOKBACK, T - HORIZON, 10);
  if (names.length < 4 || rows.length < 24) return null;
  const table = rankFeatures(w.prices, rows, names);
  const blocks = rows.map((t): Block => {
    const X = table.get(t)!, y = zscore(names.map((i) => w.prices[t + HORIZON][i] / w.prices[t][i] - 1)), xx = new Float64Array(F * F), xy = new Float64Array(F);
    X.forEach((x, a) => { for (let i = 0; i < F; i++) { xy[i] += x[i] * y[a]; for (let j = 0; j < F; j++) xx[i * F + j] += x[i] * x[j]; } });
    return { t, X, y, xx, xy };
  });
  const kinds = [["ridge, light", (b: Block[]) => ridge(b, 0.1)], ["ridge, strong", (b: Block[]) => ridge(b, 3)], ["boosted trees", (b: Block[]) => fitRanker(b, { trees: 12, bags: 1, depth: 2, rate: 0.2 }, 7)]] as const;
  const cands = kinds.flatMap(([kind, fit]) => (kind === "boosted trees" ? [126, 9999] : [63, 126, 252, 9999]).map((span) => ({ kind, fit, span })));
  const val = blocks.slice(-10), known = blocks.filter((b) => b.t + HORIZON <= val[0].t);
  const loss = cands.map((c) => { const f = c.fit(known.filter((b) => b.t > val[0].t - HORIZON - c.span)); return val.map((b) => -rankCorr(b.X.map(f), b.y)); });
  const win = cands[tournament(loss, seededRandom(hash(key)))];
  const model = win.fit(blocks.filter((b) => b.t > T - HORIZON - win.span));   // refit on the newest outcomes that are known
  return { model, pick: `${win.kind}, ${win.span > 9000 ? "all" : win.span} days` };
}

// ---------- market regimes: statistical jump model ----------
/** Downside risk and return per unit of it, exponentially weighted: calm rising markets against falling ones. */
export function regimeFeatures(prices: number[]): { X: number[][]; r: number[] } {
  const ewm = (hl: number) => 1 - Math.pow(0.5, 1 / hl), st = [10, 20, 60].map((hl) => ({ k: ewm(hl), m: 0, d: 0 })), X: number[][] = [], r: number[] = [];
  for (let t = 1; t < prices.length; t++) {
    const x = prices[t] / prices[t - 1] - 1; r.push(x);
    for (const s of st) { s.m += s.k * (x - s.m); s.d += s.k * ((x < 0 ? x * x : 0) - s.d); }
    X.push([Math.sqrt(st[0].d), st[1].m / Math.sqrt(st[1].d + 1e-8), st[2].m / Math.sqrt(st[2].d + 1e-8)]);
  }
  return { X, r };
}
export interface JumpModel { mu: number[]; sd: number[]; theta: [number[], number[]]; bull: 0 | 1; penalty: number }
/** Cheapest path through the two states, paying `penalty` for every change. */
export function jumpPath(X: number[][], theta: number[][], penalty: number): { states: Uint8Array; cost: number } {
  const n = X.length, back = new Uint8Array(n * 2), dist = (x: number[], c: number[]) => { let s = 0; for (let f = 0; f < x.length; f++) s += (x[f] - c[f]) ** 2; return s / 2; };
  let v0 = 0, v1 = 0;
  for (let t = 0; t < n; t++) {
    const a = t && v1 + penalty < v0 ? 1 : 0, b = t && v0 + penalty < v1 ? 0 : 1, n0 = (a ? v1 + penalty : v0) + dist(X[t], theta[0]), n1 = (b ? v1 : v0 + penalty) + dist(X[t], theta[1]);
    back[t * 2] = a; back[t * 2 + 1] = b; v0 = n0; v1 = n1;
  }
  const states = new Uint8Array(n); let s = v1 < v0 ? 1 : 0; for (let t = n - 1; t >= 0; t--) { states[t] = s; s = back[t * 2 + s]; }
  return { states, cost: Math.min(v0, v1) };
}
export function fitJump(prices: number[], penalty = 50): JumpModel | null {
  const { X: raw, r } = regimeFeatures(prices); if (raw.length < 250) return null;
  const skip = 60, mu = [0, 1, 2].map((f) => mean(raw.slice(skip).map((x) => x[f]))), sd = [0, 1, 2].map((f) => sdev(raw.slice(skip).map((x) => x[f])) || 1), X = scale(raw.slice(skip), mu, sd), ret = r.slice(skip), rnd = seededRandom(17);
  let best: { cost: number; theta: number[][]; states: Uint8Array } | null = null;
  for (let k = 0; k < 10; k++) {
    let theta = [X[Math.floor(rnd() * X.length)], X[Math.floor(rnd() * X.length)]], prev = Infinity, path = jumpPath(X, theta, penalty);
    for (let it = 0; it < 25 && path.cost < prev - 1e-6; it++) {
      prev = path.cost;
      theta = [0, 1].map((s) => { const rows = X.filter((_, t) => path.states[t] === s); return rows.length ? [0, 1, 2].map((f) => mean(rows.map((x) => x[f]))) : theta[s]; });
      path = jumpPath(X, theta, penalty);
    }
    if (!best || path.cost < best.cost) best = { cost: path.cost, theta, states: path.states };
  }
  const total = [0, 1].map((s) => sum(ret.filter((_, t) => best!.states[t] === s)));
  return { mu, sd, theta: best!.theta as [number[], number[]], bull: total[1] > total[0] ? 1 : 0, penalty };
}
const scale = (X: number[][], mu: number[], sd: number[]) => X.map((x) => x.map((v, f) => Math.max(-3, Math.min(3, (v - mu[f]) / sd[f]))));

/**
 * Good (1) or bad (0) regime for every day of a price series. The states are refitted at the start of each half-year on
 * the 12 years before it, and each day is read with prices up to that day only, so the whole series can be kept.
 */
export function regimeStates(market: { dates: string[]; prices: number[] }, penalty = 50, from = ""): Uint8Array {
  const { dates, prices } = market, out = new Uint8Array(prices.length).fill(1), { X } = regimeFeatures(prices);   // X[i] belongs to day i + 1
  const starts = dates.map((_, i) => i).filter((i) => i >= 500 && (i === 500 || anchorRow(dates, i, 6) === i));
  starts.forEach((a, k) => {
    const end = starts[k + 1] ?? dates.length; if (dates[end - 1] < from) return;
    const first = Math.max(0, a - 3000), model = fitJump(prices.slice(first, a + 1), penalty); if (!model) return;
    const Z = scale(X.slice(first, end - 1), model.mu, model.sd), d = (x: number[], c: number[]) => { let s = 0; for (let f = 0; f < 3; f++) s += (x[f] - c[f]) ** 2; return s / 2; };
    let v0 = 0, v1 = 0;
    Z.forEach((x, j) => { const n0 = Math.min(v0, v1 + penalty) + d(x, model.theta[0]), n1 = Math.min(v1, v0 + penalty) + d(x, model.theta[1]); v0 = n0; v1 = n1; const day = first + j + 1; if (day >= a) out[day] = (v1 < v0 ? 1 : 0) === model.bull ? 1 : 0; });
  });
  return out;
}
const lastUpTo = (dates: string[], d: string) => { let lo = 0, hi = dates.length; while (lo < hi) { const m = (lo + hi) >> 1; if (dates[m] <= d) lo = m + 1; else hi = m; } return lo - 1; };
/** Is the market in its good regime on the window's last day? Without a long market history the answer is yes. */
export function bullMarket(w: Pick<Window, "dates" | "market" | "models">, p: { penalty?: number }): boolean {
  const mk = w.market; if (!mk || !w.dates || mk.prices.length < 700) return true;
  const states = cached(w as Window, `jump|${p.penalty ?? 50}`, () => regimeStates(mk, p.penalty ?? 50, addYears(mk.since ?? "", -1))), i = lastUpTo(mk.dates, w.dates[w.dates.length - 1]);
  return i < 0 || states[i] === 1;
}
const addYears = (d: string, n: number) => (d ? `${Number(d.slice(0, 4)) + n}${d.slice(4)}` : "");
