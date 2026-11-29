import { NextResponse } from "next/server";
import { fetchHistoricalPrices, rowsToArrays } from "@/lib/market-data";
import { ALLOCATION_TICKERS, TOTAL_USD } from "@/lib/config";
import { generateMultiTimeframeSignals, backtestMultiTimeframe } from "@/lib/multi-timeframe";
import { generateAlgoIndicators } from "@/lib/algo-indicators";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET() {
  try {
    const tickers = [...ALLOCATION_TICKERS];
    const rows = await fetchHistoricalPrices(tickers, "5y");
    const { prices, dates } = rowsToArrays(rows);

    if (dates.length < 52) {
      return NextResponse.json({ error: "Insufficient data for multi-timeframe analysis" }, { status: 500 });
    }

    const mtfSignals = generateMultiTimeframeSignals(prices);
    const timeframeBacktests = backtestMultiTimeframe(prices, dates, TOTAL_USD);
    const algoIndicators = generateAlgoIndicators(prices);

    return NextResponse.json({
      timestamp: new Date().toISOString(),
      dataPoints: dates.length,
      period: { start: dates[0], end: dates[dates.length - 1] },
      multiTimeframeSignals: mtfSignals,
      timeframeBacktests,
      algoIndicators,
    });
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}
