/**
 * Walk-forward backtest. Weights are decided on a rebalance date using only prices up to
 * and including that date, and start earning from the next session — no lookahead.
 */
import { breathe } from "./courtesy.js";
import { mayPick, type PriceMatrix } from "../data/prices.js";
import type { Asset } from "../data/universe.js";
import { computeMetrics, type Metrics } from "./metrics.js";
import {
  applyRiskOverlay, bondSleeve, computeWeights, refitMonths, requiredHistory, TACTICAL, usesStocks,
  type StrategySpec, type Window,
} from "./strategies.js";
import { anchorRow, bullMarket } from "./learners.js";
import { pricePrint, Recall } from "./recall.js";
import { coreAt } from "./core.js";
import { capStocks, fillRegion, REGIONS, regionOf, type Region, type RegionMix } from "./regions.js";

export interface Rebalance { index: number; date: string; symbols: string[]; assets: Asset[]; base: number[]; sleeve: number[];
  /** With a chosen country split: what the rule would hold inside each region. */
  regional?: Partial<Record<Region, Record<string, number>>>;
  /** For an index core: the extra part as last decided by then. */
  extra?: Rebalance }
export interface Schedule { spec: StrategySpec; rebalances: Rebalance[]; tactical: boolean; mix?: RegionMix | null; maxStock?: number; assets?: Record<string, Asset>; hasPrice?: (s: string, t: number) => boolean;
  /** The index funds this starts from, and the strategy that adds to them. */
  core?: { nasdaq: number; share: number; extra: Schedule | null } }
export interface Curve { dates: string[]; equity: number[]; turnover: number; avgStock: number; avgRisky: number; lastWeights: Record<string, number>; taxPaid?: number; deferredTax?: number }
export interface Segment { name: string; start: string; end: string }

/** First session of each calendar month (or quarter) at or after `fromIndex`. */
export function rebalanceIndices(dates: string[], fromIndex: number, freq: "monthly" | "quarterly" = "monthly"): number[] {
  const key = (i: number) => {
    const month = Number(dates[i].slice(5, 7));
    return freq === "monthly" ? dates[i].slice(0, 7) : `${dates[i].slice(0, 4)}-Q${Math.floor((month - 1) / 3)}`;
  };
  const out: number[] = [];
  for (let i = fromIndex; i < dates.length; i++) if (i === fromIndex || key(i) !== key(i - 1)) out.push(i);
  return out;
}

function windowAt(m: PriceMatrix, t: number, lookback: number, stocks: boolean, region?: Region): Window | null {
  const from = t - lookback;
  if (from < 0) return null;
  const symbols: string[] = [];
  for (const s of Object.keys(m.prices)) {
    if (!stocks && m.assets[s].kind === "stock") continue;
    if (region && regionOf(m.assets[s]) !== region) continue;
    const col = m.prices[s];
    if (col[from] != null && col[t] != null && mayPick(m, s, m.dates[t])) symbols.push(s);   // listed for the whole lookback, and in an index that day
  }
  if (symbols.length < 2) return null;
  const prices: number[][] = [];
  for (let i = from; i <= t; i++) prices.push(symbols.map((s) => m.prices[s][i] as number));
  return { symbols, assets: symbols.map((s) => m.assets[s]), prices, dates: m.dates.slice(from, t + 1), models: modelsOf(m), market: marketOf(m), lesson: (months) => lessonAt(m, anchorRow(m.dates, t, months), lookback, stocks) };
}
/** A schedule moves forward in time, so only the newest few are worth their memory. */
const lessons = new WeakMap<PriceMatrix, Map<string, Window | null>>(), prints = new WeakMap<Window, number[]>();
function lessonAt(m: PriceMatrix, t: number, lookback: number, stocks: boolean): Window | null {
  let kept = lessons.get(m); if (!kept) lessons.set(m, (kept = new Map()));
  const id = `${t}|${lookback}|${stocks}`;
  if (!kept.has(id)) { if (kept.size >= 3) kept.delete(kept.keys().next().value!); kept.set(id, windowAt(m, t, lookback, stocks)); }
  return kept.get(id)!;
}
const printOf = (w: Window) => { let p = prints.get(w); if (!p) prints.set(w, (p = pricePrint(w.symbols, w.prices))); return p; };
const modelMemo = new WeakMap<PriceMatrix, Map<string, unknown>>(), marketMemo = new WeakMap<PriceMatrix, NonNullable<Window["market"]>>();
const modelsOf = (m: PriceMatrix) => { let x = modelMemo.get(m); if (!x) modelMemo.set(m, (x = new Map())); return x; };
/** The long index series when it is stored, otherwise SPY as far as the matrix goes. */
function marketOf(m: PriceMatrix) {
  let x = marketMemo.get(m);
  if (!x) {
    const days = (m.prices.SPY ?? []).map((p, i) => [m.dates[i], p] as const).filter((d): d is readonly [string, number] => d[1] != null);
    x = { ...(m.market && m.market.prices.length > days.length ? m.market : { dates: days.map((d) => d[0]), prices: days.map((d) => d[1]) }), since: m.dates[0] };
    marketMemo.set(m, x);
  }
  return x;
}
/** Days on which the market regime turned, for rules that act on it at once instead of waiting for the month to end. */
function regimeTurns(m: PriceMatrix, from: number, penalty: number): number[] {
  const at = (t: number) => bullMarket({ dates: [m.dates[t]], market: marketOf(m), models: modelsOf(m) }, { penalty }), out: number[] = [];
  for (let t = from + 1, last = at(from); t < m.dates.length; t++) { const now = at(t); if (now !== last) out.push(t); last = now; }
  return out;
}

/** Weights of the slow rules, kept per price matrix: ensembles at ten risk levels reuse the same parts on the same windows. */
interface Memo { window: string; store: Map<string, number[]>; print?: number[] }
const slowWeights = new Recall<Float64Array>(20_000);
const SLOW = new Set<string>(["pso", "cem", "schur_hrp", "ml_ensemble", "ml_ridge", "min_variance", "max_utility", "rank_boost", "sharpe_net", "ml_adaptive"]);
const LEARNS = new Set<string>(["rank_boost", "sharpe_net", "ml_adaptive"]);
const weightMemo = new WeakMap<PriceMatrix, Map<string, number[]>>();

/** Resolve a spec (including blends of other specs) to raw weights on one window. */
function weightsFor(spec: StrategySpec, w: Window, bySpecKey: Map<string, StrategySpec>, memo: Memo, depth = 0): number[] {
  if (spec.family !== "blend") {
    if (!SLOW.has(spec.family)) return computeWeights(spec, w);
    const id = `${spec.key}|${memo.window}`, known = memo.store.get(id);
    if (known) return known.slice();
    // most rebalances lie in the past and come out the same every night
    const print = (memo.print ??= pricePrint(w.symbols, w.prices)), market = LEARNS.has(spec.family) ? w.lesson?.(refitMonths(spec.family)) : null;
    const kept = slowWeights.get(`${id}|${w.dates?.[w.dates.length - 1]}`, market ? [...print, ...printOf(market)] : print, () => { const x = computeWeights(spec, w), at: number[] = []; x.forEach((v, i) => { if (v !== 0) at.push(i, v); }); return Float64Array.from(at); });
    const fresh = new Array<number>(w.symbols.length).fill(0); for (let k = 0; k < kept.length; k += 2) fresh[kept[k]] = kept[k + 1];
    memo.store.set(id, fresh);
    return fresh.slice();
  }
  const out = new Array<number>(w.symbols.length).fill(0);
  if (depth > 1) return out;
  for (const c of spec.params.components ?? []) {
    const child = bySpecKey.get(c.key);
    if (!child) continue;
    weightsFor(child, w, bySpecKey, memo, depth + 1).forEach((x, i) => (out[i] += x * c.weight));
  }
  return out;
}

export function historyNeeded(spec: StrategySpec, bySpecKey: Map<string, StrategySpec>): number {
  if (spec.family === "core") { const extra = spec.params.extra ? bySpecKey.get(spec.params.extra) : null; return extra ? historyNeeded(extra, bySpecKey) : 1; }
  if (spec.family !== "blend") return requiredHistory(spec);
  return Math.max(60, ...(spec.params.components ?? []).map((c: any) => { const s = bySpecKey.get(c.key); return s ? requiredHistory(s) : 0; }));
}

/**
 * The rule's own picks inside each region. The US part is read from the rule's normal choice; Israel and
 * the rest of the world are a small extra run on their own securities. An empty answer means "use the fund".
 */
function regionalPicks(m: PriceMatrix, t: number, lookback: number, stocks: boolean, mix: RegionMix, spec: StrategySpec, w: Window, base: number[], byKey: Map<string, StrategySpec>, store: Map<string, number[]>): Partial<Record<Region, Record<string, number>>> {
  const out: Partial<Record<Region, Record<string, number>>> = {};
  for (const r of REGIONS) {
    if (mix[r] <= 0) continue;
    const parts: Record<string, number> = {};
    if (r === "us") w.symbols.forEach((s, i) => { if (base[i] > 1e-9 && regionOf(w.assets[i]) === "us") parts[s] = base[i]; });
    if (!Object.keys(parts).length) {
      const rw = windowAt(m, t, lookback, stocks, r);
      if (rw) try { weightsFor(spec, rw, byKey, { window: `${t}|${lookback}|${stocks}|${r}`, store }).forEach((x, i) => { if (x > 1e-9) parts[rw.symbols[i]] = x; }); } catch { /* too few securities for this rule: the region's fund is used */ }
    }
    out[r] = parts;
  }
  return out;
}

/** The expensive step: run the strategy rule on every rebalance date. Done once per strategy and reused across risk levels. */
function* scheduleSteps(m: PriceMatrix, spec: StrategySpec, startIndex: number, pool: StrategySpec[] = [], freq: "monthly" | "quarterly" = "monthly", mix: RegionMix | null = null): Generator<void, Schedule> {
  const byKey = new Map(pool.map((s) => [s.key, s]));
  if (spec.family === "core") {
    const child = spec.params.extra ? byKey.get(spec.params.extra) : null, extra = child ? yield* scheduleSteps(m, child, startIndex, pool, freq, mix) : null, days = new Set(rebalanceIndices(m.dates, startIndex, freq)), own = extra?.rebalances ?? [];
    for (const r of own) days.add(r.index);
    let k = -1; const rebalances = [...days].sort((a, b) => a - b).map((index): Rebalance => { while (k + 1 < own.length && own[k + 1].index <= index) k++; return { index, date: m.dates[index], symbols: [], assets: [], base: [], sleeve: [], extra: own[k] }; });
    return { spec, rebalances, tactical: false, mix, assets: m.assets, hasPrice: (s, t) => m.prices[s]?.[t] != null, core: { nasdaq: spec.params.nasdaq ?? 0, share: extra ? spec.params.share : 0, extra } };
  }
  const lookback = historyNeeded(spec, byKey);
  const first = Math.max(startIndex, lookback);
  const rebalances: Rebalance[] = [];
  const touchesStocks = (s: StrategySpec, depth = 0): boolean => (s.family === "blend" ? depth < 2 && (s.params.components ?? []).some((c: any) => { const k = byKey.get(c.key); return !!k && touchesStocks(k, depth + 1); }) : usesStocks(s));
  const stocks = touchesStocks(spec);
  let store = weightMemo.get(m);
  if (!store) weightMemo.set(m, (store = new Map()));
  const regimes = (s: StrategySpec, depth = 0): number[] => (s.family === "blend" ? (depth < 2 ? (s.params.components ?? []).flatMap((c: any) => { const k = byKey.get(c.key); return k ? regimes(k, depth + 1) : []; }) : []) : s.family === "jump_regime" ? [s.params.penalty ?? 50] : []);
  const days = new Set(rebalanceIndices(m.dates, first, freq));
  if (first < m.dates.length) for (const pen of new Set(regimes(spec))) for (const t of regimeTurns(m, first, pen)) days.add(t);
  for (const t of [...days].sort((a, b) => a - b)) {
    const w = windowAt(m, t, lookback, stocks);
    if (!w) continue;
    const base = weightsFor(spec, w, byKey, { window: `${t}|${lookback}|${stocks}`, store });
    rebalances.push({ index: t, date: m.dates[t], symbols: w.symbols, assets: w.assets, base, sleeve: bondSleeve(w), regional: mix ? regionalPicks(m, t, lookback, stocks, mix, spec, w, base, byKey, store) : undefined });
    yield;
  }
  const tactical = spec.family === "blend"
    ? (spec.params.components ?? []).every((c: any) => TACTICAL.includes(byKey.get(c.key)?.family as any))
    : TACTICAL.includes(spec.family);
  return { spec, rebalances, tactical, mix, assets: m.assets, hasPrice: (s, t) => m.prices[s]?.[t] != null };
}

export function buildSchedule(...args: Parameters<typeof scheduleSteps>): Schedule {
  const it = scheduleSteps(...args); let r = it.next();
  while (!r.done) r = it.next();
  return r.value;
}
/** Same result, but hands control back between rebalances so the server keeps answering during a long sweep. */
export async function buildScheduleAsync(...args: Parameters<typeof scheduleSteps>): Promise<Schedule> {
  const it = scheduleSteps(...args); let r = it.next(), last = Date.now();
  while (!r.done) { if (Date.now() - last > 40) { await breathe(); last = Date.now(); } r = it.next(); }
  return r.value;
}

/** Final target weights for one rebalance at a given risk level. */
export function targetWeights(r: Rebalance, riskLevel: number, tactical: boolean): Record<string, number> {
  const w = applyRiskOverlay(r.base, r.assets, r.sleeve, riskLevel, tactical);
  const out: Record<string, number> = {};
  w.forEach((x, i) => { if (x > 1e-6) out[r.symbols[i]] = x; });
  return out;
}

/** The same, with the share part re-divided between the US, Israel and the world when a split was chosen. */
export function scheduleWeights(sched: Schedule, r: Rebalance, riskLevel: number): Record<string, number> {
  if (sched.core) {
    const { nasdaq, share, extra } = sched.core, part = extra && r.extra ? share : 0, out: Record<string, number> = {};
    for (const [s, x] of Object.entries(coreAt(riskLevel, sched.mix, nasdaq, (s) => !!sched.hasPrice?.(s, r.index)))) out[s] = x * (1 - part);
    if (part) for (const [s, x] of Object.entries(scheduleWeights({ ...extra!, maxStock: sched.maxStock }, r.extra!, riskLevel))) out[s] = (out[s] ?? 0) + x * part;
    return out;
  }
  const w = targetWeights(r, riskLevel, sched.tactical), assets = sched.assets;
  if (!assets) return w;
  const priced = (s: string) => !!sched.hasPrice?.(s, r.index);
  if (!sched.mix || !r.regional) return capStocks(w, assets, priced, sched.maxStock);
  const out: Record<string, number> = {}; let shares = 0;
  for (const [s, x] of Object.entries(w)) if (regionOf(assets[s])) shares += x; else out[s] = x;
  if (shares <= 1e-9) return w;
  for (const g of REGIONS) if (sched.mix[g] > 0)
    for (const [s, x] of Object.entries(fillRegion(g, r.regional[g] ?? {}, shares * sched.mix[g], assets, priced, sched.maxStock))) if (x > 1e-6) out[s] = (out[s] ?? 0) + x;
  return out;
}

/**
 * The cheap step: turn a weight schedule into a daily equity curve for one risk level.
 *
 * With `taxRate`, capital-gains tax is modelled on realised gains only: each sale realises the
 * gain over the position's average cost, losses offset gains and carry forward, and the year's
 * net gain is taxed at the first rebalance of the following year (and at the end of the curve).
 * Gains still unrealised at the end are reported separately as deferred tax.
 */
export function simulate(m: PriceMatrix, sched: Schedule, riskLevel: number, costBps = 10, opts: { taxRate?: number } = {}): Curve | null {
  const taxRate = opts.taxRate ?? 0;
  const basis: Record<string, number> = {};
  let realized = 0, carry = 0, taxPaid = 0, taxYear = "";
  const settle = () => { const net = realized + carry; realized = 0; if (net > 0) { carry = 0; return net * taxRate; } carry = net; return 0; };
  const rb = sched.rebalances;
  if (!rb.length) return null;
  const dates: string[] = [m.dates[rb[0].index]];
  const equity: number[] = [1];
  let holdings: Record<string, number> = {};   // value per symbol; anything not held is cash
  let cash = 1, nav = 1, turnover = 0, stockSum = 0, riskySum = 0, last: Record<string, number> = {};
  let next = 0;
  for (let t = rb[0].index; t < m.dates.length; t++) {
    if (t > rb[0].index) {
      for (const s of Object.keys(holdings)) {
        const p0 = m.prices[s][t - 1], p1 = m.prices[s][t];
        if (p0 != null && p1 != null && p0 > 0) holdings[s] *= p1 / p0;
      }
      nav = cash + Object.values(holdings).reduce((a, b) => a + b, 0);
      dates.push(m.dates[t]); equity.push(nav);
    }
    if (next < rb.length && rb[next].index === t) {
      if (taxRate > 0) {
        const y = m.dates[t].slice(0, 4);
        if (taxYear && y !== taxYear) {
          const tax = Math.min(settle(), nav);
          if (tax > 0) {   // positions are trimmed pro rata to pay the bill, which itself realises a little gain
            const k = (nav - tax) / nav;
            for (const s of Object.keys(holdings)) { realized += (1 - k) * (holdings[s] - (basis[s] ?? 0)); holdings[s] *= k; if (basis[s]) basis[s] *= k; }
            cash *= k; nav -= tax; taxPaid += tax;
          }
        }
        taxYear = y;
      }
      const target = scheduleWeights(sched, rb[next], riskLevel);
      let traded = 0;
      for (const s of new Set([...Object.keys(holdings), ...Object.keys(target)]))
        traded += Math.abs((target[s] ?? 0) * nav - (holdings[s] ?? 0));
      const cost = traded * (costBps / 10000);
      if (next > 0) turnover += traded / nav / 2;
      nav -= cost;
      equity[equity.length - 1] = nav;
      if (taxRate > 0) {
        realized -= cost;   // trading costs are deductible
        for (const s of new Set([...Object.keys(holdings), ...Object.keys(target)])) {
          const cur = holdings[s] ?? 0, tgt = (target[s] ?? 0) * nav, b = basis[s] ?? 0;
          if (tgt < cur && cur > 1e-12) { realized += (cur - tgt) * (1 - b / cur); basis[s] = b * (tgt / cur); }
          else if (tgt > cur) basis[s] = b + (tgt - cur);
          if (tgt <= 1e-12) delete basis[s];
        }
      }
      holdings = {};
      let invested = 0;
      for (const [s, w] of Object.entries(target)) { holdings[s] = w * nav; invested += w; }
      cash = nav * (1 - invested);
      for (const [s, w] of Object.entries(target)) {
        if (m.assets[s].kind === "stock") stockSum += w;
        if (m.assets[s].asset_class !== "bond") riskySum += w;
      }
      last = target;
      next++;
    }
  }
  const years = Math.max((Date.parse(dates[dates.length - 1]) - Date.parse(dates[0])) / (365.25 * 86400000), 1e-9);
  let deferredTax = 0;
  if (taxRate > 0) {
    const tax = Math.min(settle(), nav);
    if (tax > 0) { nav -= tax; taxPaid += tax; equity[equity.length - 1] = nav; }
    const unrealized = Object.keys(holdings).reduce((a, s) => a + holdings[s] - (basis[s] ?? 0), 0) + carry;
    deferredTax = Math.max(0, unrealized) * taxRate;
  }
  return { dates, equity, turnover: turnover / years, avgStock: stockSum / rb.length, avgRisky: riskySum / rb.length, lastWeights: last, taxPaid, deferredTax };
}

/** Metrics over one date slice of a curve (re-based to 1 at the slice start). */
export function sliceMetrics(c: Curve, start: string, end: string): Metrics | null {
  let i = 0, j = c.dates.length - 1;
  while (i < c.dates.length && c.dates[i] < start) i++;
  while (j >= 0 && c.dates[j] > end) j--;
  if (j - i < 40) return null;
  const d = c.dates.slice(i, j + 1), e = c.equity.slice(i, j + 1).map((x) => x / c.equity[i]);
  return { ...computeMetrics(d, e), turnoverAnnual: c.turnover, avgStockWeight: c.avgStock, avgRiskyWeight: c.avgRisky };
}

/**
 * Split a period chronologically: the past (train) is used to fit, the present (validation)
 * to choose between candidates, and the future (test) is never looked at during selection.
 */
export function splitSegments(dates: string[], train = 0.5, validation = 0.25): Segment[] {
  const n = dates.length;
  const a = Math.floor(n * train), b = Math.floor(n * (train + validation));
  return [
    { name: "train", start: dates[0], end: dates[Math.max(0, a - 1)] },
    { name: "validation", start: dates[a], end: dates[Math.max(a, b - 1)] },
    { name: "test", start: dates[b], end: dates[n - 1] },
  ];
}

/** Same split with a cut-off the investor chose: two thirds and one third of the time up to it for learning, everything after it unseen. */
export function splitAt(dates: string[], cutoff: string): Segment[] {
  let c = -1; for (let i = 0; i < dates.length && dates[i] <= cutoff; i++) c = i;
  const a = Math.floor(((c + 1) * 2) / 3);
  return [
    { name: "train", start: dates[0], end: dates[Math.max(0, a - 1)] },
    { name: "validation", start: dates[Math.max(a, 0)], end: dates[Math.max(c, 0)] },
    { name: "test", start: dates[Math.min(c + 1, dates.length - 1)], end: dates[dates.length - 1] },
  ];
}

export function indexOnOrAfter(dates: string[], date: string): number {
  let lo = 0, hi = dates.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (dates[mid] < date) lo = mid + 1; else hi = mid; }
  return lo;
}

/** Thin an equity curve for charts (keeps first and last points). */
export function downsample(dates: string[], equity: number[], maxPoints = 260): { date: string; value: number }[] {
  const step = Math.max(1, Math.ceil(dates.length / maxPoints));
  const out: { date: string; value: number }[] = [];
  for (let i = 0; i < dates.length; i += step) out.push({ date: dates[i], value: Math.round(equity[i] * 10000) / 10000 });
  const lastDate = dates[dates.length - 1];
  if (out[out.length - 1]?.date !== lastDate) out.push({ date: lastDate, value: Math.round(equity[equity.length - 1] * 10000) / 10000 });
  return out;
}
