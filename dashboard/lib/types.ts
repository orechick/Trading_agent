export interface Position {
  ticker: string;
  shares: number;
  price: number;
  marketValue: number;
  targetWeight: number;
  actualWeight: number;
}

export interface TradeOrder {
  ticker: string;
  action: "BUY" | "SELL";
  shares: number;
  price: number;
  notional: number;
  commission: number;
  reason: string;
  ibkrCommand: string;
}

export interface PortfolioPlan {
  riskTier: string;
  description: string;
  targetVolPct: number;
  maxLeverage: number;
  totalCapitalUsd: number;
  totalCommissionUsd: number;
  positions: Record<string, Position>;
  orders: TradeOrder[];
}

export interface BacktestMetrics {
  totalReturnPct: number;
  annualReturnPct: number;
  annualVolPct: number;
  sharpeRatio: number;
  sortinoRatio: number;
  maxDrawdownPct: number;
  calmarRatio: number;
  finalValueUsd: number;
}

export interface BacktestResult {
  tier: string;
  metrics: BacktestMetrics;
  equityCurve: { date: string; value: number }[];
}

export interface TechnicalSignal {
  ticker: string;
  trend: string;
  momentum: string;
  signalScore: number;
  rsi: number;
  macdHistogram: number;
  stochK: number;
}

export interface CurrencyStrategy {
  totalIls: number;
  totalUsdEquivalent: number;
  usdToConvert: number;
  ilsToKeep: number;
  fxCost: number;
  usdMarginRate: number;
  ilsMarginRate: number;
  recommendation: string;
}

export interface MarketQuote {
  ticker: string;
  price: number;
  change: number;
  changePct: number;
  volume: number;
  marketCap?: number;
  fiftyTwoWeekHigh?: number;
  fiftyTwoWeekLow?: number;
}

export interface DailyAnalysis {
  timestamp: string;
  riskTier: string;
  portfolio: PortfolioPlan;
  backtest: BacktestResult;
  signals: TechnicalSignal[];
  currency: CurrencyStrategy;
  orders: TradeOrder[];
}

export type RiskTier = "conservative" | "moderate" | "aggressive";

export type Timeframe = "day" | "week" | "month" | "year";
