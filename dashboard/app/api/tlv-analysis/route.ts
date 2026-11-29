import { NextResponse } from "next/server";
import { fetchAllQuotes, fetchFxRate, fetchHistoricalPrices, rowsToArrays } from "@/lib/market-data";
import { ALL_TLV_TICKERS, getTlvFallbackPrice } from "@/lib/tlv-config";
import { buildTlvPortfolioPlan, generateTlvTradeOrders } from "@/lib/tlv-portfolio";
import { generateSignals } from "@/lib/technical";
import { generateAlgoIndicators } from "@/lib/algo-indicators";
import { TOTAL_ILS } from "@/lib/config";
import type { RiskTier } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const tier = (searchParams.get("tier") ?? "moderate") as RiskTier;
  const ilsAllocationPct = parseFloat(searchParams.get("ilsPct") ?? "30") / 100;

  try {
    const [tlvQuotes, fxRate, historicalRows] = await Promise.all([
      fetchAllQuotes(ALL_TLV_TICKERS),
      fetchFxRate(),
      fetchHistoricalPrices(ALL_TLV_TICKERS, "1y"),
    ]);

    // Use fallback prices for any that failed
    const prices: Record<string, number> = {};
    for (const ticker of ALL_TLV_TICKERS) {
      const q = tlvQuotes[ticker];
      prices[ticker] = q && q.price > 0 ? q.price : getTlvFallbackPrice(ticker);
    }

    const ilsCapital = TOTAL_ILS * ilsAllocationPct;
    const plan = buildTlvPortfolioPlan(tier, ilsCapital, prices);
    const orders = generateTlvTradeOrders(plan);

    const { prices: priceArrays } = rowsToArrays(historicalRows);
    const signals = generateSignals(priceArrays);
    const algoIndicators = generateAlgoIndicators(priceArrays);

    return NextResponse.json({
      timestamp: new Date().toISOString(),
      riskTier: tier,
      fxRate,
      ilsAllocationPct: ilsAllocationPct * 100,
      ilsCapital,
      plan,
      orders,
      signals,
      algoIndicators,
      quotes: tlvQuotes,
    });
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}
