import type { RiskTier } from "./types";

// TLV-listed assets — Yahoo Finance uses .TA suffix for TASE
// Hedged ETFs: ILS-denominated, track US indices with currency hedging
// These protect against USD/ILS fluctuations while giving US market exposure
export const TLV_TICKERS = {
  // Hedged US index ETFs (ILS denominated, currency hedged)
  hedged: {
    "1159235.TA": { name: "Kesem Nasdaq 100 Hedged", benchmark: "NASDAQ-100", fallback: 8500 },
    "1159243.TA": { name: "Tachlit S&P 500 Hedged", benchmark: "S&P 500", fallback: 4200 },
    "1170918.TA": { name: "Harel MSCI World Hedged", benchmark: "MSCI World", fallback: 450 },
  },
  // Israeli index ETFs
  index: {
    "1159201.TA": { name: "Kesem TA-35", benchmark: "TA-35", fallback: 2100 },
    "1159209.TA": { name: "Tachlit TA-125", benchmark: "TA-125", fallback: 950 },
    "1170561.TA": { name: "Kesem TA-SME60", benchmark: "TA-SME60", fallback: 420 },
  },
  // Israeli stocks (blue chips)
  stocks: {
    "LUMI.TA": { name: "Bank Leumi", sector: "Financials", fallback: 3800 },
    "POLI.TA": { name: "Bank Hapoalim", sector: "Financials", fallback: 4100 },
    "DSCT.TA": { name: "Bank Discount", sector: "Financials", fallback: 2900 },
    "TEVA.TA": { name: "Teva Pharmaceutical", sector: "Healthcare", fallback: 7200 },
    "ICL.TA": { name: "ICL Group", sector: "Materials", fallback: 1800 },
    "ESLT.TA": { name: "Elbit Systems", sector: "Defense", fallback: 85000 },
    "CHKP.TA": { name: "Check Point Software", sector: "Technology", fallback: 8500 },
    "NICE.TA": { name: "NICE Systems", sector: "Technology", fallback: 7800 },
  },
  // Israeli bond ETFs
  bonds: {
    "1159276.TA": { name: "Kesem Gov Bond (Shahar)", type: "government", fallback: 115 },
    "1159284.TA": { name: "Tachlit Corp Bond AA+", type: "corporate", fallback: 108 },
    "1159292.TA": { name: "Kesem CPI Bond (Galil)", type: "cpi_linked", fallback: 125 },
  },
} as const;

export const ALL_TLV_TICKERS = [
  ...Object.keys(TLV_TICKERS.hedged),
  ...Object.keys(TLV_TICKERS.index),
  ...Object.keys(TLV_TICKERS.stocks),
  ...Object.keys(TLV_TICKERS.bonds),
];

export function getTlvTickerInfo(ticker: string): { name: string; type: string } {
  for (const [type, group] of Object.entries(TLV_TICKERS)) {
    if (ticker in group) {
      return { name: (group as any)[ticker].name, type };
    }
  }
  return { name: ticker, type: "unknown" };
}

export function getTlvFallbackPrice(ticker: string): number {
  for (const group of Object.values(TLV_TICKERS)) {
    if (ticker in group) return (group as any)[ticker].fallback;
  }
  return 0;
}

// TLV portfolio allocations per risk tier
// Weights sum to 1.0 for the ILS portion of the portfolio
export const TLV_ALLOCATIONS: Record<RiskTier, Record<string, number>> = {
  conservative: {
    // Hedged US exposure: 25%
    "1159235.TA": 0.10, // Nasdaq hedged
    "1159243.TA": 0.15, // S&P hedged
    // Israeli index: 15%
    "1159201.TA": 0.10, // TA-35
    "1159209.TA": 0.05, // TA-125
    // Israeli stocks: 10%
    "LUMI.TA": 0.03, "POLI.TA": 0.03, "TEVA.TA": 0.04,
    // Israeli bonds: 40%
    "1159276.TA": 0.20, // Gov bonds
    "1159284.TA": 0.10, // Corp bonds
    "1159292.TA": 0.10, // CPI linked
    // Cash: 10%
    CASH_ILS: 0.10,
  },
  moderate: {
    // Hedged US exposure: 30%
    "1159235.TA": 0.15, // Nasdaq hedged
    "1159243.TA": 0.10, // S&P hedged
    "1170918.TA": 0.05, // MSCI World hedged
    // Israeli index: 20%
    "1159201.TA": 0.10, // TA-35
    "1159209.TA": 0.05, // TA-125
    "1170561.TA": 0.05, // SME60
    // Israeli stocks: 20%
    "LUMI.TA": 0.04, "POLI.TA": 0.04, "DSCT.TA": 0.02,
    "TEVA.TA": 0.03, "CHKP.TA": 0.04, "ICL.TA": 0.03,
    // Israeli bonds: 22%
    "1159276.TA": 0.10,
    "1159284.TA": 0.07,
    "1159292.TA": 0.05,
    // Cash: 8%
    CASH_ILS: 0.08,
  },
  aggressive: {
    // Hedged US exposure: 30%
    "1159235.TA": 0.18, // Nasdaq hedged
    "1159243.TA": 0.07, // S&P hedged
    "1170918.TA": 0.05, // MSCI World hedged
    // Israeli index: 20%
    "1159201.TA": 0.08,
    "1159209.TA": 0.07,
    "1170561.TA": 0.05,
    // Israeli stocks: 30%
    "LUMI.TA": 0.04, "POLI.TA": 0.04, "DSCT.TA": 0.03,
    "TEVA.TA": 0.04, "CHKP.TA": 0.05, "NICE.TA": 0.04,
    "ICL.TA": 0.03, "ESLT.TA": 0.03,
    // Israeli bonds: 10%
    "1159276.TA": 0.05,
    "1159284.TA": 0.05,
    // Cash: 10%
    CASH_ILS: 0.10,
  },
};

// TASE trading info
export const TASE_COMMISSIONS = {
  percentOfValue: 0.001, // 0.1% typical for Israeli broker
  minIls: 5,
  maxPctCap: 0.005,
};

export const TASE_HOURS = {
  preOpen: "09:45",
  open: "10:00",
  randomClose: "17:14-17:30",
  postClose: "17:30-17:35",
  timezone: "Asia/Jerusalem",
};
