"use client";

import { useEffect, useRef } from "react";

type WidgetType =
  | "advanced-chart"
  | "technical-analysis"
  | "symbol-overview"
  | "mini-chart";

interface TradingViewWidgetProps {
  symbol: string;
  type?: WidgetType;
  height?: number;
  interval?: string;
}

const SCRIPT_SRC: Record<WidgetType, string> = {
  "advanced-chart":
    "https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js",
  "technical-analysis":
    "https://s3.tradingview.com/external-embedding/embed-widget-technical-analysis.js",
  "symbol-overview":
    "https://s3.tradingview.com/external-embedding/embed-widget-symbol-overview.js",
  "mini-chart":
    "https://s3.tradingview.com/external-embedding/embed-widget-mini-symbol-overview.js",
};

const SYMBOL_MAP: Record<string, string> = {
  SPY: "AMEX:SPY",
  QQQ: "NASDAQ:QQQ",
  AAPL: "NASDAQ:AAPL",
  NVDA: "NASDAQ:NVDA",
  MSFT: "NASDAQ:MSFT",
  GOOGL: "NASDAQ:GOOGL",
  AMZN: "NASDAQ:AMZN",
  TSLA: "NASDAQ:TSLA",
  META: "NASDAQ:META",
  VT: "AMEX:VT",
  GLD: "AMEX:GLD",
  TLT: "NASDAQ:TLT",
  IWM: "AMEX:IWM",
  TA35: "TASE:TA35",
  "TA-35": "TASE:TA35",
  TA125: "TASE:TA125",
  "TA-125": "TASE:TA125",
};

function resolveSymbol(raw: string): string {
  const s = raw.trim().toUpperCase();
  if (s.includes(":")) return s;
  if (SYMBOL_MAP[s]) return SYMBOL_MAP[s];
  return s;
}

function buildConfig(
  type: WidgetType,
  symbol: string,
  height: number,
  interval: string,
): Record<string, unknown> {
  const tvSymbol = resolveSymbol(symbol);
  const base = { colorTheme: "dark", isTransparent: true, locale: "en" };

  switch (type) {
    case "advanced-chart":
      return {
        ...base,
        symbol: tvSymbol,
        interval,
        autosize: true,
        timezone: "Etc/UTC",
        style: "1",
        allow_symbol_change: true,
        hide_side_toolbar: false,
        withdateranges: true,
        support_host: "https://www.tradingview.com",
      };
    case "technical-analysis":
      return {
        ...base,
        symbol: tvSymbol,
        interval: "1D",
        width: "100%",
        height,
        showIntervalTabs: true,
        displayMode: "single",
      };
    case "symbol-overview":
      return {
        ...base,
        symbols: [[tvSymbol, `${tvSymbol}|1D`]],
        chartOnly: false,
        width: "100%",
        height,
        showVolume: false,
        lineWidth: 2,
        fontSize: "10",
      };
    case "mini-chart":
      return {
        ...base,
        symbol: tvSymbol,
        width: "100%",
        height,
        dateRange: "3M",
        trendLineColor: "rgba(99,102,241,1)",
        underLineColor: "rgba(99,102,241,0.12)",
      };
  }
}

export default function TradingViewWidget({
  symbol,
  type = "advanced-chart",
  height = 400,
  interval = "D",
}: TradingViewWidgetProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // Clear any prior widget (handles symbol/type change and strict-mode double run)
    container.innerHTML = "";

    const widgetHost = document.createElement("div");
    widgetHost.className = "tradingview-widget-container__widget";
    widgetHost.style.height = type === "advanced-chart" ? "100%" : `${height}px`;
    widgetHost.style.width = "100%";
    container.appendChild(widgetHost);

    const script = document.createElement("script");
    script.src = SCRIPT_SRC[type];
    script.type = "text/javascript";
    script.async = true;
    script.innerHTML = JSON.stringify(
      buildConfig(type, symbol, height, interval),
    );
    container.appendChild(script);

    return () => {
      container.innerHTML = "";
    };
  }, [symbol, type, height, interval]);

  return (
    <div
      ref={containerRef}
      className="tradingview-widget-container"
      style={{
        height: type === "advanced-chart" ? height : "auto",
        width: "100%",
      }}
    />
  );
}
