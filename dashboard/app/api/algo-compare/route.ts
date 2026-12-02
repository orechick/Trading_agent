import { NextResponse } from "next/server";
import { fetchHistoricalPrices, rowsToArrays } from "@/lib/market-data";
import { generateSignals } from "@/lib/technical";
import { ALLOCATION_TICKERS } from "@/lib/config";
import { runAlgoPortfolio } from "@/lib/algo-portfolio";
import { CURATED_PAPERS, getStrategyInsights } from "@/lib/research-papers";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const BACKEND_URL = process.env.BACKEND_URL;

export async function GET() {
  try {
    if (BACKEND_URL) {
      try {
        const res = await fetch(`${BACKEND_URL}/api/algo/us`, { next: { revalidate: 0 } });
        if (res.ok) {
          const data = await res.json();
          const insights = getStrategyInsights();
          return NextResponse.json({
            strategies: data.strategies ?? [],
            signals: data.signals ?? {},
            insights: insights.map((i) => ({ source: i.source, insight: i.insight, confidence: i.confidence })),
            papers: CURATED_PAPERS.length,
            source: "backend",
          });
        }
      } catch {}
    }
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
