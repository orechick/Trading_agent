import { NextResponse } from "next/server";
import { fetchQuote, fetchHistoricalPrices, rowsToArrays } from "@/lib/market-data";
import { generateSignals } from "@/lib/technical";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const ticker = searchParams.get("ticker");
  if (!ticker) return NextResponse.json({ error: "ticker required" }, { status: 400 });

  try {
    const [quote, histRows] = await Promise.all([
      fetchQuote(ticker),
      fetchHistoricalPrices([ticker], "6mo"),
    ]);

    const { prices } = rowsToArrays(histRows);
    const signals = generateSignals(prices);
    const signal = signals.find((s) => s.ticker === ticker);

    const history = prices[ticker] ?? [];
    const high52 = history.length > 0 ? Math.max(...history) : null;
    const low52 = history.length > 0 ? Math.min(...history) : null;
    const avg50 = history.length >= 50 ? history.slice(-50).reduce((s, v) => s + v, 0) / 50 : null;
    const avg200 = history.length >= 200 ? history.slice(-200).reduce((s, v) => s + v, 0) / 200 : null;

    return NextResponse.json({
      ticker,
      price: quote.price,
      changePct: quote.changePct ?? 0,
      volume: quote.volume ?? 0,
      high52,
      low52,
      avg50,
      avg200,
      signal: signal ? {
        trend: signal.trend,
        momentum: signal.momentum,
        signalScore: signal.signalScore,
        rsi: signal.rsi,
        macdHistogram: signal.macdHistogram,
        stochK: signal.stochK,
      } : null,
      sparkline: history.slice(-30),
    });
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}
