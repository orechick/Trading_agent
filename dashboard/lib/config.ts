import type { RiskTier } from "./types";

export const TOTAL_ILS = 13_627;
export const USD_ILS_RATE = 3.3254;
export const TOTAL_USD = TOTAL_ILS / USD_ILS_RATE;

export const IBKR_ACCOUNT = {
  netLiquidation: 4098.57,
  stockMarketValue: 10091.60,
  cashUsd: -5847.04,
  cashIls: -453.65,
  leverage: 2.46,
  unrealizedPnl: -6114.07,
};

export const ALLOCATION_TICKERS = [
  "SPY", "VT", "XLK", "XLF", "XLE", "XLV",
  "EFA", "EEM", "IWM",
  "BND", "TLT", "TIP",
  "GLD", "VNQ", "DBC",
] as const;

export const TICKER_INFO: Record<string, { class: string; name: string }> = {
  SPY: { class: "equity", name: "S&P 500 ETF" },
  VT:  { class: "equity", name: "Total World Stock" },
  XLK: { class: "equity", name: "Technology Sector" },
  XLF: { class: "equity", name: "Financials Sector" },
  XLE: { class: "equity", name: "Energy Sector" },
  XLV: { class: "equity", name: "Healthcare Sector" },
  EFA: { class: "equity", name: "Intl Developed" },
  EEM: { class: "equity", name: "Emerging Markets" },
  IWM: { class: "equity", name: "Russell 2000 Small-Cap" },
  BND: { class: "bond", name: "Total Bond Market" },
  TLT: { class: "bond", name: "20+ Year Treasury" },
  TIP: { class: "bond", name: "TIPS Inflation-Protected" },
  GLD: { class: "real", name: "Gold" },
  VNQ: { class: "real", name: "Real Estate (REITs)" },
  DBC: { class: "real", name: "Broad Commodities" },
};

export const EQUITY_TICKERS = new Set(
  Object.entries(TICKER_INFO).filter(([, v]) => v.class === "equity").map(([k]) => k)
);
export const BOND_TICKERS = new Set(
  Object.entries(TICKER_INFO).filter(([, v]) => v.class === "bond").map(([k]) => k)
);
export const REAL_TICKERS = new Set(
  Object.entries(TICKER_INFO).filter(([, v]) => v.class === "real").map(([k]) => k)
);

export interface TierConfig {
  description: string;
  targetVol: number;
  maxLeverage: number;
  hedgeRatio: number;
  allocation: Record<string, number>;
}

export const RISK_TIERS: Record<RiskTier, TierConfig> = {
  conservative: {
    description: "Capital preservation, low volatility, income focus",
    targetVol: 0.06,
    maxLeverage: 1.0,
    hedgeRatio: 0.20,
    allocation: {
      SPY: 0.10, EFA: 0.05, XLV: 0.05,
      BND: 0.25, TLT: 0.10, TIP: 0.10,
      GLD: 0.08, VNQ: 0.07, DBC: 0.05,
      CASH: 0.15,
    },
  },
  moderate: {
    description: "Balanced growth and income, moderate drawdowns",
    targetVol: 0.12,
    maxLeverage: 1.0,
    hedgeRatio: 0.10,
    allocation: {
      SPY: 0.15, VT: 0.08, EFA: 0.05, IWM: 0.05,
      XLK: 0.05, XLF: 0.03, XLE: 0.02,
      BND: 0.12, TLT: 0.05, TIP: 0.05,
      GLD: 0.08, VNQ: 0.07, DBC: 0.05, XLV: 0.05,
      CASH: 0.10,
    },
  },
  aggressive: {
    description: "Maximum growth, tolerates large drawdowns",
    targetVol: 0.20,
    maxLeverage: 1.3,
    hedgeRatio: 0.05,
    allocation: {
      SPY: 0.15, VT: 0.10, EFA: 0.05, EEM: 0.05,
      IWM: 0.08, XLK: 0.10, XLE: 0.05,
      BND: 0.05, TIP: 0.04,
      GLD: 0.07, VNQ: 0.05, DBC: 0.08, XLF: 0.03,
      CASH: 0.10,
    },
  },
};

export const RISK_FREE_RATE = 0.045;

export const COMMISSIONS = {
  perShare: 0.005,
  min: 1.0,
  maxPct: 0.005,
};

export const IBKR_MARGIN_RATES = {
  USD: 6.83,
  ILS: 7.198,
};
