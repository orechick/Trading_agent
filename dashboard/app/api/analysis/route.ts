import { NextResponse } from "next/server";
import { fetchAllQuotes, fetchFxRate, fetchHistoricalPrices, rowsToArrays } from "@/lib/market-data";
import { buildPortfolioPlan, generateTradeOrders } from "@/lib/portfolio";
import { generateSignals } from "@/lib/technical";
import { computeCurrencyStrategy, computeLoanOptimization } from "@/lib/currency";
import { ALLOCATION_TICKERS, TOTAL_ILS } from "@/lib/config";
import type { RiskTier } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const tier = (searchParams.get("tier") ?? "moderate") as RiskTier;

  try {
    const [quotes, fxRate, historicalRows] = await Promise.all([
      fetchAllQuotes([...ALLOCATION_TICKERS]),
      fetchFxRate(),
      fetchHistoricalPrices([...ALLOCATION_TICKERS], "1y"),
    ]);

    const prices: Record<string, number> = {};
    for (const [ticker, q] of Object.entries(quotes)) {
      prices[ticker] = q.price;
    }
    const { prices: priceArrays } = rowsToArrays(historicalRows);

    const totalUsd = TOTAL_ILS / fxRate;
    const plan = buildPortfolioPlan(tier, totalUsd, prices);
    const orders = generateTradeOrders(plan);
    const signals = generateSignals(priceArrays);
    const currency = computeCurrencyStrategy(TOTAL_ILS, fxRate);
    const loan = computeLoanOptimization(-5847.04, -453.65, fxRate);

    return NextResponse.json({
      timestamp: new Date().toISOString(),
      riskTier: tier,
      fxRate,
      totalUsd,
      quotes,
      portfolio: plan,
      orders,
      signals,
      currency,
      loan,
    });
  } catch (error) {
    return NextResponse.json(
      { error: String(error) },
      { status: 500 },
    );
  }
}
