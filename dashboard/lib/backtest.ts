import type { RiskTier, BacktestResult, BacktestMetrics } from "./types";
import { RISK_TIERS, RISK_FREE_RATE } from "./config";
import { getTargetAllocation } from "./portfolio";

function weeklyReturns(closes: number[]): number[] {
  const r: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    r.push(closes[i] / closes[i - 1] - 1);
  }
  return r;
}

function mean(arr: number[]): number {
  return arr.reduce((s, v) => s + v, 0) / (arr.length || 1);
}

function std(arr: number[]): number {
  const m = mean(arr);
  const variance = arr.reduce((s, v) => s + (v - m) ** 2, 0) / (arr.length - 1 || 1);
  return Math.sqrt(variance);
}

function downsideStd(arr: number[]): number {
  const neg = arr.filter((v) => v < 0);
  if (neg.length === 0) return 0.0001;
  const m = mean(neg);
  const variance = neg.reduce((s, v) => s + (v - m) ** 2, 0) / (neg.length - 1 || 1);
  return Math.sqrt(variance);
}

function maxDrawdown(equityCurve: number[]): number {
  let peak = equityCurve[0];
  let mdd = 0;
  for (const v of equityCurve) {
    if (v > peak) peak = v;
    const dd = (v - peak) / peak;
    if (dd < mdd) mdd = dd;
  }
  return mdd;
}

export function backtestStrategy(
  weights: Record<string, number>,
  prices: Record<string, number[]>,
  dates: string[],
  initialCapital: number,
  tier: string = "custom",
): BacktestResult {
  const tickers = Object.keys(weights).filter(
    (t) => t !== "CASH" && weights[t] > 0 && prices[t],
  );

  if (tickers.length === 0) {
    return emptyResult(tier, initialCapital);
  }

  const nWeeks = Math.min(...tickers.map((t) => prices[t].length));
  if (nWeeks < 2) return emptyResult(tier, initialCapital);

  const returns: Record<string, number[]> = {};
  for (const t of tickers) {
    returns[t] = weeklyReturns(prices[t].slice(0, nWeeks));
  }
  const nReturns = returns[tickers[0]].length;

  const cashWeight = weights["CASH"] ?? 0;
  const equityWeight = tickers.reduce((s, t) => s + (weights[t] ?? 0), 0);
  const normWeights: Record<string, number> = {};
  for (const t of tickers) {
    normWeights[t] = ((weights[t] ?? 0) / equityWeight) * (1 - cashWeight);
  }

  const equityCurve: number[] = [initialCapital];
  const portReturns: number[] = [];
  const currentWeights: Record<string, number> = { ...normWeights };

  const rebalDates = new Set<number>();
  for (let i = 0; i < nReturns; i++) {
    if (i % 13 === 0) rebalDates.add(i);
  }

  for (let i = 0; i < nReturns; i++) {
    let portRet = 0;
    for (const t of tickers) {
      portRet += (currentWeights[t] ?? 0) * (returns[t][i] ?? 0);
    }
    const newValue = equityCurve[equityCurve.length - 1] * (1 + portRet);

    if (rebalDates.has(i)) {
      for (const t of tickers) currentWeights[t] = normWeights[t];
    } else {
      let total = 0;
      for (const t of tickers) {
        currentWeights[t] = (currentWeights[t] ?? 0) * (1 + (returns[t][i] ?? 0));
        total += currentWeights[t];
      }
      if (total > 0) {
        for (const t of tickers) currentWeights[t] /= total;
      }
    }

    equityCurve.push(newValue);
    portReturns.push(portRet);
  }

  const totalReturn = equityCurve[equityCurve.length - 1] / initialCapital - 1;
  const years = nReturns / 52;
  const annualReturn = years > 0 ? Math.pow(1 + totalReturn, 1 / years) - 1 : 0;
  const annualVol = std(portReturns) * Math.sqrt(52);
  const sharpe = annualVol > 0 ? (annualReturn - RISK_FREE_RATE) / annualVol : 0;
  const dStd = downsideStd(portReturns) * Math.sqrt(52);
  const sortino = dStd > 0 ? (annualReturn - RISK_FREE_RATE) / dStd : 0;
  const mdd = maxDrawdown(equityCurve);
  const calmar = mdd !== 0 ? annualReturn / Math.abs(mdd) : 0;

  const curveData = equityCurve.map((v, idx) => ({
    date: idx === 0 ? dates[0] : dates[Math.min(idx, dates.length - 1)],
    value: Math.round(v * 100) / 100,
  }));

  return {
    tier,
    metrics: {
      totalReturnPct: totalReturn * 100,
      annualReturnPct: annualReturn * 100,
      annualVolPct: annualVol * 100,
      sharpeRatio: Math.round(sharpe * 100) / 100,
      sortinoRatio: Math.round(sortino * 100) / 100,
      maxDrawdownPct: mdd * 100,
      calmarRatio: Math.round(calmar * 100) / 100,
      finalValueUsd: Math.round(equityCurve[equityCurve.length - 1] * 100) / 100,
    },
    equityCurve: curveData,
  };
}

export function compareStrategies(
  prices: Record<string, number[]>,
  dates: string[],
  initialCapital: number,
): BacktestResult[] {
  const tiers: RiskTier[] = ["conservative", "moderate", "aggressive"];
  return tiers.map((tier) => {
    const weights = getTargetAllocation(tier);
    return backtestStrategy(weights, prices, dates, initialCapital, tier);
  });
}

function emptyResult(tier: string, initialCapital: number): BacktestResult {
  return {
    tier,
    metrics: {
      totalReturnPct: 0,
      annualReturnPct: 0,
      annualVolPct: 0,
      sharpeRatio: 0,
      sortinoRatio: 0,
      maxDrawdownPct: 0,
      calmarRatio: 0,
      finalValueUsd: initialCapital,
    },
    equityCurve: [],
  };
}
