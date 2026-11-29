import type { TechnicalSignal } from "./types";

export function computeSMA(closes: number[], period: number): number[] {
  const result: number[] = [];
  for (let i = 0; i < closes.length; i++) {
    if (i < period - 1) {
      result.push(NaN);
    } else {
      let sum = 0;
      for (let j = i - period + 1; j <= i; j++) sum += closes[j];
      result.push(sum / period);
    }
  }
  return result;
}

export function computeRSI(closes: number[], period: number = 14): number[] {
  const result: number[] = new Array(closes.length).fill(NaN);
  if (closes.length < period + 1) return result;

  const gains: number[] = [];
  const losses: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    gains.push(diff > 0 ? diff : 0);
    losses.push(diff < 0 ? -diff : 0);
  }

  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 0; i < period; i++) {
    avgGain += gains[i];
    avgLoss += losses[i];
  }
  avgGain /= period;
  avgLoss /= period;

  result[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period; i < gains.length; i++) {
    avgGain = (avgGain * (period - 1) + gains[i]) / period;
    avgLoss = (avgLoss * (period - 1) + losses[i]) / period;
    result[i + 1] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }

  return result;
}

export function computeMACD(
  closes: number[],
  fast: number = 12,
  slow: number = 26,
  signalPeriod: number = 9
): { macd: number[]; signal: number[]; histogram: number[] } {
  const emaFast = computeEMA(closes, fast);
  const emaSlow = computeEMA(closes, slow);

  const macd: number[] = [];
  for (let i = 0; i < closes.length; i++) {
    if (isNaN(emaFast[i]) || isNaN(emaSlow[i])) {
      macd.push(NaN);
    } else {
      macd.push(emaFast[i] - emaSlow[i]);
    }
  }

  const validMacd = macd.filter((v) => !isNaN(v));
  const signalLine = computeEMA(validMacd, signalPeriod);

  const signal: number[] = new Array(closes.length).fill(NaN);
  const histogram: number[] = new Array(closes.length).fill(NaN);

  let si = 0;
  for (let i = 0; i < closes.length; i++) {
    if (!isNaN(macd[i])) {
      if (si < signalLine.length && !isNaN(signalLine[si])) {
        signal[i] = signalLine[si];
        histogram[i] = macd[i] - signalLine[si];
      }
      si++;
    }
  }

  return { macd, signal, histogram };
}

function computeEMA(data: number[], period: number): number[] {
  const result: number[] = new Array(data.length).fill(NaN);
  if (data.length < period) return result;

  let sum = 0;
  for (let i = 0; i < period; i++) sum += data[i];
  result[period - 1] = sum / period;

  const multiplier = 2 / (period + 1);
  for (let i = period; i < data.length; i++) {
    result[i] = (data[i] - result[i - 1]) * multiplier + result[i - 1];
  }
  return result;
}

export function computeStochastic(
  closes: number[],
  period: number = 14
): { k: number[]; d: number[] } {
  const k: number[] = new Array(closes.length).fill(NaN);

  for (let i = period - 1; i < closes.length; i++) {
    let high = -Infinity;
    let low = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      if (closes[j] > high) high = closes[j];
      if (closes[j] < low) low = closes[j];
    }
    k[i] = high === low ? 50 : ((closes[i] - low) / (high - low)) * 100;
  }

  const d = computeSMA(
    k.map((v) => (isNaN(v) ? 0 : v)),
    3
  );

  return { k, d };
}

export function generateSignals(
  priceData: Record<string, number[]>
): TechnicalSignal[] {
  const signals: TechnicalSignal[] = [];

  for (const [ticker, closes] of Object.entries(priceData)) {
    if (closes.length < 52) continue;

    const rsiArr = computeRSI(closes);
    const macdResult = computeMACD(closes);
    const stoch = computeStochastic(closes);
    const sma50 = computeSMA(closes, 50);

    const last = closes.length - 1;
    const rsi = rsiArr[last] ?? 50;
    const macdHist = macdResult.histogram[last] ?? 0;
    const stochK = stoch.k[last] ?? 50;
    const currentPrice = closes[last];
    const currentSma50 = sma50[last] ?? currentPrice;

    // Trend determination
    let trend: string;
    if (currentPrice > currentSma50 && rsi > 50) {
      trend = "bullish";
    } else if (currentPrice < currentSma50 && rsi < 50) {
      trend = "bearish";
    } else {
      trend = "neutral";
    }

    // Momentum determination
    const avgPrice = closes.slice(-20).reduce((a, b) => a + b, 0) / 20;
    const histThreshold = avgPrice * 0.002;
    let momentum: string;
    if (Math.abs(macdHist) > histThreshold) {
      momentum = macdHist > 0 ? "strong" : "strong_down";
    } else if (Math.abs(macdHist) > histThreshold * 0.5) {
      momentum = "moderate";
    } else {
      momentum = "weak";
    }

    // Signal score: composite of RSI, MACD histogram, Stochastic (-1 to +1)
    const rsiScore = (rsi - 50) / 50; // -1 to +1
    const macdScore = Math.max(-1, Math.min(1, macdHist / (histThreshold * 2 || 1)));
    const stochScore = (stochK - 50) / 50; // -1 to +1
    const signalScore =
      Math.round((rsiScore * 0.35 + macdScore * 0.35 + stochScore * 0.30) * 1000) / 1000;

    signals.push({
      ticker,
      trend,
      momentum,
      signalScore,
      rsi: Math.round(rsi * 10) / 10,
      macdHistogram: Math.round(macdHist * 10000) / 10000,
      stochK: Math.round(stochK * 10) / 10,
    });
  }

  return signals;
}
