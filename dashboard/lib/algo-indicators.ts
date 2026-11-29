// Algo trading indicators — TypeScript implementations of common indicators
// found in ydata-profiling, TA-Lib, pandas-ta, and similar packages.
// These run in-browser/serverless since we can't use Python packages on Vercel.

import { computeSMA } from "./technical";
import type { AlgoIndicators } from "./types";

export function computeATR(highs: number[], lows: number[], closes: number[], period = 14): number[] {
  const tr: number[] = [highs[0] - lows[0]];
  for (let i = 1; i < closes.length; i++) {
    tr.push(Math.max(
      highs[i] - lows[i],
      Math.abs(highs[i] - closes[i - 1]),
      Math.abs(lows[i] - closes[i - 1])
    ));
  }
  const atr: number[] = new Array(closes.length).fill(NaN);
  if (tr.length < period) return atr;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += tr[i];
  atr[period - 1] = sum / period;
  for (let i = period; i < tr.length; i++) {
    atr[i] = (atr[i - 1] * (period - 1) + tr[i]) / period;
  }
  return atr;
}

export function computeADX(highs: number[], lows: number[], closes: number[], period = 14): number[] {
  const len = closes.length;
  const adx: number[] = new Array(len).fill(NaN);
  if (len < period * 2) return adx;

  const plusDM: number[] = [0];
  const minusDM: number[] = [0];
  const tr: number[] = [highs[0] - lows[0]];

  for (let i = 1; i < len; i++) {
    const upMove = highs[i] - highs[i - 1];
    const downMove = lows[i - 1] - lows[i];
    plusDM.push(upMove > downMove && upMove > 0 ? upMove : 0);
    minusDM.push(downMove > upMove && downMove > 0 ? downMove : 0);
    tr.push(Math.max(highs[i] - lows[i], Math.abs(highs[i] - closes[i - 1]), Math.abs(lows[i] - closes[i - 1])));
  }

  const smooth = (arr: number[]): number[] => {
    const s: number[] = new Array(len).fill(NaN);
    let sum = 0;
    for (let i = 0; i < period; i++) sum += arr[i];
    s[period - 1] = sum;
    for (let i = period; i < len; i++) {
      s[i] = s[i - 1] - s[i - 1] / period + arr[i];
    }
    return s;
  };

  const sTr = smooth(tr);
  const sPlusDM = smooth(plusDM);
  const sMinusDM = smooth(minusDM);

  const dx: number[] = new Array(len).fill(NaN);
  for (let i = period - 1; i < len; i++) {
    if (sTr[i] > 0) {
      const plusDI = (sPlusDM[i] / sTr[i]) * 100;
      const minusDI = (sMinusDM[i] / sTr[i]) * 100;
      const diSum = plusDI + minusDI;
      dx[i] = diSum > 0 ? (Math.abs(plusDI - minusDI) / diSum) * 100 : 0;
    }
  }

  let adxSum = 0;
  const startIdx = period * 2 - 2;
  for (let i = period - 1; i < startIdx + 1 && i < len; i++) {
    if (!isNaN(dx[i])) adxSum += dx[i];
  }
  if (startIdx < len) adx[startIdx] = adxSum / period;
  for (let i = startIdx + 1; i < len; i++) {
    if (!isNaN(adx[i - 1]) && !isNaN(dx[i])) {
      adx[i] = (adx[i - 1] * (period - 1) + dx[i]) / period;
    }
  }
  return adx;
}

export function computeWilliamsR(closes: number[], period = 14): number[] {
  const result: number[] = new Array(closes.length).fill(NaN);
  for (let i = period - 1; i < closes.length; i++) {
    let high = -Infinity, low = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      if (closes[j] > high) high = closes[j];
      if (closes[j] < low) low = closes[j];
    }
    result[i] = high === low ? -50 : ((high - closes[i]) / (high - low)) * -100;
  }
  return result;
}

export function computeCCI(closes: number[], period = 20): number[] {
  const result: number[] = new Array(closes.length).fill(NaN);
  for (let i = period - 1; i < closes.length; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += closes[j];
    const tp = sum / period;
    let meanDev = 0;
    for (let j = i - period + 1; j <= i; j++) meanDev += Math.abs(closes[j] - tp);
    meanDev /= period;
    result[i] = meanDev === 0 ? 0 : (closes[i] - tp) / (0.015 * meanDev);
  }
  return result;
}

export function computeOBV(closes: number[], volumes: number[]): number[] {
  const obv: number[] = [0];
  for (let i = 1; i < closes.length; i++) {
    if (closes[i] > closes[i - 1]) obv.push(obv[i - 1] + (volumes[i] || 0));
    else if (closes[i] < closes[i - 1]) obv.push(obv[i - 1] - (volumes[i] || 0));
    else obv.push(obv[i - 1]);
  }
  return obv;
}

export function computeBollingerBands(closes: number[], period = 20, stdMult = 2): {
  upper: number[]; middle: number[]; lower: number[]; percentB: number[];
} {
  const middle = computeSMA(closes, period);
  const upper: number[] = new Array(closes.length).fill(NaN);
  const lower: number[] = new Array(closes.length).fill(NaN);
  const percentB: number[] = new Array(closes.length).fill(NaN);

  for (let i = period - 1; i < closes.length; i++) {
    let sumSq = 0;
    for (let j = i - period + 1; j <= i; j++) sumSq += (closes[j] - middle[i]) ** 2;
    const sd = Math.sqrt(sumSq / period);
    upper[i] = middle[i] + stdMult * sd;
    lower[i] = middle[i] - stdMult * sd;
    const bandwidth = upper[i] - lower[i];
    percentB[i] = bandwidth > 0 ? (closes[i] - lower[i]) / bandwidth : 0.5;
  }
  return { upper, middle, lower, percentB };
}

export function computeIchimoku(closes: number[]): {
  tenkan: number[]; kijun: number[]; senkouA: number[]; senkouB: number[];
} {
  const hl = (data: number[], period: number, idx: number): number => {
    let high = -Infinity, low = Infinity;
    const start = Math.max(0, idx - period + 1);
    for (let i = start; i <= idx; i++) {
      if (data[i] > high) high = data[i];
      if (data[i] < low) low = data[i];
    }
    return (high + low) / 2;
  };

  const len = closes.length;
  const tenkan: number[] = new Array(len).fill(NaN);
  const kijun: number[] = new Array(len).fill(NaN);
  const senkouA: number[] = new Array(len).fill(NaN);
  const senkouB: number[] = new Array(len).fill(NaN);

  for (let i = 8; i < len; i++) tenkan[i] = hl(closes, 9, i);
  for (let i = 25; i < len; i++) kijun[i] = hl(closes, 26, i);
  for (let i = 25; i < len; i++) {
    if (!isNaN(tenkan[i]) && !isNaN(kijun[i])) {
      senkouA[i] = (tenkan[i] + kijun[i]) / 2;
    }
  }
  for (let i = 51; i < len; i++) senkouB[i] = hl(closes, 52, i);

  return { tenkan, kijun, senkouA, senkouB };
}

export function computeVolatility(closes: number[], period = 20): number[] {
  const result: number[] = new Array(closes.length).fill(NaN);
  for (let i = period; i < closes.length; i++) {
    const returns: number[] = [];
    for (let j = i - period + 1; j <= i; j++) {
      returns.push(Math.log(closes[j] / closes[j - 1]));
    }
    const m = returns.reduce((s, v) => s + v, 0) / returns.length;
    const variance = returns.reduce((s, v) => s + (v - m) ** 2, 0) / (returns.length - 1);
    result[i] = Math.sqrt(variance * 252) * 100; // annualized %
  }
  return result;
}

export function generateAlgoIndicators(
  priceData: Record<string, number[]>,
): AlgoIndicators[] {
  const indicators: AlgoIndicators[] = [];

  for (const [ticker, closes] of Object.entries(priceData)) {
    if (closes.length < 52) continue;

    // Use closes as proxy for highs/lows (weekly data doesn't have OHLC)
    const pseudoHighs = closes.map((c, i) => i > 0 ? Math.max(c, closes[i-1]) * 1.005 : c * 1.005);
    const pseudoLows = closes.map((c, i) => i > 0 ? Math.min(c, closes[i-1]) * 0.995 : c * 0.995);
    const pseudoVol = closes.map((c) => Math.round(c * 10000));

    const last = closes.length - 1;
    const atrArr = computeATR(pseudoHighs, pseudoLows, closes, 14);
    const adxArr = computeADX(pseudoHighs, pseudoLows, closes, 14);
    const wrArr = computeWilliamsR(closes, 14);
    const cciArr = computeCCI(closes, 20);
    const obvArr = computeOBV(closes, pseudoVol);
    const ichimoku = computeIchimoku(closes);
    const bb = computeBollingerBands(closes, 20, 2);
    const volArr = computeVolatility(closes, 20);

    let ichSignal: "bullish" | "bearish" | "neutral" = "neutral";
    if (!isNaN(ichimoku.tenkan[last]) && !isNaN(ichimoku.kijun[last])) {
      if (ichimoku.tenkan[last] > ichimoku.kijun[last] && closes[last] > ichimoku.senkouA[last]) {
        ichSignal = "bullish";
      } else if (ichimoku.tenkan[last] < ichimoku.kijun[last] && closes[last] < ichimoku.senkouA[last]) {
        ichSignal = "bearish";
      }
    }

    indicators.push({
      ticker,
      atr14: Math.round((atrArr[last] ?? 0) * 100) / 100,
      adx14: Math.round((adxArr[last] ?? 0) * 10) / 10,
      williamsR: Math.round((wrArr[last] ?? -50) * 10) / 10,
      cci20: Math.round((cciArr[last] ?? 0) * 10) / 10,
      obv: obvArr[last] ?? 0,
      ichimoku: {
        tenkan: Math.round((ichimoku.tenkan[last] ?? 0) * 100) / 100,
        kijun: Math.round((ichimoku.kijun[last] ?? 0) * 100) / 100,
        signal: ichSignal,
      },
      bollingerBands: {
        upper: Math.round((bb.upper[last] ?? 0) * 100) / 100,
        middle: Math.round((bb.middle[last] ?? 0) * 100) / 100,
        lower: Math.round((bb.lower[last] ?? 0) * 100) / 100,
        percentB: Math.round((bb.percentB[last] ?? 0.5) * 1000) / 1000,
      },
      volatility20d: Math.round((volArr[last] ?? 0) * 10) / 10,
    });
  }

  return indicators;
}
