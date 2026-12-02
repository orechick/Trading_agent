import { NextResponse } from "next/server";
import { fetchHistoricalPrices, rowsToArrays } from "@/lib/market-data";
import { generateSignals } from "@/lib/technical";
import { ALL_TLV_TICKERS, TASE_SECTORS } from "@/lib/tlv-config";
import { runILAlgoPortfolio } from "@/lib/il-algo-portfolio";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    const tickers = [...ALL_TLV_TICKERS];
    const historicalRows = await fetchHistoricalPrices(tickers, "1y");
    const { prices } = rowsToArrays(historicalRows);
    const signals = generateSignals(prices);

    const comparison = runILAlgoPortfolio(signals, prices);

    return NextResponse.json({
      ...comparison,
      market: "TASE",
      currency: "ILS",
      sectors: TASE_SECTORS,
      tickerCount: tickers.length,
    });
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}
