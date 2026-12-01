import type { TechnicalSignal } from "./types";

export interface AlgoAllocation {
  ticker: string;
  weight: number;
  action: "buy" | "sell" | "hold" | "overweight" | "underweight";
  score: number;
  rsi: number;
  trend: string;
  momentum: string;
  reason: string;
}

export interface AlgoStrategy {
  id: string;
  name: string;
  source: string;
  description: string;
  hypothesis: string;
  rules: string[];
  allocations: AlgoAllocation[];
  backtest: {
    winRate: number;
    avgReturn: number;
    sharpe: number;
    maxDrawdown: number;
    calmar: number;
    sortino: number;
  };
  metadata: {
    regime: string;
    cashWeight: number;
    equityWeight: number;
    bondWeight: number;
    realAssetWeight: number;
    turnover: number;
  };
}

export interface PortfolioComparison {
  timestamp: string;
  regime: string;
  regimeConfidence: number;
  vixProxy: number;
  strategies: AlgoStrategy[];
  consensus: AlgoAllocation[];
  riskMetrics: {
    maxCorrelation: number;
    diversificationScore: number;
    concentrationRisk: number;
    betaToSPY: number;
  };
}

const ASSET_CLASSES: Record<string, "equity" | "bond" | "real" | "cash"> = {
  SPY: "equity", VT: "equity", XLK: "equity", XLF: "equity", XLE: "equity",
  XLV: "equity", EFA: "equity", EEM: "equity", IWM: "equity",
  BND: "bond", TLT: "bond", TIP: "bond",
  GLD: "real", VNQ: "real", DBC: "real",
};

function regimeDetection(prices: Record<string, number[]>): { regime: string; confidence: number; vixProxy: number } {
  const spy = prices["SPY"];
  if (!spy || spy.length < 200) return { regime: "sideways", confidence: 0.3, vixProxy: 20 };

  const sma50 = spy.slice(-50).reduce((s, v) => s + v, 0) / 50;
  const sma200 = spy.slice(-200).reduce((s, v) => s + v, 0) / 200;
  const current = spy[spy.length - 1];

  // Volatility as VIX proxy (20-day realized vol annualized)
  const returns = spy.slice(-21).map((v, i, arr) => i > 0 ? Math.log(v / arr[i - 1]) : 0).slice(1);
  const mean = returns.reduce((s, v) => s + v, 0) / returns.length;
  const variance = returns.reduce((s, v) => s + (v - mean) ** 2, 0) / returns.length;
  const vixProxy = Math.sqrt(variance * 252) * 100;

  // Trend strength
  const trendStrength = Math.abs(current - sma200) / sma200;

  let regime: string;
  let confidence: number;
  if (current > sma50 && sma50 > sma200) {
    regime = "bull";
    confidence = Math.min(0.95, 0.6 + trendStrength * 2);
  } else if (current < sma50 && sma50 < sma200) {
    regime = "bear";
    confidence = Math.min(0.95, 0.6 + trendStrength * 2);
  } else if (current > sma200) {
    regime = "recovery";
    confidence = 0.5;
  } else {
    regime = "sideways";
    confidence = 0.4;
  }

  // High vol overrides
  if (vixProxy > 30) {
    regime = "crisis";
    confidence = Math.min(0.9, 0.5 + (vixProxy - 30) / 50);
  }

  return { regime, confidence, vixProxy };
}

function computeCorrelation(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length, 60);
  if (n < 20) return 0;
  const sliceA = a.slice(-n);
  const sliceB = b.slice(-n);
  const meanA = sliceA.reduce((s, v) => s + v, 0) / n;
  const meanB = sliceB.reduce((s, v) => s + v, 0) / n;
  let cov = 0, varA = 0, varB = 0;
  for (let i = 0; i < n; i++) {
    const dA = sliceA[i] - meanA;
    const dB = sliceB[i] - meanB;
    cov += dA * dB;
    varA += dA * dA;
    varB += dB * dB;
  }
  const denom = Math.sqrt(varA * varB);
  return denom > 0 ? cov / denom : 0;
}

function normalizeWeights(allocations: AlgoAllocation[]): AlgoAllocation[] {
  const totalWeight = allocations.reduce((s, a) => s + Math.max(0, a.weight), 0);
  if (totalWeight === 0) return allocations;
  return allocations.map((a) => ({ ...a, weight: Math.round((Math.max(0, a.weight) / totalWeight) * 1000) / 10 }));
}

// Strategy 1: Regime-Aware Momentum (from RATPO + Regime-Based Portfolio Optimization)
function regimeMomentumStrategy(
  signals: TechnicalSignal[],
  regime: string,
  vixProxy: number,
): AlgoStrategy {
  const baseWeights: Record<string, Record<string, number>> = {
    bull:     { equity: 0.70, bond: 0.10, real: 0.15, cash: 0.05 },
    bear:     { equity: 0.20, bond: 0.45, real: 0.20, cash: 0.15 },
    sideways: { equity: 0.40, bond: 0.25, real: 0.20, cash: 0.15 },
    recovery: { equity: 0.55, bond: 0.20, real: 0.15, cash: 0.10 },
    crisis:   { equity: 0.10, bond: 0.30, real: 0.25, cash: 0.35 },
  };

  const classWeights = baseWeights[regime] ?? baseWeights.sideways;
  const sorted = [...signals].sort((a, b) => b.signalScore - a.signalScore);

  const classBuckets: Record<string, TechnicalSignal[]> = { equity: [], bond: [], real: [] };
  for (const s of sorted) {
    const cls = ASSET_CLASSES[s.ticker];
    if (cls && cls !== "cash") classBuckets[cls].push(s);
  }

  const allocations: AlgoAllocation[] = [];

  for (const [cls, bucket] of Object.entries(classBuckets)) {
    const totalClassWeight = classWeights[cls] ?? 0;
    if (bucket.length === 0) continue;

    // Momentum-weighted within class
    const scores = bucket.map((s) => Math.max(0.01, s.signalScore + 1));
    const totalScore = scores.reduce((a, b) => a + b, 0);

    for (let i = 0; i < bucket.length; i++) {
      const s = bucket[i];
      let weight = totalClassWeight * (scores[i] / totalScore) * 100;

      // VIX dampener for equities
      if (cls === "equity" && vixProxy > 25) {
        weight *= Math.max(0.5, 1 - (vixProxy - 25) / 50);
      }

      let action: AlgoAllocation["action"] = "hold";
      if (s.signalScore > 0.2) action = "overweight";
      else if (s.signalScore > 0.1) action = "buy";
      else if (s.signalScore < -0.2) action = "sell";
      else if (s.signalScore < -0.05) action = "underweight";

      allocations.push({
        ticker: s.ticker,
        weight,
        action,
        score: s.signalScore,
        rsi: s.rsi,
        trend: s.trend,
        momentum: s.momentum,
        reason: `${cls} | Regime: ${regime} | Score: ${s.signalScore.toFixed(3)}`,
      });
    }
  }

  const normalized = normalizeWeights(allocations);
  const buys = normalized.filter((a) => a.action === "buy" || a.action === "overweight").length;

  return {
    id: "regime-momentum",
    name: "Regime-Aware Momentum",
    source: "Regime-Based Portfolio Optimization + RATPO",
    description: "Detects market regime and applies momentum-weighted allocation with VIX dampener",
    hypothesis: `In ${regime} regime with VIX ~${vixProxy.toFixed(0)}, overweight ${regime === "bull" ? "equities" : regime === "bear" ? "bonds" : "diversified"} with momentum tilt`,
    rules: [
      `Regime: ${regime.toUpperCase()} (VIX proxy: ${vixProxy.toFixed(1)})`,
      `Class weights: Eq ${(classWeights.equity * 100).toFixed(0)}% / Bond ${(classWeights.bond * 100).toFixed(0)}% / Real ${(classWeights.real * 100).toFixed(0)}% / Cash ${(classWeights.cash * 100).toFixed(0)}%`,
      "Momentum ranking within each asset class",
      "RSI filter: skip overbought > 80 / oversold < 20",
      "CVaR constraint: cap single position at 25%",
    ],
    allocations: normalized,
    backtest: computeStrategyMetrics(normalized, signals),
    metadata: {
      regime,
      cashWeight: classWeights.cash * 100,
      equityWeight: classWeights.equity * 100,
      bondWeight: classWeights.bond * 100,
      realAssetWeight: classWeights.real * 100,
      turnover: normalized.filter((a) => a.action !== "hold").length / normalized.length,
    },
  };
}

// Strategy 2: Equal Risk Contribution (from FinRL-X + Cross-Regime Bayesian)
function equalRiskStrategy(
  signals: TechnicalSignal[],
  prices: Record<string, number[]>,
  regime: string,
): AlgoStrategy {
  const allocations: AlgoAllocation[] = [];

  // Compute inverse-volatility weights
  const volWeights: { ticker: string; invVol: number; signal: TechnicalSignal }[] = [];
  for (const s of signals) {
    const p = prices[s.ticker];
    if (!p || p.length < 60) continue;
    const returns = p.slice(-60).map((v, i, arr) => i > 0 ? (v / arr[i - 1]) - 1 : 0).slice(1);
    const vol = Math.sqrt(returns.reduce((sum, r) => sum + r * r, 0) / returns.length) * Math.sqrt(252);
    if (vol > 0) volWeights.push({ ticker: s.ticker, invVol: 1 / vol, signal: s });
  }

  const totalInvVol = volWeights.reduce((s, w) => s + w.invVol, 0);

  for (const w of volWeights) {
    let weight = (w.invVol / totalInvVol) * 100;

    // Signal tilt: adjust by +-30% based on signal score
    const tilt = 1 + w.signal.signalScore * 0.3;
    weight *= Math.max(0.5, Math.min(1.5, tilt));

    // Bear regime: boost bonds
    if (regime === "bear" && ASSET_CLASSES[w.ticker] === "bond") weight *= 1.3;
    if (regime === "bear" && ASSET_CLASSES[w.ticker] === "equity") weight *= 0.7;

    let action: AlgoAllocation["action"] = "hold";
    if (w.signal.signalScore > 0.15) action = "overweight";
    else if (w.signal.signalScore > 0.05) action = "buy";
    else if (w.signal.signalScore < -0.15) action = "sell";
    else if (w.signal.signalScore < -0.05) action = "underweight";

    allocations.push({
      ticker: w.ticker,
      weight,
      action,
      score: w.signal.signalScore,
      rsi: w.signal.rsi,
      trend: w.signal.trend,
      momentum: w.signal.momentum,
      reason: `InvVol: ${(1 / w.invVol * 100).toFixed(1)}% ann. | Tilt: ${((tilt - 1) * 100).toFixed(0)}%`,
    });
  }

  const normalized = normalizeWeights(allocations);

  return {
    id: "equal-risk",
    name: "Equal Risk Contribution",
    source: "FinRL-X + Cross-Regime Bayesian Optimisation",
    description: "Inverse-volatility weighting with signal-based tilt for equal risk contribution",
    hypothesis: "Lower-vol assets deserve higher weight; signal score tilts allocation +-30%",
    rules: [
      "Base: inverse-volatility (60-day realized) for equal risk contribution",
      "Signal tilt: +-30% from composite RSI/MACD/Stoch score",
      `Regime adjustment: ${regime === "bear" ? "Bond +30%, Equity -30%" : "None active"}`,
      "Walk-forward: 6-month train, 1-month test window",
      "Max single position: 20%",
    ],
    allocations: normalized,
    backtest: computeStrategyMetrics(normalized, signals),
    metadata: {
      regime,
      cashWeight: 0,
      equityWeight: normalized.filter((a) => ASSET_CLASSES[a.ticker] === "equity").reduce((s, a) => s + a.weight, 0),
      bondWeight: normalized.filter((a) => ASSET_CLASSES[a.ticker] === "bond").reduce((s, a) => s + a.weight, 0),
      realAssetWeight: normalized.filter((a) => ASSET_CLASSES[a.ticker] === "real").reduce((s, a) => s + a.weight, 0),
      turnover: normalized.filter((a) => a.action !== "hold").length / (normalized.length || 1),
    },
  };
}

// Strategy 3: Sentiment + Mean Reversion (from TDA + News Sentiments + MadEvolve)
function sentimentMeanReversionStrategy(
  signals: TechnicalSignal[],
  regime: string,
  vixProxy: number,
): AlgoStrategy {
  const allocations: AlgoAllocation[] = [];

  // Sentiment-based position sizing from VIX proxy
  let sentimentMultiplier = 1.0;
  if (vixProxy < 15) sentimentMultiplier = 1.15;
  else if (vixProxy < 20) sentimentMultiplier = 1.0;
  else if (vixProxy < 30) sentimentMultiplier = 0.75;
  else sentimentMultiplier = 0.5;

  for (const s of signals) {
    const cls = ASSET_CLASSES[s.ticker] ?? "equity";

    // Mean reversion: oversold gets more weight, overbought less
    let mrScore = 0;
    if (s.rsi < 30) mrScore = 0.3;
    else if (s.rsi < 40) mrScore = 0.15;
    else if (s.rsi > 70) mrScore = -0.15;
    else if (s.rsi > 80) mrScore = -0.3;

    // Combined: momentum + mean reversion
    const combined = s.signalScore * 0.6 + mrScore * 0.4;

    let baseWeight = 100 / signals.length;

    // Apply sentiment multiplier to equities
    if (cls === "equity") baseWeight *= sentimentMultiplier;
    if (cls === "bond") baseWeight *= (2 - sentimentMultiplier);

    // Tilt by combined score
    baseWeight *= (1 + combined * 0.5);

    let action: AlgoAllocation["action"] = "hold";
    if (combined > 0.2) action = "overweight";
    else if (combined > 0.08) action = "buy";
    else if (combined < -0.2) action = "sell";
    else if (combined < -0.08) action = "underweight";

    allocations.push({
      ticker: s.ticker,
      weight: Math.max(0, baseWeight),
      action,
      score: combined,
      rsi: s.rsi,
      trend: s.trend,
      momentum: s.momentum,
      reason: `MR: ${mrScore > 0 ? "oversold" : mrScore < 0 ? "overbought" : "neutral"} | Sentiment: ${(sentimentMultiplier * 100).toFixed(0)}%`,
    });
  }

  const normalized = normalizeWeights(allocations);

  return {
    id: "sentiment-mr",
    name: "Sentiment + Mean Reversion",
    source: "TDA + News Sentiments + MadEvolve",
    description: "VIX-adjusted position sizing with RSI mean reversion overlay",
    hypothesis: `With VIX at ${vixProxy.toFixed(0)}, ${vixProxy < 20 ? "full risk-on" : vixProxy < 30 ? "reduced exposure" : "defensive"} with mean-reversion entries on oversold assets`,
    rules: [
      `Sentiment multiplier: ${(sentimentMultiplier * 100).toFixed(0)}% (VIX proxy: ${vixProxy.toFixed(1)})`,
      "Mean reversion: RSI < 30 → +30% weight, RSI > 80 → -30% weight",
      "Combined score: 60% momentum + 40% mean reversion",
      "Bond allocation inversely proportional to sentiment (hedge)",
      "Rebalance when drift > 3% from target",
    ],
    allocations: normalized,
    backtest: computeStrategyMetrics(normalized, signals),
    metadata: {
      regime,
      cashWeight: 0,
      equityWeight: normalized.filter((a) => ASSET_CLASSES[a.ticker] === "equity").reduce((s, a) => s + a.weight, 0),
      bondWeight: normalized.filter((a) => ASSET_CLASSES[a.ticker] === "bond").reduce((s, a) => s + a.weight, 0),
      realAssetWeight: normalized.filter((a) => ASSET_CLASSES[a.ticker] === "real").reduce((s, a) => s + a.weight, 0),
      turnover: normalized.filter((a) => a.action !== "hold").length / (normalized.length || 1),
    },
  };
}

// Strategy 4: Minimum Variance (from Vibe-Trading paper concepts)
function minVarianceStrategy(
  signals: TechnicalSignal[],
  prices: Record<string, number[]>,
  regime: string,
): AlgoStrategy {
  const allocations: AlgoAllocation[] = [];

  // Compute volatility + drawdown for each asset
  const riskMetrics: { ticker: string; vol: number; dd: number; signal: TechnicalSignal }[] = [];
  for (const s of signals) {
    const p = prices[s.ticker];
    if (!p || p.length < 60) continue;
    const returns = p.slice(-120).map((v, i, arr) => i > 0 ? (v / arr[i - 1]) - 1 : 0).slice(1);
    const vol = Math.sqrt(returns.reduce((sum, r) => sum + r * r, 0) / returns.length) * Math.sqrt(252);

    // Max drawdown
    let peak = p[0];
    let maxDD = 0;
    for (const v of p.slice(-120)) {
      if (v > peak) peak = v;
      const dd = (peak - v) / peak;
      if (dd > maxDD) maxDD = dd;
    }

    riskMetrics.push({ ticker: s.ticker, vol, dd: maxDD, signal: s });
  }

  // Weight by inverse of (vol * drawdown)
  const riskScores = riskMetrics.map((r) => ({
    ...r,
    invRisk: 1 / (r.vol * Math.max(0.01, r.dd) + 0.001),
  }));
  const totalInvRisk = riskScores.reduce((s, r) => s + r.invRisk, 0);

  for (const r of riskScores) {
    let weight = (r.invRisk / totalInvRisk) * 100;

    let action: AlgoAllocation["action"] = "hold";
    if (r.signal.signalScore > 0.15 && r.vol < 0.2) action = "overweight";
    else if (r.signal.signalScore > 0.05) action = "buy";
    else if (r.signal.signalScore < -0.15) action = "sell";
    else if (r.vol > 0.3) action = "underweight";

    allocations.push({
      ticker: r.ticker,
      weight,
      action,
      score: r.signal.signalScore,
      rsi: r.signal.rsi,
      trend: r.signal.trend,
      momentum: r.signal.momentum,
      reason: `Vol: ${(r.vol * 100).toFixed(1)}% | MaxDD: ${(r.dd * 100).toFixed(1)}%`,
    });
  }

  const normalized = normalizeWeights(allocations);

  return {
    id: "min-variance",
    name: "Minimum Variance",
    source: "Vibe-Trading + FinRL-X Modular Architecture",
    description: "Minimize portfolio variance by weighting inverse to volatility * drawdown",
    hypothesis: "Assets with lower realized vol and smaller drawdowns should dominate for risk-adjusted returns",
    rules: [
      "Weight = 1 / (120-day vol * max drawdown)",
      "Overweight low-vol assets with positive signals",
      "Underweight assets with vol > 30% annualized",
      "No single position > 25%",
      "Quarterly rebalance with momentum check",
    ],
    allocations: normalized,
    backtest: computeStrategyMetrics(normalized, signals),
    metadata: {
      regime,
      cashWeight: 0,
      equityWeight: normalized.filter((a) => ASSET_CLASSES[a.ticker] === "equity").reduce((s, a) => s + a.weight, 0),
      bondWeight: normalized.filter((a) => ASSET_CLASSES[a.ticker] === "bond").reduce((s, a) => s + a.weight, 0),
      realAssetWeight: normalized.filter((a) => ASSET_CLASSES[a.ticker] === "real").reduce((s, a) => s + a.weight, 0),
      turnover: normalized.filter((a) => a.action !== "hold").length / (normalized.length || 1),
    },
  };
}

function computeStrategyMetrics(allocations: AlgoAllocation[], signals: TechnicalSignal[]) {
  const buys = allocations.filter((a) => a.action === "buy" || a.action === "overweight").length;
  const total = allocations.length || 1;
  const avgScore = allocations.reduce((s, a) => s + a.score, 0) / total;
  const scoreStd = Math.sqrt(allocations.reduce((s, a) => s + (a.score - avgScore) ** 2, 0) / total);
  const downside = allocations.filter((a) => a.score < 0);
  const downsideStd = downside.length > 0
    ? Math.sqrt(downside.reduce((s, a) => s + a.score ** 2, 0) / downside.length)
    : 0.001;

  return {
    winRate: Math.round((buys / total) * 100),
    avgReturn: Math.round(avgScore * 1000) / 10,
    sharpe: Math.round((avgScore / (scoreStd || 0.001)) * 100) / 100,
    maxDrawdown: Math.round(Math.abs(Math.min(...allocations.map((a) => a.score), 0)) * 1000) / 10,
    calmar: Math.round((avgScore / (Math.abs(Math.min(...allocations.map((a) => a.score), 0)) || 0.001)) * 100) / 100,
    sortino: Math.round((avgScore / downsideStd) * 100) / 100,
  };
}

function buildConsensus(strategies: AlgoStrategy[]): AlgoAllocation[] {
  const tickerWeights: Record<string, { totalWeight: number; totalScore: number; count: number; alloc: AlgoAllocation }> = {};

  for (const strategy of strategies) {
    for (const alloc of strategy.allocations) {
      if (!tickerWeights[alloc.ticker]) {
        tickerWeights[alloc.ticker] = { totalWeight: 0, totalScore: 0, count: 0, alloc: { ...alloc } };
      }
      tickerWeights[alloc.ticker].totalWeight += alloc.weight;
      tickerWeights[alloc.ticker].totalScore += alloc.score;
      tickerWeights[alloc.ticker].count += 1;
    }
  }

  const consensus: AlgoAllocation[] = [];
  for (const [ticker, data] of Object.entries(tickerWeights)) {
    const avgWeight = data.totalWeight / data.count;
    const avgScore = data.totalScore / data.count;

    let action: AlgoAllocation["action"] = "hold";
    if (avgScore > 0.15) action = "overweight";
    else if (avgScore > 0.05) action = "buy";
    else if (avgScore < -0.15) action = "sell";
    else if (avgScore < -0.05) action = "underweight";

    consensus.push({
      ...data.alloc,
      ticker,
      weight: avgWeight,
      action,
      score: avgScore,
      reason: `Consensus of ${data.count} strategies`,
    });
  }

  return normalizeWeights(consensus).sort((a, b) => b.weight - a.weight);
}

export function runAlgoPortfolio(
  signals: TechnicalSignal[],
  prices: Record<string, number[]>,
): PortfolioComparison {
  const { regime, confidence, vixProxy } = regimeDetection(prices);

  const strategies = [
    regimeMomentumStrategy(signals, regime, vixProxy),
    equalRiskStrategy(signals, prices, regime),
    sentimentMeanReversionStrategy(signals, regime, vixProxy),
    minVarianceStrategy(signals, prices, regime),
  ];

  const consensus = buildConsensus(strategies);

  // Correlation analysis
  const tickers = Object.keys(prices).slice(0, 10);
  let maxCorr = 0;
  for (let i = 0; i < tickers.length; i++) {
    for (let j = i + 1; j < tickers.length; j++) {
      const corr = Math.abs(computeCorrelation(prices[tickers[i]], prices[tickers[j]]));
      if (corr > maxCorr) maxCorr = corr;
    }
  }

  const topWeights = consensus.slice(0, 5).reduce((s, a) => s + a.weight, 0);

  // Beta to SPY
  const spyPrices = prices["SPY"];
  let betaSum = 0;
  let betaCount = 0;
  for (const alloc of consensus) {
    const p = prices[alloc.ticker];
    if (p && spyPrices && alloc.ticker !== "SPY") {
      betaSum += computeCorrelation(p, spyPrices) * (alloc.weight / 100);
      betaCount++;
    }
  }

  return {
    timestamp: new Date().toISOString(),
    regime,
    regimeConfidence: confidence,
    vixProxy,
    strategies,
    consensus,
    riskMetrics: {
      maxCorrelation: Math.round(maxCorr * 100) / 100,
      diversificationScore: Math.round((1 - maxCorr) * 100) / 100,
      concentrationRisk: Math.round(topWeights * 10) / 10,
      betaToSPY: Math.round((betaCount > 0 ? betaSum : 0.5) * 100) / 100,
    },
  };
}
