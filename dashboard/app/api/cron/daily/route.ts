import { NextResponse } from "next/server";
import { fetchAllQuotes, fetchFxRate, fetchHistoricalPrices, rowsToArrays } from "@/lib/market-data";
import { buildPortfolioPlan, generateTradeOrders } from "@/lib/portfolio";
import { compareStrategies } from "@/lib/backtest";
import { generateSignals } from "@/lib/technical";
import { computeCurrencyStrategy } from "@/lib/currency";
import { ALLOCATION_TICKERS, TOTAL_ILS } from "@/lib/config";
import type { RiskTier } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const authHeader = request.headers.get("authorization");
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const tickers = [...ALLOCATION_TICKERS];
    const [quotes, fxRate, historicalRows] = await Promise.all([
      fetchAllQuotes(tickers),
      fetchFxRate(),
      fetchHistoricalPrices(tickers, "5y"),
    ]);

    const prices: Record<string, number> = {};
    for (const [ticker, q] of Object.entries(quotes)) {
      prices[ticker] = q.price;
    }
    const historical = rowsToArrays(historicalRows);

    const totalUsd = TOTAL_ILS / fxRate;
    const tiers: RiskTier[] = ["conservative", "moderate", "aggressive"];
    const analyses = [];

    for (const tier of tiers) {
      const plan = buildPortfolioPlan(tier, totalUsd, prices);
      const orders = generateTradeOrders(plan);
      analyses.push({ tier, plan, orders });
    }

    const backtestResults = compareStrategies(
      historical.prices,
      historical.dates,
      totalUsd,
    );

    const signals = generateSignals(historical.prices);
    const currency = computeCurrencyStrategy(TOTAL_ILS, fxRate);

    const dailyReport = {
      timestamp: new Date().toISOString(),
      fxRate,
      totalUsd,
      quotes,
      analyses,
      backtestResults,
      signals,
      currency,
    };

    // Log the daily report (Vercel will capture this in logs)
    console.log("DAILY_ANALYSIS:", JSON.stringify({
      date: new Date().toISOString().slice(0, 10),
      fxRate,
      bestTier: backtestResults.reduce((best, r) =>
        r.metrics.sharpeRatio > best.metrics.sharpeRatio ? r : best
      ).tier,
      signalsSummary: signals.map(s => `${s.ticker}:${s.trend}`).join(","),
    }));

    return NextResponse.json(dailyReport);
  } catch (error) {
    console.error("Daily cron failed:", error);
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}
