import { NextResponse } from "next/server";
import {
  fetchAllQuotes,
  fetchFxRate,
  fetchHistoricalPrices,
  rowsToArrays,
} from "@/lib/market-data";
import { generateSignals } from "@/lib/technical";
import { ALLOCATION_TICKERS } from "@/lib/config";
import { EU_TICKERS, EU_INDICES, EU_TICKER_INFO, isMarketOpen } from "@/lib/eu-config";
import { ALL_TLV_TICKERS, getTlvTickerInfo } from "@/lib/tlv-config";
import type { RiskTier, TechnicalSignal } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type MarketId = "us" | "eu" | "il";

interface MarketSummary {
  market: MarketId;
  label: string;
  isOpen: boolean;
  tickerCount: number;
  signals: TechnicalSignal[];
  topPicks: TechnicalSignal[];
  bottomPicks: TechnicalSignal[];
  marketSentiment: "bullish" | "bearish" | "neutral";
  avgScore: number;
}

function pickTickers(market: MarketId): string[] {
  switch (market) {
    case "us":
      return [...ALLOCATION_TICKERS];
    case "eu":
      return [...EU_TICKERS, ...EU_INDICES.map((i) => i.symbol)];
    case "il":
      return [...ALL_TLV_TICKERS];
  }
}

function marketLabel(m: MarketId): string {
  return { us: "US (NYSE/NASDAQ)", eu: "Europe (Euronext/LSE/XETRA)", il: "Israel (TASE)" }[m];
}

function marketOpenKey(m: MarketId): string {
  return { us: "US", eu: "EU", il: "TASE" }[m];
}

function summarise(
  market: MarketId,
  signals: TechnicalSignal[],
): MarketSummary {
  const sorted = [...signals].sort((a, b) => b.signalScore - a.signalScore);
  const topPicks = sorted.slice(0, 3);
  const bottomPicks = sorted.slice(-3).reverse();
  const avg =
    signals.length > 0
      ? signals.reduce((s, x) => s + x.signalScore, 0) / signals.length
      : 0;
  const sentiment: "bullish" | "bearish" | "neutral" =
    avg > 0.15 ? "bullish" : avg < -0.15 ? "bearish" : "neutral";

  return {
    market,
    label: marketLabel(market),
    isOpen: isMarketOpen(marketOpenKey(market) as any),
    tickerCount: signals.length,
    signals,
    topPicks,
    bottomPicks,
    marketSentiment: sentiment,
    avgScore: Math.round(avg * 1000) / 1000,
  };
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const tier = (searchParams.get("tier") ?? "moderate") as RiskTier;
  const marketsParam = searchParams.get("markets") ?? "us,eu,il";
  const requested = marketsParam.split(",").map((m) => m.trim()) as MarketId[];

  const marketSummaries: MarketSummary[] = [];
  const errors: Record<string, string> = {};
  const fxRates: Record<string, number> = {};

  try {
    const [usdIls, eurUsd] = await Promise.all([
      fetchFxRate("USDILS=X"),
      fetchFxRate("EURUSD=X"),
    ]);
    fxRates["USD/ILS"] = usdIls;
    fxRates["EUR/USD"] = eurUsd;
    fxRates["EUR/ILS"] = usdIls * eurUsd;
  } catch {
    fxRates["USD/ILS"] = 3.33;
    fxRates["EUR/USD"] = 1.08;
    fxRates["EUR/ILS"] = 3.60;
  }

  const work = requested.map(async (market) => {
    try {
      const tickers = pickTickers(market);
      const historicalRows = await fetchHistoricalPrices(tickers, "1y");
      const { prices } = rowsToArrays(historicalRows);
      const signals = generateSignals(prices);
      return { market, summary: summarise(market, signals) };
    } catch (err) {
      errors[market] = String(err);
      return { market, summary: null };
    }
  });

  const results = await Promise.allSettled(work);
  for (const r of results) {
    if (r.status === "fulfilled" && r.value.summary) {
      marketSummaries.push(r.value.summary);
    }
  }

  const globalSignals = marketSummaries.flatMap((m) => m.signals);
  const bullish = globalSignals.filter((s) => s.signalScore > 0.15).length;
  const bearish = globalSignals.filter((s) => s.signalScore < -0.15).length;
  const neutral = globalSignals.length - bullish - bearish;

  const recommendations: string[] = [];
  for (const ms of marketSummaries) {
    if (ms.marketSentiment === "bullish") {
      recommendations.push(
        `${ms.label}: Bullish momentum — consider ${ms.topPicks.map((t) => t.ticker).join(", ")}`,
      );
    } else if (ms.marketSentiment === "bearish") {
      recommendations.push(
        `${ms.label}: Bearish pressure — caution on ${ms.bottomPicks.map((t) => t.ticker).join(", ")}`,
      );
    } else {
      recommendations.push(`${ms.label}: Mixed signals — hold current positions`);
    }
  }

  return NextResponse.json({
    timestamp: new Date().toISOString(),
    tier,
    fxRates,
    marketSummaries,
    globalSignalCount: { total: globalSignals.length, bullish, bearish, neutral },
    recommendations,
    errors: Object.keys(errors).length > 0 ? errors : undefined,
  });
}
