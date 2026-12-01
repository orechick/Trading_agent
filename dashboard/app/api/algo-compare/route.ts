import { NextResponse } from "next/server";
import { fetchHistoricalPrices, rowsToArrays } from "@/lib/market-data";
import { generateSignals } from "@/lib/technical";
import { ALLOCATION_TICKERS } from "@/lib/config";
import { runAlgoPortfolio } from "@/lib/algo-portfolio";
import { CURATED_PAPERS, getStrategyInsights } from "@/lib/research-papers";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    const tickers = [...ALLOCATION_TICKERS];
    const historicalRows = await fetchHistoricalPrices(tickers, "1y");
    const { prices } = rowsToArrays(historicalRows);
    const signals = generateSignals(prices);

    const comparison = runAlgoPortfolio(signals, prices);
    const insights = getStrategyInsights();

    return NextResponse.json({
      ...comparison,
      insights: insights.map((i) => ({
        source: i.source,
        insight: i.insight,
        confidence: i.confidence,
      })),
      papers: CURATED_PAPERS.length,
    });
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}
