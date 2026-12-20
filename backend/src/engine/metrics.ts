export interface Metrics {
  start: string;
  end: string;
  years: number;
  totalReturn: number;
  cagr: number;
  vol: number;
  sharpe: number;
  sortino: number;
  maxDrawdown: number;      // negative number, e.g. -0.23
  calmar: number;
  winRateMonthly: number;   // share of positive calendar months
  bestYear: number | null;
  worstYear: number | null;
  yearly: Record<string, number>;
  turnoverAnnual?: number;
  avgStockWeight?: number;
  avgRiskyWeight?: number;
}

export const RISK_FREE = 0.04;

export function quantile(sorted: number[], p: number): number {
  if (sorted.length === 0) return NaN;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

const yearsBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / (365.25 * 86400000);

export function computeMetrics(dates: string[], equity: number[], rf = RISK_FREE): Metrics {
  const n = equity.length;
  if (n < 2) throw new Error("Equity curve too short");
  const years = Math.max(yearsBetween(dates[0], dates[n - 1]), 1 / 365.25);
  const ppy = (n - 1) / years; // observed periods per year (calendar may include non-US sessions)
  const rets: number[] = [];
  for (let i = 1; i < n; i++) rets.push(equity[i] / equity[i - 1] - 1);
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((s, r) => s + (r - mean) ** 2, 0) / Math.max(1, rets.length - 1);
  const vol = Math.sqrt(variance * ppy);
  const totalReturn = equity[n - 1] / equity[0] - 1;
  const cagr = Math.pow(equity[n - 1] / equity[0], 1 / years) - 1;
  const rfDaily = rf / ppy;
  const downside = Math.sqrt((rets.reduce((s, r) => s + Math.min(0, r - rfDaily) ** 2, 0) / rets.length) * ppy);
  let peak = equity[0], maxDrawdown = 0;
  for (const v of equity) { if (v > peak) peak = v; maxDrawdown = Math.min(maxDrawdown, v / peak - 1); }

  const monthEnd = new Map<string, number>(), yearEnd = new Map<string, number>();
  for (let i = 0; i < n; i++) { monthEnd.set(dates[i].slice(0, 7), equity[i]); yearEnd.set(dates[i].slice(0, 4), equity[i]); }
  let prev = equity[0], pos = 0, months = 0;
  for (const v of monthEnd.values()) { months++; if (v > prev) pos++; prev = v; }
  const yearly: Record<string, number> = {};
  prev = equity[0];
  for (const [y, v] of yearEnd) { yearly[y] = v / prev - 1; prev = v; }
  const yv = Object.values(yearly);

  return {
    start: dates[0], end: dates[n - 1], years, totalReturn, cagr, vol,
    sharpe: vol > 1e-9 ? (cagr - rf) / vol : 0,
    sortino: downside > 1e-9 ? (cagr - rf) / downside : 0,
    maxDrawdown,
    calmar: maxDrawdown < -1e-9 ? cagr / -maxDrawdown : 0,
    winRateMonthly: months > 0 ? pos / months : 0,
    bestYear: yv.length ? Math.max(...yv) : null,
    worstYear: yv.length ? Math.min(...yv) : null,
    yearly,
  };
}

export interface HorizonStats { horizonDays: number; windows: number; p10: number; p50: number; p90: number; mean: number; probLoss: number; worst: number; best: number }

/** Distribution of returns over every rolling window of `horizonDays` calendar days inside the curve. */
export function horizonDistribution(dates: string[], equity: number[], horizonDays: number): HorizonStats | null {
  const t = dates.map((d) => Date.parse(d));
  const out: number[] = [];
  let j = 0;
  for (let i = 0; i < t.length; i++) {
    const target = t[i] + horizonDays * 86400000;
    while (j < t.length && t[j] < target) j++;
    if (j >= t.length) break;
    out.push(equity[j] / equity[i] - 1);
  }
  if (out.length < 5) return null;
  const s = [...out].sort((a, b) => a - b);
  return {
    horizonDays, windows: s.length,
    p10: quantile(s, 0.1), p50: quantile(s, 0.5), p90: quantile(s, 0.9),
    mean: s.reduce((a, b) => a + b, 0) / s.length,
    probLoss: s.filter((x) => x < 0).length / s.length,
    worst: s[0], best: s[s.length - 1],
  };
}

export interface FitnessWeights { sharpe: number; calmar: number; consistency: number; returnPref: number; ddPenalty: number; stockBiasHaircut: number }
export const DEFAULT_FITNESS: FitnessWeights = { sharpe: 0.45, calmar: 0.30, consistency: 0.25, returnPref: 3, ddPenalty: 3, stockBiasHaircut: 0.04 };

/** Drawdown the user is assumed to tolerate at a given risk level (1 → 10%, 10 → 46%). */
export const drawdownBudget = (riskLevel: number) => 0.06 + 0.04 * riskLevel;

/**
 * Multi-objective score: risk-adjusted return (Sharpe), return per unit of drawdown (Calmar),
 * consistency (share of positive months), a return preference that grows with the risk level,
 * and a penalty for drawdowns beyond the risk level's budget. Backtests that hold individual
 * stocks picked from today's large caps are survivorship-biased, so their return is haircut first.
 */
export function fitness(m: Metrics, riskLevel: number, w: FitnessWeights = DEFAULT_FITNESS): number {
  const haircut = (m.avgStockWeight ?? 0) * w.stockBiasHaircut;
  const cagr = m.cagr - haircut;
  const sharpe = m.vol > 1e-9 ? (cagr - RISK_FREE) / m.vol : 0;
  const calmar = m.maxDrawdown < -1e-9 ? cagr / -m.maxDrawdown : 0;
  const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
  return (
    w.sharpe * clamp(sharpe, -2, 3) +
    w.calmar * clamp(calmar, -2, 3) +
    w.consistency * (m.winRateMonthly - 0.5) * 5 +
    w.returnPref * (riskLevel / 10) * cagr -
    w.ddPenalty * Math.max(0, -m.maxDrawdown - drawdownBudget(riskLevel))
  );
}
