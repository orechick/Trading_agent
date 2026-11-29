import { NextResponse } from "next/server";
import { fetchHistoricalPrices, rowsToArrays } from "@/lib/market-data";
import { compareStrategies } from "@/lib/backtest";
import { ALLOCATION_TICKERS, TOTAL_USD } from "@/lib/config";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET() {
  try {
    const rows = await fetchHistoricalPrices(
      [...ALLOCATION_TICKERS],
      "5y",
    );
    const { prices, dates } = rowsToArrays(rows);

    if (dates.length < 10) {
      return NextResponse.json({ error: "Insufficient historical data" }, { status: 500 });
    }

    const results = compareStrategies(prices, dates, TOTAL_USD);

    return NextResponse.json({
      timestamp: new Date().toISOString(),
      period: { start: dates[0], end: dates[dates.length - 1] },
      dataPoints: dates.length,
      results,
    });
  } catch (error) {
    return NextResponse.json(
      { error: String(error) },
      { status: 500 },
    );
  }
}
