export type DataProvider = "yahoo" | "tradingview" | "google" | "ibkr";

export interface MarketConfig {
  id: string;
  label: string;
  exchange: string;
  tvExchange: string;
  currency: string;
  tickers: string[];
}

// Google Finance uses specific exchange suffixes per ticker type
const GOOGLE_EXCHANGE: Record<string, string> = {
  // US broad ETFs
  SPY: "NYSEARCA", QQQ: "NASDAQ", VT: "NYSEARCA", VTI: "NYSEARCA", IWM: "NYSEARCA",
  // US bond ETFs
  BND: "NASDAQ", TLT: "NASDAQ", TIP: "NYSEARCA", AGG: "NYSEARCA",
  // US sector ETFs
  XLK: "NYSEARCA", XLF: "NYSEARCA", XLE: "NYSEARCA", XLV: "NYSEARCA",
  // International ETFs
  EFA: "NYSEARCA", EEM: "NYSEARCA",
  // Real assets
  GLD: "NYSEARCA", VNQ: "NYSEARCA", DBC: "NYSEARCA",
  // EU ETFs (US-listed)
  VGK: "NYSEARCA", FEZ: "NYSEARCA", EZU: "NYSEARCA", HEDJ: "NYSEARCA",
  EWG: "NYSEARCA", EWU: "NYSEARCA", EWQ: "NYSEARCA", EWI: "NYSEARCA",
  EWP: "NYSEARCA", EWL: "NYSEARCA", EWN: "NYSEARCA", IEV: "NYSEARCA",
};

export function getTradingViewSymbol(ticker: string, market: string): string {
  const cfg = DATA_SOURCES.markets[market];
  if (!cfg) return ticker;
  const clean = ticker.replace(".TA", "").replace("^", "");
  return `${cfg.tvExchange}:${clean}`;
}

export function getGoogleFinanceUrl(ticker: string, market: string): string {
  if (market === "il") {
    const clean = ticker.replace(".TA", "");
    return `https://www.google.com/finance/quote/${clean}:TLV`;
  }
  const exchange = GOOGLE_EXCHANGE[ticker] ?? "NYSEARCA";
  return `https://www.google.com/finance/quote/${ticker}:${exchange}`;
}

export function getTradingViewChartUrl(ticker: string, market: string): string {
  const sym = getTradingViewSymbol(ticker, market);
  const params = new URLSearchParams({
    symbol: sym,
    theme: "dark",
    style: "1",
    interval: "D",
    hide_side_toolbar: "0",
    allow_symbol_change: "1",
    calendar: "false",
    hide_volume: "false",
    width: "100%",
    height: "100%",
  });
  return `https://s.tradingview.com/embed-widget/advanced-chart/?${params}`;
}

export function getTradingViewMiniUrl(ticker: string, market: string): string {
  const sym = getTradingViewSymbol(ticker, market);
  const params = new URLSearchParams({
    symbol: sym,
    dateRange: "1M",
    isTransparent: "true",
    colorTheme: "dark",
    width: "100%",
    height: "100%",
  });
  return `https://s.tradingview.com/embed-widget/mini-symbol-overview/?${params}`;
}

export const DATA_SOURCES = {
  defaultProvider: "yahoo" as DataProvider,
  chartProvider: "tradingview" as const,
  portfolioProvider: "ibkr" as const,
  priceProvider: "yahoo" as const,
  markets: {
    us: {
      id: "us",
      label: "US Markets",
      exchange: "NYSE/NASDAQ",
      tvExchange: "AMEX",
      currency: "USD",
      tickers: ["SPY", "VT", "BND", "TLT", "GLD", "VNQ", "EFA", "EEM", "XLK", "XLF", "XLE", "XLV", "IWM", "TIP", "DBC"],
    },
    eu: {
      id: "eu",
      label: "Europe",
      exchange: "Euronext/LSE/XETRA",
      tvExchange: "AMEX",
      currency: "EUR",
      tickers: ["VGK", "FEZ", "EZU", "HEDJ", "EWG", "EWU", "EWQ", "EWI", "EWP", "EWL", "EWN", "IEV"],
    },
    il: {
      id: "il",
      label: "Israel (TASE)",
      exchange: "TASE",
      tvExchange: "TASE",
      currency: "ILS",
      tickers: [],
    },
  } as Record<string, MarketConfig>,
};
