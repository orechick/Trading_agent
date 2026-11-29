import type { MultiTimeframeSignal, TimeframeBacktest, RiskTier, BacktestMetrics } from "./types";
import { computeRSI, computeMACD, computeStochastic, computeSMA } from "./technical";
import { backtestStrategy } from "./backtest";
import { getTargetAllocation } from "./portfolio";

function trendScore(closes: number[]): { trend: string; score: number } {
  if (closes.length < 20) return { trend: "neutral", score: 0 };

  const rsiArr = computeRSI(closes);
  const macd = computeMACD(closes);
  const stoch = computeStochastic(closes);
  const sma20 = computeSMA(closes, Math.min(20, closes.length - 1));

  const last = closes.length - 1;
  const rsi = rsiArr[last] ?? 50;
  const macdHist = macd.histogram[last] ?? 0;
  const stochK = stoch.k[last] ?? 50;
  const price = closes[last];
  const sma = sma20[last] ?? price;

  const rsiScore = (rsi - 50) / 50;
  const avgPrice = closes.slice(-Math.min(20, closes.length)).reduce((a, b) => a + b, 0) / Math.min(20, closes.length);
  const threshold = avgPrice * 0.002 || 1;
  const macdScore = Math.max(-1, Math.min(1, macdHist / (threshold * 2)));
  const stochScore = (stochK - 50) / 50;
  const trendBias = price > sma ? 0.1 : price < sma ? -0.1 : 0;

  const composite = rsiScore * 0.3 + macdScore * 0.3 + stochScore * 0.2 + trendBias * 0.2;
  const score = Math.round(Math.max(-1, Math.min(1, composite)) * 1000) / 1000;

  let trend = "neutral";
  if (score > 0.2) trend = "bullish";
  else if (score < -0.2) trend = "bearish";

  return { trend, score };
}

function resample(closes: number[], factor: number): number[] {
  const result: number[] = [];
  for (let i = 0; i < closes.length; i += factor) {
    result.push(closes[i]);
  }
  if (result[result.length - 1] !== closes[closes.length - 1]) {
    result.push(closes[closes.length - 1]);
  }
  return result;
}

export function generateMultiTimeframeSignals(
  priceData: Record<string, number[]>,
): MultiTimeframeSignal[] {
  const signals: MultiTimeframeSignal[] = [];

  for (const [ticker, weeklyCloses] of Object.entries(priceData)) {
    if (weeklyCloses.length < 52) continue;

    const dailyProxy = weeklyCloses.slice(-52);
    const weekly = weeklyCloses.slice(-104);
    const monthly = resample(weeklyCloses, 4);

    const daily = trendScore(dailyProxy);
    const weeklySignal = trendScore(weekly);
    const monthlySignal = trendScore(monthly);

    const composite = Math.round(
      (daily.score * 0.25 + weeklySignal.score * 0.35 + monthlySignal.score * 0.40) * 1000
    ) / 1000;

    let recommendation: MultiTimeframeSignal["recommendation"];
    if (composite > 0.4) recommendation = "strong_buy";
    else if (composite > 0.15) recommendation = "buy";
    else if (composite > -0.15) recommendation = "hold";
    else if (composite > -0.4) recommendation = "sell";
    else recommendation = "strong_sell";

    signals.push({
      ticker,
      daily: daily,
      weekly: weeklySignal,
      monthly: monthlySignal,
      composite,
      recommendation,
    });
  }

  return signals.sort((a, b) => b.composite - a.composite);
}

export function backtestMultiTimeframe(
  prices: Record<string, number[]>,
  dates: string[],
  initialCapital: number,
): TimeframeBacktest[] {
  const tiers: RiskTier[] = ["conservative", "moderate", "aggressive"];
  const timeframes = [
    { name: "1 Month", weeks: 4 },
    { name: "3 Months", weeks: 13 },
    { name: "6 Months", weeks: 26 },
    { name: "1 Year", weeks: 52 },
    { name: "3 Years", weeks: 156 },
    { name: "5 Years", weeks: 260 },
  ];

  const results: TimeframeBacktest[] = [];

  for (const tf of timeframes) {
    const availableWeeks = Math.min(...Object.values(prices).map(p => p.length));
    if (availableWeeks < tf.weeks + 2) continue;

    const slicedPrices: Record<string, number[]> = {};
    for (const [t, p] of Object.entries(prices)) {
      slicedPrices[t] = p.slice(-tf.weeks);
    }
    const slicedDates = dates.slice(-tf.weeks);

    let bestMetrics: BacktestMetrics | null = null;
    let worstMetrics: BacktestMetrics | null = null;
    let bestTier = "";
    let worstTier = "";
    let overallMetrics: BacktestMetrics | null = null;

    for (const tier of tiers) {
      const weights = getTargetAllocation(tier);
      const result = backtestStrategy(weights, slicedPrices, slicedDates, initialCapital, tier);

      if (!bestMetrics || result.metrics.sharpeRatio > bestMetrics.sharpeRatio) {
        bestMetrics = result.metrics;
        bestTier = tier;
      }
      if (!worstMetrics || result.metrics.sharpeRatio < worstMetrics.sharpeRatio) {
        worstMetrics = result.metrics;
        worstTier = tier;
      }
      if (tier === "moderate") overallMetrics = result.metrics;
    }

    results.push({
      timeframe: tf.name,
      lookbackDays: tf.weeks * 7,
      metrics: overallMetrics ?? bestMetrics!,
      bestTier,
      worstTier,
    });
  }

  return results;
}
