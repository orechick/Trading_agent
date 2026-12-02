import type { RiskTier } from "./types";

// TLV-listed assets — Yahoo Finance uses .TA suffix for TASE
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
    "1159250.TA": { name: "Meitav TA-125 ETF", benchmark: "TA-125", fallback: 960 },
  },
  // Israeli stocks — blue chips & TA-125 constituents
  stocks: {
    "LUMI.TA": { name: "Bank Leumi", sector: "Financials", fallback: 3800 },
    "POLI.TA": { name: "Bank Hapoalim", sector: "Financials", fallback: 4100 },
    "DSCT.TA": { name: "Bank Discount", sector: "Financials", fallback: 2900 },
    "TEVA.TA": { name: "Teva Pharmaceutical", sector: "Healthcare", fallback: 7200 },
    "ICL.TA": { name: "ICL Group", sector: "Materials", fallback: 1800 },
    "ESLT.TA": { name: "Elbit Systems", sector: "Defense", fallback: 85000 },
    "CHKP.TA": { name: "Check Point Software", sector: "Technology", fallback: 8500 },
    "NICE.TA": { name: "NICE Systems", sector: "Technology", fallback: 7800 },
    "MNRT.TA": { name: "Mizrahi Tefahot Bank", sector: "Financials", fallback: 16000 },
    "AZRG.TA": { name: "Azrieli Group", sector: "Real Estate", fallback: 32000 },
    "ORA.TA": { name: "Ormat Technologies", sector: "Energy", fallback: 2900 },
    "ARPT.TA": { name: "Airport City", sector: "Real Estate", fallback: 1200 },
    "BEZQ.TA": { name: "Bezeq", sector: "Telecom", fallback: 500 },
    "HARL.TA": { name: "Harel Insurance", sector: "Financials", fallback: 4800 },
    "MGDL.TA": { name: "Migdal Insurance", sector: "Financials", fallback: 800 },
    "ALHE.TA": { name: "Alony Hetz Properties", sector: "Real Estate", fallback: 1900 },
    "KMDA.TA": { name: "Kamada", sector: "Healthcare", fallback: 5500 },
    "FORTY.TA": { name: "Formula Systems", sector: "Technology", fallback: 42000 },
    "BIMB.TA": { name: "B.I.G Shopping Centers", sector: "Consumer", fallback: 7000 },
  },
  // Israeli bond ETFs
  bonds: {
    "1159276.TA": { name: "Kesem Gov Bond (Shahar)", type: "government", fallback: 115 },
    "1159284.TA": { name: "Tachlit Corp Bond AA+", type: "corporate", fallback: 108 },
    "1159292.TA": { name: "Kesem CPI Bond (Galil)", type: "cpi_linked", fallback: 125 },
    "1162474.TA": { name: "Tachlit Gov Bond 5+", type: "government_long", fallback: 110 },
    "1144550.TA": { name: "Kesem Corp Bond General", type: "corporate_broad", fallback: 102 },
  },
} as const;

export const ALL_TLV_TICKERS = [
  ...Object.keys(TLV_TICKERS.hedged),
  ...Object.keys(TLV_TICKERS.index),
  ...Object.keys(TLV_TICKERS.stocks),
  ...Object.keys(TLV_TICKERS.bonds),
];

// Sector grouping for portfolio analysis
export const TASE_SECTORS: Record<string, string[]> = {
  Financials: ["LUMI.TA", "POLI.TA", "DSCT.TA", "MNRT.TA", "HARL.TA", "MGDL.TA"],
  Technology: ["CHKP.TA", "NICE.TA", "FORTY.TA"],
  Healthcare: ["TEVA.TA", "KMDA.TA"],
  "Real Estate": ["AZRG.TA", "ARPT.TA", "ALHE.TA"],
  Defense: ["ESLT.TA"],
  Energy: ["ORA.TA"],
  Materials: ["ICL.TA"],
  Telecom: ["BEZQ.TA"],
  Consumer: ["BIMB.TA"],
  "Index ETFs": ["1159201.TA", "1159209.TA", "1170561.TA", "1159250.TA"],
  "Hedged ETFs": ["1159235.TA", "1159243.TA", "1170918.TA"],
  "Bond ETFs": ["1159276.TA", "1159284.TA", "1159292.TA", "1162474.TA", "1144550.TA"],
};

// Asset class for each ticker
export type ILAssetClass = "equity" | "bond" | "hedged" | "index";

export function getILAssetClass(ticker: string): ILAssetClass {
  if (ticker in TLV_TICKERS.bonds) return "bond";
  if (ticker in TLV_TICKERS.hedged) return "hedged";
  if (ticker in TLV_TICKERS.index) return "index";
  return "equity";
}

export function getTlvTickerInfo(ticker: string): { name: string; type: string; sector?: string } {
  for (const [type, group] of Object.entries(TLV_TICKERS)) {
    if (ticker in group) {
      const info = (group as any)[ticker];
      return { name: info.name, type, sector: info.sector };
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
export const TLV_ALLOCATIONS: Record<RiskTier, Record<string, number>> = {
  conservative: {
    "1159235.TA": 0.10, "1159243.TA": 0.15,
    "1159201.TA": 0.10, "1159209.TA": 0.05,
    "LUMI.TA": 0.03, "POLI.TA": 0.03, "TEVA.TA": 0.04,
    "1159276.TA": 0.20, "1159284.TA": 0.10, "1159292.TA": 0.10,
    CASH_ILS: 0.10,
  },
  moderate: {
    "1159235.TA": 0.15, "1159243.TA": 0.10, "1170918.TA": 0.05,
    "1159201.TA": 0.10, "1159209.TA": 0.05, "1170561.TA": 0.05,
    "LUMI.TA": 0.04, "POLI.TA": 0.04, "DSCT.TA": 0.02,
    "TEVA.TA": 0.03, "CHKP.TA": 0.04, "ICL.TA": 0.03,
    "1159276.TA": 0.10, "1159284.TA": 0.07, "1159292.TA": 0.05,
    CASH_ILS: 0.08,
  },
  aggressive: {
    "1159235.TA": 0.18, "1159243.TA": 0.07, "1170918.TA": 0.05,
    "1159201.TA": 0.08, "1159209.TA": 0.07, "1170561.TA": 0.05,
    "LUMI.TA": 0.04, "POLI.TA": 0.04, "DSCT.TA": 0.03,
    "TEVA.TA": 0.04, "CHKP.TA": 0.05, "NICE.TA": 0.04,
    "ICL.TA": 0.03, "ESLT.TA": 0.03,
    "1159276.TA": 0.05, "1159284.TA": 0.05,
    CASH_ILS: 0.10,
  },
};

export const TASE_COMMISSIONS = {
  percentOfValue: 0.001,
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
