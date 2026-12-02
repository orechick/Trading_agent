import type { TechnicalSignal } from "./types";
import { ALL_TLV_TICKERS, TLV_TICKERS, TASE_SECTORS, getILAssetClass, getTlvTickerInfo } from "./tlv-config";
import type { AlgoAllocation, AlgoStrategy, PortfolioComparison } from "./algo-portfolio";

// Israeli market regime detection based on TA-35 proxy + shekel volatility
function ilRegimeDetection(prices: Record<string, number[]>): {
  regime: string;
  confidence: number;
  volatility: number;
} {
  const ta35 = prices["1159201.TA"] ?? prices["1159209.TA"];
  if (!ta35 || ta35.length < 50) return { regime: "sideways", confidence: 0.3, volatility: 15 };

  const sma20 = ta35.slice(-20).reduce((s, v) => s + v, 0) / 20;
  const sma50 = ta35.slice(-50).reduce((s, v) => s + v, 0) / 50;
  const current = ta35[ta35.length - 1];

  const returns = ta35.slice(-21).map((v, i, arr) => (i > 0 ? Math.log(v / arr[i - 1]) : 0)).slice(1);
  const mean = returns.reduce((s, v) => s + v, 0) / returns.length;
  const variance = returns.reduce((s, v) => s + (v - mean) ** 2, 0) / returns.length;
  const vol = Math.sqrt(variance * 252) * 100;

  const trendStrength = Math.abs(current - sma50) / sma50;
  let regime: string;
  let confidence: number;

  if (current > sma20 && sma20 > sma50 && vol < 20) {
    regime = "bull_low_vol";
    confidence = 0.5 + trendStrength * 2;
  } else if (current > sma50 && vol >= 20) {
    regime = "bull_high_vol";
    confidence = 0.4 + trendStrength;
  } else if (current < sma20 && sma20 < sma50) {
    regime = "bear";
    confidence = 0.5 + trendStrength * 2;
  } else {
    regime = "sideways";
    confidence = 0.3 + trendStrength;
  }

  return { regime, confidence: Math.min(confidence, 0.95), volatility: vol };
}

function normalizeWeights(allocs: AlgoAllocation[], cashWeight: number): AlgoAllocation[] {
  const totalRaw = allocs.reduce((s, a) => s + a.weight, 0);
  if (totalRaw === 0) return allocs;
  const scaleFactor = (1 - cashWeight) / totalRaw;
  return allocs.map((a) => ({ ...a, weight: Math.round(a.weight * scaleFactor * 1000) / 1000 }));
}

function computeBacktest(allocs: AlgoAllocation[], prices: Record<string, number[]>) {
  const tickers = allocs.filter((a) => a.weight > 0).map((a) => a.ticker);
  if (tickers.length === 0 || !prices[tickers[0]] || prices[tickers[0]].length < 20) {
    return { winRate: 0.5, avgReturn: 0, sharpe: 0, maxDrawdown: -15, calmar: 0, sortino: 0 };
  }

  const len = Math.min(...tickers.map((t) => prices[t]?.length ?? 0));
  const portfolioReturns: number[] = [];
  for (let i = 1; i < len; i++) {
    let r = 0;
    for (const a of allocs) {
      const p = prices[a.ticker];
      if (p && p[i] && p[i - 1]) r += a.weight * ((p[i] - p[i - 1]) / p[i - 1]);
    }
    portfolioReturns.push(r);
  }

  const wins = portfolioReturns.filter((r) => r > 0).length;
  const winRate = portfolioReturns.length > 0 ? wins / portfolioReturns.length : 0.5;
  const avgReturn = portfolioReturns.reduce((s, r) => s + r, 0) / (portfolioReturns.length || 1);
  const annReturn = avgReturn * 52;

  const mean = avgReturn;
  const vol = Math.sqrt(portfolioReturns.reduce((s, r) => s + (r - mean) ** 2, 0) / (portfolioReturns.length || 1));
  const annVol = vol * Math.sqrt(52);
  const sharpe = annVol > 0 ? annReturn / annVol : 0;

  const downside = portfolioReturns.filter((r) => r < 0);
  const downVol = downside.length > 0
    ? Math.sqrt(downside.reduce((s, r) => s + r ** 2, 0) / downside.length) * Math.sqrt(52)
    : annVol;
  const sortino = downVol > 0 ? annReturn / downVol : 0;

  let peak = 1;
  let maxDD = 0;
  let cumulative = 1;
  for (const r of portfolioReturns) {
    cumulative *= 1 + r;
    if (cumulative > peak) peak = cumulative;
    const dd = (cumulative - peak) / peak;
    if (dd < maxDD) maxDD = dd;
  }
  const calmar = maxDD !== 0 ? annReturn / Math.abs(maxDD) : 0;

  return {
    winRate: Math.round(winRate * 1000) / 1000,
    avgReturn: Math.round(annReturn * 10000) / 10000,
    sharpe: Math.round(sharpe * 100) / 100,
    maxDrawdown: Math.round(maxDD * 10000) / 10000,
    calmar: Math.round(calmar * 100) / 100,
    sortino: Math.round(sortino * 100) / 100,
  };
}

// Strategy 1: Defensive Income — bonds + dividends, low vol
function defensiveIncomeStrategy(
  signals: TechnicalSignal[],
  prices: Record<string, number[]>,
  regime: string,
): AlgoStrategy {
  const signalMap = new Map(signals.map((s) => [s.ticker, s]));
  const allocs: AlgoAllocation[] = [];

  const bondTickers = Object.keys(TLV_TICKERS.bonds);
  const hedgedTickers = Object.keys(TLV_TICKERS.hedged);
  const dividendStocks = ["LUMI.TA", "POLI.TA", "BEZQ.TA", "HARL.TA", "MGDL.TA"];
  const indexTickers = ["1159201.TA"];

  let bondW = regime === "bear" ? 0.50 : regime === "bull_low_vol" ? 0.30 : 0.40;
  let hedgedW = 0.15;
  let divW = regime === "bear" ? 0.10 : 0.20;
  let indexW = 0.05;
  const cashW = 1 - bondW - hedgedW - divW - indexW;

  for (const t of bondTickers) {
    const sig = signalMap.get(t);
    const w = bondW / bondTickers.length;
    allocs.push({
      ticker: t,
      weight: w,
      action: w > 0.08 ? "overweight" : "buy",
      score: sig?.signalScore ?? 0,
      rsi: sig?.rsi ?? 50,
      trend: sig?.trend ?? "neutral",
      momentum: sig?.momentum ?? "weak",
      reason: "Bond allocation for income and stability",
    });
  }

  for (const t of hedgedTickers) {
    const sig = signalMap.get(t);
    const w = hedgedW / hedgedTickers.length;
    allocs.push({
      ticker: t,
      weight: w,
      action: "buy",
      score: sig?.signalScore ?? 0,
      rsi: sig?.rsi ?? 50,
      trend: sig?.trend ?? "neutral",
      momentum: sig?.momentum ?? "weak",
      reason: "Hedged US exposure for diversification",
    });
  }

  for (const t of dividendStocks) {
    const sig = signalMap.get(t);
    const w = divW / dividendStocks.length;
    const action = sig && sig.signalScore > 0.1 ? "buy" : sig && sig.signalScore < -0.2 ? "underweight" : "hold";
    allocs.push({
      ticker: t,
      weight: w,
      action,
      score: sig?.signalScore ?? 0,
      rsi: sig?.rsi ?? 50,
      trend: sig?.trend ?? "neutral",
      momentum: sig?.momentum ?? "weak",
      reason: "Dividend-yielding stock for income",
    });
  }

  for (const t of indexTickers) {
    const sig = signalMap.get(t);
    allocs.push({
      ticker: t,
      weight: indexW,
      action: "buy",
      score: sig?.signalScore ?? 0,
      rsi: sig?.rsi ?? 50,
      trend: sig?.trend ?? "neutral",
      momentum: sig?.momentum ?? "weak",
      reason: "Core TA-35 index exposure",
    });
  }

  const normalized = normalizeWeights(allocs, cashW);
  const eq = normalized.filter((a) => getILAssetClass(a.ticker) === "equity").reduce((s, a) => s + a.weight, 0);
  const bd = normalized.filter((a) => getILAssetClass(a.ticker) === "bond").reduce((s, a) => s + a.weight, 0);
  const hd = normalized.filter((a) => getILAssetClass(a.ticker) === "hedged").reduce((s, a) => s + a.weight, 0);
  const ix = normalized.filter((a) => getILAssetClass(a.ticker) === "index").reduce((s, a) => s + a.weight, 0);

  return {
    id: "il_defensive_income",
    name: "Defensive Income (IL)",
    source: "Risk-parity + dividend yield optimization",
    description: "Conservative strategy focused on ILS bonds, dividend stocks, and hedged US exposure. Rotates to more bonds in bear regimes.",
    hypothesis: "In the small, concentrated TASE market, defensive positioning with bond-heavy allocation and dividend-yielding financials provides stability with 4-6% annual yield.",
    rules: [
      "40-50% bonds (gov + CPI-linked + corporate)",
      "15% hedged US ETFs for diversification",
      "10-20% dividend stocks (banks, insurance, telecom)",
      "Increase bond allocation in bear regimes",
      "Minimum 10% cash buffer",
    ],
    allocations: normalized,
    backtest: computeBacktest(normalized, prices),
    metadata: {
      regime,
      cashWeight: cashW,
      equityWeight: eq,
      bondWeight: bd,
      realAssetWeight: hd + ix,
      turnover: 0.15,
    },
  };
}

// Strategy 2: Growth Tilt — tech, defense, real estate overweight
function growthTiltStrategy(
  signals: TechnicalSignal[],
  prices: Record<string, number[]>,
  regime: string,
): AlgoStrategy {
  const signalMap = new Map(signals.map((s) => [s.ticker, s]));
  const allocs: AlgoAllocation[] = [];

  const growthStocks = ["CHKP.TA", "NICE.TA", "ESLT.TA", "FORTY.TA", "AZRG.TA", "TEVA.TA", "ICL.TA", "ORA.TA"];
  const indexTickers = ["1159209.TA", "1170561.TA"];
  const hedgedTickers = ["1159235.TA", "1159243.TA"];
  const bondTickers = ["1159276.TA", "1159284.TA"];

  let stockW = regime === "bull_low_vol" ? 0.50 : regime === "bear" ? 0.25 : 0.35;
  let indexW = 0.15;
  let hedgedW = regime === "bear" ? 0.10 : 0.20;
  let bondW = regime === "bear" ? 0.25 : 0.10;
  const cashW = Math.max(0.05, 1 - stockW - indexW - hedgedW - bondW);

  for (const t of growthStocks) {
    const sig = signalMap.get(t);
    const score = sig?.signalScore ?? 0;
    let baseW = stockW / growthStocks.length;
    if (score > 0.2) baseW *= 1.3;
    if (score < -0.2) baseW *= 0.7;
    const action = score > 0.2 ? "overweight" : score < -0.2 ? "underweight" : score > 0 ? "buy" : "hold";
    allocs.push({
      ticker: t,
      weight: baseW,
      action,
      score,
      rsi: sig?.rsi ?? 50,
      trend: sig?.trend ?? "neutral",
      momentum: sig?.momentum ?? "weak",
      reason: `Growth stock — ${getTlvTickerInfo(t).sector}`,
    });
  }

  for (const t of indexTickers) {
    const sig = signalMap.get(t);
    allocs.push({
      ticker: t,
      weight: indexW / indexTickers.length,
      action: "buy",
      score: sig?.signalScore ?? 0,
      rsi: sig?.rsi ?? 50,
      trend: sig?.trend ?? "neutral",
      momentum: sig?.momentum ?? "weak",
      reason: "Broad TASE index for market beta",
    });
  }

  for (const t of hedgedTickers) {
    const sig = signalMap.get(t);
    allocs.push({
      ticker: t,
      weight: hedgedW / hedgedTickers.length,
      action: "buy",
      score: sig?.signalScore ?? 0,
      rsi: sig?.rsi ?? 50,
      trend: sig?.trend ?? "neutral",
      momentum: sig?.momentum ?? "weak",
      reason: "Hedged US growth exposure",
    });
  }

  for (const t of bondTickers) {
    const sig = signalMap.get(t);
    allocs.push({
      ticker: t,
      weight: bondW / bondTickers.length,
      action: regime === "bear" ? "overweight" : "hold",
      score: sig?.signalScore ?? 0,
      rsi: sig?.rsi ?? 50,
      trend: sig?.trend ?? "neutral",
      momentum: sig?.momentum ?? "weak",
      reason: "Bond ballast for drawdown protection",
    });
  }

  const normalized = normalizeWeights(allocs, cashW);
  const eq = normalized.filter((a) => getILAssetClass(a.ticker) === "equity").reduce((s, a) => s + a.weight, 0);
  const bd = normalized.filter((a) => getILAssetClass(a.ticker) === "bond").reduce((s, a) => s + a.weight, 0);
  const hd = normalized.filter((a) => getILAssetClass(a.ticker) === "hedged" || getILAssetClass(a.ticker) === "index").reduce((s, a) => s + a.weight, 0);

  return {
    id: "il_growth_tilt",
    name: "Growth Tilt (IL)",
    source: "Momentum + sector rotation on TASE",
    description: "Overweights tech, defense, and real estate sectors. Signal-adjusted: momentum winners get larger allocation, losers get trimmed.",
    hypothesis: "TASE's tech and defense sectors (CHKP, NICE, ESLT) are globally competitive and outperform during bull regimes. Signal-based tilts capture momentum without chasing.",
    rules: [
      "35-50% growth stocks (tech, defense, materials)",
      "Signal-adjusted: >0.2 score = 30% overweight",
      "15% broad index for TASE beta",
      "15-20% hedged US ETFs",
      "Rotate to bonds in bear regimes",
    ],
    allocations: normalized,
    backtest: computeBacktest(normalized, prices),
    metadata: {
      regime,
      cashWeight: cashW,
      equityWeight: eq,
      bondWeight: bd,
      realAssetWeight: hd,
      turnover: 0.30,
    },
  };
}

// Strategy 3: Balanced TASE — equal risk across sectors + geographies
function balancedTaseStrategy(
  signals: TechnicalSignal[],
  prices: Record<string, number[]>,
  regime: string,
): AlgoStrategy {
  const signalMap = new Map(signals.map((s) => [s.ticker, s]));
  const allocs: AlgoAllocation[] = [];

  const sectorBuckets: Record<string, string[]> = {
    "IL Financials": ["LUMI.TA", "POLI.TA", "MNRT.TA"],
    "IL Tech": ["CHKP.TA", "NICE.TA", "FORTY.TA"],
    "IL Defense & Industry": ["ESLT.TA", "ICL.TA", "ORA.TA"],
    "IL Real Estate": ["AZRG.TA", "ALHE.TA"],
    "IL Healthcare": ["TEVA.TA", "KMDA.TA"],
    "IL Consumer & Telecom": ["BEZQ.TA", "BIMB.TA"],
  };
  const indexTickers = ["1159201.TA", "1159209.TA"];
  const hedgedTickers = ["1159235.TA", "1159243.TA", "1170918.TA"];
  const bondTickers = ["1159276.TA", "1159292.TA", "1159284.TA"];

  const numBuckets = Object.keys(sectorBuckets).length;
  const perSector = 0.08;
  const indexW = 0.10;
  const hedgedW = 0.18;
  let bondW = regime === "bear" ? 0.25 : regime === "bull_low_vol" ? 0.10 : 0.15;
  const sectorTotal = perSector * numBuckets;
  const cashW = Math.max(0.05, 1 - sectorTotal - indexW - hedgedW - bondW);

  for (const [sector, tickers] of Object.entries(sectorBuckets)) {
    for (const t of tickers) {
      const sig = signalMap.get(t);
      const w = perSector / tickers.length;
      const score = sig?.signalScore ?? 0;
      const action = score > 0.15 ? "buy" : score < -0.15 ? "underweight" : "hold";
      allocs.push({
        ticker: t,
        weight: w,
        action,
        score,
        rsi: sig?.rsi ?? 50,
        trend: sig?.trend ?? "neutral",
        momentum: sig?.momentum ?? "weak",
        reason: `Balanced sector: ${sector}`,
      });
    }
  }

  for (const t of indexTickers) {
    const sig = signalMap.get(t);
    allocs.push({
      ticker: t,
      weight: indexW / indexTickers.length,
      action: "buy",
      score: sig?.signalScore ?? 0,
      rsi: sig?.rsi ?? 50,
      trend: sig?.trend ?? "neutral",
      momentum: sig?.momentum ?? "weak",
      reason: "TASE index core",
    });
  }

  for (const t of hedgedTickers) {
    const sig = signalMap.get(t);
    allocs.push({
      ticker: t,
      weight: hedgedW / hedgedTickers.length,
      action: "buy",
      score: sig?.signalScore ?? 0,
      rsi: sig?.rsi ?? 50,
      trend: sig?.trend ?? "neutral",
      momentum: sig?.momentum ?? "weak",
      reason: "Global diversification via hedged ETFs",
    });
  }

  for (const t of bondTickers) {
    const sig = signalMap.get(t);
    allocs.push({
      ticker: t,
      weight: bondW / bondTickers.length,
      action: regime === "bear" ? "overweight" : "hold",
      score: sig?.signalScore ?? 0,
      rsi: sig?.rsi ?? 50,
      trend: sig?.trend ?? "neutral",
      momentum: sig?.momentum ?? "weak",
      reason: "Bond allocation for balance",
    });
  }

  const normalized = normalizeWeights(allocs, cashW);
  const eq = normalized.filter((a) => getILAssetClass(a.ticker) === "equity").reduce((s, a) => s + a.weight, 0);
  const bd = normalized.filter((a) => getILAssetClass(a.ticker) === "bond").reduce((s, a) => s + a.weight, 0);
  const hd = normalized.filter((a) => getILAssetClass(a.ticker) === "hedged" || getILAssetClass(a.ticker) === "index").reduce((s, a) => s + a.weight, 0);

  return {
    id: "il_balanced_tase",
    name: "Balanced TASE (IL)",
    source: "Equal-risk sector allocation with geographic diversification",
    description: "Equal weight per sector bucket, 18% hedged global, regime-adaptive bonds. Avoids TASE concentration in financials.",
    hypothesis: "TASE is dominated by financials (40%+ of TA-125). Equal-sector allocation reduces concentration risk while hedged ETFs provide geographic diversification and ILS/USD balance.",
    rules: [
      "~8% per sector bucket (6 sectors)",
      "18% hedged US/global ETFs",
      "10% TA-35/125 index core",
      "10-25% bonds (regime-dependent)",
      "Rebalance quarterly or on regime change",
    ],
    allocations: normalized,
    backtest: computeBacktest(normalized, prices),
    metadata: {
      regime,
      cashWeight: cashW,
      equityWeight: eq,
      bondWeight: bd,
      realAssetWeight: hd,
      turnover: 0.20,
    },
  };
}

function buildConsensus(strategies: AlgoStrategy[]): AlgoAllocation[] {
  const tickerMap: Record<string, { weights: number[]; scores: number[]; rsis: number[]; trends: string[]; momentums: string[]; reasons: string[] }> = {};

  for (const strat of strategies) {
    for (const a of strat.allocations) {
      if (!tickerMap[a.ticker]) {
        tickerMap[a.ticker] = { weights: [], scores: [], rsis: [], trends: [], momentums: [], reasons: [] };
      }
      tickerMap[a.ticker].weights.push(a.weight);
      tickerMap[a.ticker].scores.push(a.score);
      tickerMap[a.ticker].rsis.push(a.rsi);
      tickerMap[a.ticker].trends.push(a.trend);
      tickerMap[a.ticker].momentums.push(a.momentum);
      tickerMap[a.ticker].reasons.push(a.reason);
    }
  }

  const consensus: AlgoAllocation[] = [];
  for (const [ticker, data] of Object.entries(tickerMap)) {
    const avgWeight = data.weights.reduce((s, w) => s + w, 0) / strategies.length;
    const avgScore = data.scores.reduce((s, v) => s + v, 0) / data.scores.length;
    const avgRsi = data.rsis.reduce((s, v) => s + v, 0) / data.rsis.length;
    const trendMode = data.trends.sort((a, b) => data.trends.filter((t) => t === b).length - data.trends.filter((t) => t === a).length)[0];
    const momMode = data.momentums.sort((a, b) => data.momentums.filter((m) => m === b).length - data.momentums.filter((m) => m === a).length)[0];

    let action: AlgoAllocation["action"] = "hold";
    if (avgScore > 0.15 && avgWeight > 0.04) action = "overweight";
    else if (avgScore > 0.05) action = "buy";
    else if (avgScore < -0.15) action = "underweight";
    else if (avgScore < -0.05) action = "sell";

    consensus.push({
      ticker,
      weight: Math.round(avgWeight * 1000) / 1000,
      action,
      score: Math.round(avgScore * 1000) / 1000,
      rsi: Math.round(avgRsi * 10) / 10,
      trend: trendMode,
      momentum: momMode,
      reason: `Consensus of ${data.weights.length} strategies`,
    });
  }

  return consensus.sort((a, b) => b.weight - a.weight);
}

function computeCorrelation(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len < 10) return 0;
  const aSlice = a.slice(-len);
  const bSlice = b.slice(-len);
  const aMean = aSlice.reduce((s, v) => s + v, 0) / len;
  const bMean = bSlice.reduce((s, v) => s + v, 0) / len;
  let cov = 0, aVar = 0, bVar = 0;
  for (let i = 0; i < len; i++) {
    cov += (aSlice[i] - aMean) * (bSlice[i] - bMean);
    aVar += (aSlice[i] - aMean) ** 2;
    bVar += (bSlice[i] - bMean) ** 2;
  }
  const denom = Math.sqrt(aVar * bVar);
  return denom > 0 ? cov / denom : 0;
}

function computeRiskMetrics(
  consensus: AlgoAllocation[],
  prices: Record<string, number[]>,
): PortfolioComparison["riskMetrics"] {
  const activeTickers = consensus.filter((a) => a.weight > 0.01).map((a) => a.ticker);

  let maxCorr = 0;
  for (let i = 0; i < activeTickers.length; i++) {
    for (let j = i + 1; j < activeTickers.length; j++) {
      const pa = prices[activeTickers[i]];
      const pb = prices[activeTickers[j]];
      if (pa && pb) {
        const corr = Math.abs(computeCorrelation(pa, pb));
        if (corr > maxCorr) maxCorr = corr;
      }
    }
  }

  const weights = consensus.filter((a) => a.weight > 0).map((a) => a.weight);
  const hhi = weights.reduce((s, w) => s + w * w, 0);
  const maxHhi = weights.length > 0 ? 1 / weights.length : 1;
  const concentrationRisk = hhi;
  const diversificationScore = weights.length > 0 ? 1 - (hhi - maxHhi) / (1 - maxHhi) : 0;

  const ta35 = prices["1159201.TA"] ?? prices["1159209.TA"];
  let betaToTA35 = 1;
  if (ta35 && ta35.length > 20) {
    const ta35Returns = ta35.slice(-20).map((v, i, arr) => (i > 0 ? (v - arr[i - 1]) / arr[i - 1] : 0)).slice(1);
    const portfolioReturns: number[] = [];
    for (let i = 0; i < ta35Returns.length; i++) {
      let r = 0;
      for (const a of consensus) {
        const p = prices[a.ticker];
        if (p && p.length > 20) {
          const offset = p.length - 20 + i;
          if (offset > 0 && p[offset] && p[offset - 1]) {
            r += a.weight * ((p[offset] - p[offset - 1]) / p[offset - 1]);
          }
        }
      }
      portfolioReturns.push(r);
    }
    const corr = computeCorrelation(portfolioReturns, ta35Returns);
    const pVol = Math.sqrt(portfolioReturns.reduce((s, v) => s + v ** 2, 0) / portfolioReturns.length);
    const mVol = Math.sqrt(ta35Returns.reduce((s, v) => s + v ** 2, 0) / ta35Returns.length);
    betaToTA35 = mVol > 0 ? (corr * pVol) / mVol : 1;
  }

  return {
    maxCorrelation: Math.round(maxCorr * 100) / 100,
    diversificationScore: Math.round(Math.max(0, Math.min(1, diversificationScore)) * 100) / 100,
    concentrationRisk: Math.round(concentrationRisk * 10000) / 10000,
    betaToSPY: Math.round(betaToTA35 * 100) / 100, // reusing field name for TA-35 beta
  };
}

export function runILAlgoPortfolio(
  signals: TechnicalSignal[],
  prices: Record<string, number[]>,
): PortfolioComparison {
  const { regime, confidence, volatility } = ilRegimeDetection(prices);

  const strategies: AlgoStrategy[] = [
    defensiveIncomeStrategy(signals, prices, regime),
    growthTiltStrategy(signals, prices, regime),
    balancedTaseStrategy(signals, prices, regime),
  ];

  const consensus = buildConsensus(strategies);
  const riskMetrics = computeRiskMetrics(consensus, prices);

  return {
    timestamp: new Date().toISOString(),
    regime,
    regimeConfidence: confidence,
    vixProxy: Math.round(volatility * 10) / 10,
    strategies,
    consensus,
    riskMetrics,
  };
}
