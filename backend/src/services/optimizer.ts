import { fetchHistorical, generateSignals, fetchQuotes, type Quote } from "./market.js";

export interface OptimizationRequest {
  riskLevel: number; // 1-10
  horizon: "1w" | "1m" | "3m" | "6m" | "1y" | "3y" | "5y";
  capitalUS: number;
  capitalIL: number;
  algorithms: string[];
}

export interface AssetAllocation {
  ticker: string;
  name: string;
  market: "US" | "IL";
  weight: number;
  currentPrice: number;
  shares: number;
  dollarAmount: number;
  holdPeriod: string;
  rationale: string;
}

export interface OptimizationResult {
  id: string;
  riskLevel: number;
  horizon: string;
  totalCapital: number;
  allocations: AssetAllocation[];
  algorithms: AlgorithmResult[];
  consensus: AssetAllocation[];
  metrics: PortfolioMetrics;
  ts: number;
}

interface AlgorithmResult {
  id: string;
  name: string;
  weights: Record<string, number>;
  expectedReturn: number;
  expectedVol: number;
  sharpe: number;
}

interface PortfolioMetrics {
  expectedReturn: number;
  expectedVol: number;
  sharpe: number;
  maxDrawdown: number;
  diversificationRatio: number;
}

const US_TICKERS = ["SPY", "VT", "XLK", "XLF", "XLE", "XLV", "EFA", "EEM", "IWM", "BND", "TLT", "TIP", "GLD", "VNQ", "DBC"];
const IL_TICKERS = ["1159250.TA", "5121481.TA", "1159169.TA", "5118435.TA", "5113345.TA", "1115864.TA", "1146547.TA", "1159235.TA", "1159094.TA", "5131529.TA"];

const TICKER_NAMES: Record<string, string> = {
  SPY: "S&P 500", VT: "Total World", XLK: "Tech", XLF: "Financials", XLE: "Energy",
  XLV: "Healthcare", EFA: "Intl Developed", EEM: "Emerging Mkts", IWM: "Small Cap",
  BND: "Total Bond", TLT: "Long Treasury", TIP: "TIPS", GLD: "Gold", VNQ: "Real Estate", DBC: "Commodities",
  "1159250.TA": "TA-35 ETF", "5121481.TA": "Gov Bond 5+", "1159169.TA": "TA-125 ETF",
  "5118435.TA": "Corp Bond IL", "5113345.TA": "TA-SME150", "1115864.TA": "TA Banks",
  "1146547.TA": "TA Real Estate", "1159235.TA": "TA-Tech", "1159094.TA": "TA-Gov Bond",
  "5131529.TA": "Shekel Bond ETF",
};

const BOND_TICKERS = new Set(["BND", "TLT", "TIP", "5121481.TA", "5118435.TA", "1159094.TA", "5131529.TA"]);
const DEFENSIVE_TICKERS = new Set(["GLD", "BND", "TLT", "TIP", "XLV", "5121481.TA", "1159094.TA", "5131529.TA"]);

function horizonToWeeks(h: string): number {
  const map: Record<string, number> = { "1w": 1, "1m": 4, "3m": 13, "6m": 26, "1y": 52, "3y": 156, "5y": 260 };
  return map[h] ?? 52;
}

function holdPeriodForAsset(ticker: string, horizon: string, riskLevel: number): string {
  const weeks = horizonToWeeks(horizon);
  if (BOND_TICKERS.has(ticker)) return weeks > 52 ? "Hold to maturity or horizon" : `${Math.min(weeks, 52)} weeks`;
  if (riskLevel <= 3) return `${Math.max(4, Math.round(weeks * 0.8))} weeks (conservative)`;
  if (riskLevel >= 8) return `${Math.max(1, Math.round(weeks * 0.3))} weeks (active rebalance)`;
  return `${Math.round(weeks * 0.5)} weeks`;
}

function computeReturns(prices: number[]): number[] {
  const r: number[] = [];
  for (let i = 1; i < prices.length; i++) r.push((prices[i] - prices[i - 1]) / prices[i - 1]);
  return r;
}

function mean(arr: number[]): number { return arr.length === 0 ? 0 : arr.reduce((a, b) => a + b, 0) / arr.length; }
function stddev(arr: number[]): number {
  const m = mean(arr);
  return Math.sqrt(arr.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, arr.length - 1));
}

function covariance(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  const ma = mean(a.slice(0, len)), mb = mean(b.slice(0, len));
  let sum = 0;
  for (let i = 0; i < len; i++) sum += (a[i] - ma) * (b[i] - mb);
  return sum / Math.max(1, len - 1);
}

function meanVariance(returns: Record<string, number[]>, riskLevel: number): Record<string, number> {
  const tickers = Object.keys(returns);
  const n = tickers.length;
  if (n === 0) return {};
  const riskAversion = 11 - riskLevel;
  const mu = tickers.map(t => mean(returns[t]) * 52);
  const weights: Record<string, number> = {};
  let total = 0;
  for (let i = 0; i < n; i++) {
    const vol = stddev(returns[tickers[i]]) * Math.sqrt(52);
    const w = Math.max(0.01, mu[i] / (riskAversion * Math.max(vol * vol, 0.001)));
    weights[tickers[i]] = w;
    total += w;
  }
  for (const t of tickers) weights[t] /= total;
  return weights;
}

function riskParity(returns: Record<string, number[]>): Record<string, number> {
  const tickers = Object.keys(returns);
  if (tickers.length === 0) return {};
  const vols = tickers.map(t => stddev(returns[t]) * Math.sqrt(52));
  const invVols = vols.map(v => 1 / Math.max(v, 0.01));
  const total = invVols.reduce((a, b) => a + b, 0);
  const weights: Record<string, number> = {};
  for (let i = 0; i < tickers.length; i++) weights[tickers[i]] = invVols[i] / total;
  return weights;
}

function blackLitterman(returns: Record<string, number[]>, riskLevel: number): Record<string, number> {
  const tickers = Object.keys(returns);
  if (tickers.length === 0) return {};
  const n = tickers.length;
  const marketWeights = tickers.map(() => 1 / n);
  const delta = 2.5;
  const tau = 0.05;
  const riskMod = riskLevel / 5;

  const sigma: number[][] = [];
  for (let i = 0; i < n; i++) {
    sigma[i] = [];
    for (let j = 0; j < n; j++) {
      sigma[i][j] = covariance(returns[tickers[i]], returns[tickers[j]]);
    }
  }

  const pi = marketWeights.map((_, i) => {
    let sum = 0;
    for (let j = 0; j < n; j++) sum += sigma[i][j] * marketWeights[j];
    return delta * sum * 52;
  });

  const adjusted = pi.map(p => p * riskMod);
  let total = 0;
  const weights: Record<string, number> = {};
  for (let i = 0; i < n; i++) {
    const w = Math.max(0.01, marketWeights[i] + tau * adjusted[i]);
    weights[tickers[i]] = w;
    total += w;
  }
  for (const t of tickers) weights[t] /= total;
  return weights;
}

function momentumMeanReversion(returns: Record<string, number[]>, signals: Record<string, ReturnType<typeof generateSignals>>): Record<string, number> {
  const tickers = Object.keys(returns);
  if (tickers.length === 0) return {};
  const weights: Record<string, number> = {};
  const eq = 1 / tickers.length;
  let total = 0;
  for (const t of tickers) {
    const sig = signals[t];
    if (!sig) { weights[t] = eq; total += eq; continue; }
    let w = eq;
    if (sig.trend === "up" && sig.momentum > 0.02) w *= 1.5;
    else if (sig.trend === "down" && sig.momentum < -0.02) w *= 0.5;
    if (sig.rsi < 30) w *= 1.4;
    else if (sig.rsi > 70) w *= 0.6;
    weights[t] = w;
    total += w;
  }
  for (const t of tickers) weights[t] /= total;
  return weights;
}

function blendWeights(algos: AlgorithmResult[]): Record<string, number> {
  if (algos.length === 0) return {};
  const allTickers = new Set<string>();
  for (const a of algos) for (const t of Object.keys(a.weights)) allTickers.add(t);
  const blended: Record<string, number> = {};
  let total = 0;
  for (const t of allTickers) {
    let w = 0;
    for (const a of algos) w += (a.weights[t] ?? 0) / algos.length;
    blended[t] = w;
    total += w;
  }
  if (total > 0) for (const t of Object.keys(blended)) blended[t] /= total;
  return blended;
}

function applyRiskConstraints(weights: Record<string, number>, riskLevel: number): Record<string, number> {
  const maxEquity = 0.3 + riskLevel * 0.07;
  const minBond = Math.max(0, 0.4 - riskLevel * 0.04);
  let equitySum = 0, bondSum = 0;
  for (const [t, w] of Object.entries(weights)) {
    if (BOND_TICKERS.has(t)) bondSum += w;
    else equitySum += w;
  }
  if (equitySum > maxEquity && equitySum > 0) {
    const scale = maxEquity / equitySum;
    const bondScale = (1 - maxEquity) / Math.max(bondSum, 0.01);
    for (const t of Object.keys(weights)) {
      weights[t] *= BOND_TICKERS.has(t) ? bondScale : scale;
    }
  }
  return weights;
}

export async function optimizePortfolio(req: OptimizationRequest): Promise<OptimizationResult> {
  const allTickers = [...US_TICKERS, ...IL_TICKERS];
  const historicals = await Promise.all(allTickers.map(t => fetchHistorical(t)));
  const quotes = await fetchQuotes(allTickers);

  const returns: Record<string, number[]> = {};
  const signals: Record<string, ReturnType<typeof generateSignals>> = {};
  for (const h of historicals) {
    returns[h.ticker] = computeReturns(h.prices);
    signals[h.ticker] = generateSignals(h.prices);
  }

  const selectedAlgos = req.algorithms.length > 0 ? req.algorithms : ["mean_variance", "risk_parity", "black_litterman", "momentum_mr"];
  const algoResults: AlgorithmResult[] = [];

  if (selectedAlgos.includes("mean_variance")) {
    const w = applyRiskConstraints(meanVariance(returns, req.riskLevel), req.riskLevel);
    algoResults.push(buildAlgoResult("mean_variance", "Mean-Variance (Markowitz)", w, returns));
  }
  if (selectedAlgos.includes("risk_parity")) {
    const w = applyRiskConstraints(riskParity(returns), req.riskLevel);
    algoResults.push(buildAlgoResult("risk_parity", "Risk Parity", w, returns));
  }
  if (selectedAlgos.includes("black_litterman")) {
    const w = applyRiskConstraints(blackLitterman(returns, req.riskLevel), req.riskLevel);
    algoResults.push(buildAlgoResult("black_litterman", "Black-Litterman", w, returns));
  }
  if (selectedAlgos.includes("momentum_mr")) {
    const w = applyRiskConstraints(momentumMeanReversion(returns, signals), req.riskLevel);
    algoResults.push(buildAlgoResult("momentum_mr", "Momentum + Mean Reversion", w, returns));
  }

  const consensusWeights = blendWeights(algoResults);
  const totalCapital = req.capitalUS + req.capitalIL;
  const consensus = buildAllocations(consensusWeights, quotes, totalCapital, req.horizon, req.riskLevel);

  const portfolioReturns = computePortfolioReturns(consensusWeights, returns);
  const metrics: PortfolioMetrics = {
    expectedReturn: mean(portfolioReturns) * 52,
    expectedVol: stddev(portfolioReturns) * Math.sqrt(52),
    sharpe: 0,
    maxDrawdown: computeMaxDrawdown(portfolioReturns),
    diversificationRatio: Object.keys(consensusWeights).filter(t => consensusWeights[t] > 0.01).length / allTickers.length,
  };
  metrics.sharpe = metrics.expectedVol > 0 ? (metrics.expectedReturn - 0.04) / metrics.expectedVol : 0;

  return {
    id: `opt_${Date.now()}`,
    riskLevel: req.riskLevel,
    horizon: req.horizon,
    totalCapital,
    allocations: consensus,
    algorithms: algoResults,
    consensus,
    metrics,
    ts: Date.now(),
  };
}

function buildAlgoResult(id: string, name: string, weights: Record<string, number>, returns: Record<string, number[]>): AlgorithmResult {
  const portRet = computePortfolioReturns(weights, returns);
  const er = mean(portRet) * 52;
  const vol = stddev(portRet) * Math.sqrt(52);
  return { id, name, weights, expectedReturn: er, expectedVol: vol, sharpe: vol > 0 ? (er - 0.04) / vol : 0 };
}

function buildAllocations(weights: Record<string, number>, quotes: Record<string, Quote>, totalCapital: number, horizon: string, riskLevel: number): AssetAllocation[] {
  return Object.entries(weights)
    .filter(([, w]) => w > 0.005)
    .sort(([, a], [, b]) => b - a)
    .map(([ticker, weight]) => {
      const price = quotes[ticker]?.price ?? 100;
      const dollarAmount = totalCapital * weight;
      const market = ticker.endsWith(".TA") ? "IL" as const : "US" as const;
      return {
        ticker,
        name: TICKER_NAMES[ticker] ?? ticker,
        market,
        weight: Math.round(weight * 10000) / 100,
        currentPrice: price,
        shares: Math.floor(dollarAmount / price),
        dollarAmount: Math.round(dollarAmount * 100) / 100,
        holdPeriod: holdPeriodForAsset(ticker, horizon, riskLevel),
        rationale: generateRationale(ticker, weight, riskLevel),
      };
    });
}

function generateRationale(ticker: string, weight: number, riskLevel: number): string {
  if (BOND_TICKERS.has(ticker)) return riskLevel <= 4 ? "Core fixed income for capital preservation" : "Diversification and income";
  if (DEFENSIVE_TICKERS.has(ticker)) return "Defensive hedge against equity downturns";
  if (weight > 0.1) return "High-conviction position from multiple algorithms";
  return "Consensus allocation for portfolio diversification";
}

function computePortfolioReturns(weights: Record<string, number>, returns: Record<string, number[]>): number[] {
  const tickers = Object.keys(weights);
  const minLen = Math.min(...tickers.map(t => (returns[t]?.length ?? 0)));
  if (minLen <= 0) return [0];
  const result: number[] = [];
  for (let i = 0; i < minLen; i++) {
    let r = 0;
    for (const t of tickers) r += (weights[t] ?? 0) * (returns[t]?.[i] ?? 0);
    result.push(r);
  }
  return result;
}

function computeMaxDrawdown(returns: number[]): number {
  let peak = 1, maxDD = 0, cum = 1;
  for (const r of returns) {
    cum *= (1 + r);
    if (cum > peak) peak = cum;
    const dd = (peak - cum) / peak;
    if (dd > maxDD) maxDD = dd;
  }
  return maxDD;
}

let lastOptimization: OptimizationResult | null = null;
export function getLastOptimization() { return lastOptimization; }
export function setLastOptimization(r: OptimizationResult) { lastOptimization = r; }
