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

export interface AlgoIndicators {
  ticker: string;
  atr14: number;
  adx14: number;
  williamsR: number;
  cci20: number;
  obv: number;
  ichimoku: { tenkan: number; kijun: number; signal: "bullish" | "bearish" | "neutral" };
  bollingerBands: { upper: number; middle: number; lower: number; percentB: number };
  volatility20d: number;
}

export interface MultiTimeframeSignal {
  ticker: string;
  daily: { trend: string; score: number };
  weekly: { trend: string; score: number };
  monthly: { trend: string; score: number };
  composite: number;
  recommendation: "strong_buy" | "buy" | "hold" | "sell" | "strong_sell";
}

export interface TimeframeBacktest {
  timeframe: string;
  lookbackDays: number;
  metrics: BacktestMetrics;
  bestTier: string;
  worstTier: string;
}

export interface TlvPosition {
  ticker: string;
  name: string;
  market: "TASE";
  currency: "ILS";
  assetType: "hedged_etf" | "index_etf" | "stock" | "bond_etf" | "sector_etf";
  shares: number;
  priceIls: number;
  marketValueIls: number;
  targetWeight: number;
  actualWeight: number;
}

export interface TlvPortfolioPlan {
  riskTier: string;
  totalCapitalIls: number;
  positions: Record<string, TlvPosition>;
  hedgedUsExposurePct: number;
  localExposurePct: number;
  bondExposurePct: number;
}
