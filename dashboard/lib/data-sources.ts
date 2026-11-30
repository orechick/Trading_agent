export type DataProvider = "yahoo" | "tradingview" | "google" | "ibkr";

export interface DataSourceConfig {
  defaultProvider: DataProvider;
  chartProvider: "tradingview";
  portfolioProvider: "ibkr";
  priceProvider: "yahoo";
  embeds: {
    tradingview: {
      widgetUrl: "https://s.tradingview.com/widgetembed/";
      miniChartUrl: "https://s.tradingview.com/embed-widget/mini-symbol-overview/";
      advancedChartUrl: "https://s.tradingview.com/embed-widget/advanced-chart/";
      screenerUrl: "https://s.tradingview.com/embed-widget/screener/";
      tickerTapeUrl: "https://s.tradingview.com/embed-widget/ticker-tape/";
    };
    googleFinance: {
      baseUrl: "https://www.google.com/finance/quote/";
    };
  };
  markets: Record<string, MarketConfig>;
}

export interface MarketConfig {
  id: string;
  label: string;
  exchange: string;
  tvExchange: string; // TradingView exchange prefix
  googleSuffix: string; // Google Finance suffix
  currency: string;
  tickers: string[];
}

export function getTradingViewSymbol(ticker: string, market: string): string {
  const cfg = DATA_SOURCES.markets[market];
  if (!cfg) return ticker;
  const clean = ticker.replace(".TA", "").replace("^", "");
  return `${cfg.tvExchange}:${clean}`;
}

export function getGoogleFinanceUrl(ticker: string, market: string): string {
  const cfg = DATA_SOURCES.markets[market];
  if (!cfg) return `https://www.google.com/finance/quote/${ticker}`;
  const clean = ticker.replace("^", "");
  return `https://www.google.com/finance/quote/${clean}${cfg.googleSuffix}`;
}

export function getTradingViewChartUrl(ticker: string, market: string): string {
  const sym = getTradingViewSymbol(ticker, market);
  return `https://s.tradingview.com/embed-widget/advanced-chart/?symbol=${encodeURIComponent(sym)}&theme=dark&style=1&interval=D&hide_side_toolbar=0&allow_symbol_change=1&calendar=false&hide_volume=false&width=100%25&height=100%25`;
}

export function getTradingViewMiniUrl(ticker: string, market: string): string {
  const sym = getTradingViewSymbol(ticker, market);
  return `https://s.tradingview.com/embed-widget/mini-symbol-overview/?symbol=${encodeURIComponent(sym)}&dateRange=1M&isTransparent=true&colorTheme=dark&width=100%25&height=100%25`;
}

export const DATA_SOURCES: DataSourceConfig = {
  defaultProvider: "yahoo",
  chartProvider: "tradingview",
  portfolioProvider: "ibkr",
  priceProvider: "yahoo",
  embeds: {
    tradingview: {
      widgetUrl: "https://s.tradingview.com/widgetembed/",
      miniChartUrl: "https://s.tradingview.com/embed-widget/mini-symbol-overview/",
      advancedChartUrl: "https://s.tradingview.com/embed-widget/advanced-chart/",
      screenerUrl: "https://s.tradingview.com/embed-widget/screener/",
      tickerTapeUrl: "https://s.tradingview.com/embed-widget/ticker-tape/",
    },
    googleFinance: {
      baseUrl: "https://www.google.com/finance/quote/",
    },
  },
  markets: {
    us: {
      id: "us",
      label: "US Markets",
      exchange: "NYSE/NASDAQ",
      tvExchange: "AMEX",
      googleSuffix: ":NYSE",
      currency: "USD",
      tickers: ["SPY", "VT", "BND", "TLT", "GLD", "VNQ", "EFA", "EEM", "XLK", "XLF", "XLE", "XLV", "IWM", "TIP", "DBC"],
    },
    eu: {
      id: "eu",
      label: "Europe",
      exchange: "Euronext/LSE/XETRA",
      tvExchange: "AMEX",
      googleSuffix: ":NYSE",
      currency: "EUR",
      tickers: ["VGK", "FEZ", "EZU", "HEDJ", "EWG", "EWU", "EWQ", "EWI", "EWP", "EWL", "EWN", "IEV"],
    },
    il: {
      id: "il",
      label: "Israel (TASE)",
      exchange: "TASE",
      tvExchange: "TASE",
      googleSuffix: ":TLV",
      currency: "ILS",
      tickers: [],
    },
  },
};
