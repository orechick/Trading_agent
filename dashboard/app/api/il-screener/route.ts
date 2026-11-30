import { NextResponse } from "next/server";
import { fetchAllQuotes, fetchHistoricalPrices, rowsToArrays } from "@/lib/market-data";
import { generateSignals } from "@/lib/technical";
import { ALL_TLV_TICKERS, getTlvTickerInfo } from "@/lib/tlv-config";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

interface ScreenerResult {
  ticker: string;
  name: string;
  type: string;
  price: number;
  changePct: number;
  volume: number;
  signalScore: number;
  trend: string;
  rsi: number;
  recommendation: string;
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const sortBy = searchParams.get("sort") ?? "score";
  const filter = searchParams.get("filter") ?? "all";

  try {
    const tickers = [...ALL_TLV_TICKERS];
    const [quotes, historicalRows] = await Promise.all([
      fetchAllQuotes(tickers),
      fetchHistoricalPrices(tickers, "6mo"),
    ]);

    const { prices } = rowsToArrays(historicalRows);
    const signals = generateSignals(prices);
    const signalMap = new Map(signals.map((s) => [s.ticker, s]));

    const results: ScreenerResult[] = tickers
      .map((ticker) => {
        const q = quotes[ticker];
        const s = signalMap.get(ticker);
        const info = getTlvTickerInfo(ticker);
        if (!q) return null;

        const score = s?.signalScore ?? 0;
        let recommendation = "HOLD";
        if (score > 0.2) recommendation = "STRONG BUY";
        else if (score > 0.1) recommendation = "BUY";
        else if (score < -0.2) recommendation = "STRONG SELL";
        else if (score < -0.1) recommendation = "SELL";

        return {
          ticker,
          name: info?.name ?? ticker,
          type: info?.type ?? "unknown",
          price: q.price,
          changePct: q.changePct ?? 0,
          volume: q.volume ?? 0,
          signalScore: score,
          trend: s?.trend ?? "neutral",
          rsi: s?.rsi ?? 50,
          recommendation,
        };
      })
      .filter(Boolean) as ScreenerResult[];

    let filtered = results;
    if (filter === "etf") filtered = results.filter((r) => r.type.includes("etf"));
    else if (filter === "stock") filtered = results.filter((r) => r.type === "stock");
    else if (filter === "bond") filtered = results.filter((r) => r.type === "bond");
    else if (filter === "bullish") filtered = results.filter((r) => r.signalScore > 0.1);
    else if (filter === "bearish") filtered = results.filter((r) => r.signalScore < -0.1);
    else if (filter === "oversold") filtered = results.filter((r) => r.rsi < 30);
    else if (filter === "overbought") filtered = results.filter((r) => r.rsi > 70);

    if (sortBy === "score") filtered.sort((a, b) => b.signalScore - a.signalScore);
    else if (sortBy === "change") filtered.sort((a, b) => b.changePct - a.changePct);
    else if (sortBy === "rsi") filtered.sort((a, b) => a.rsi - b.rsi);
    else if (sortBy === "volume") filtered.sort((a, b) => b.volume - a.volume);

    const summary = {
      total: results.length,
      bullish: results.filter((r) => r.trend === "bullish").length,
      bearish: results.filter((r) => r.trend === "bearish").length,
      neutral: results.filter((r) => r.trend === "neutral").length,
      avgScore: results.length > 0
        ? results.reduce((s, r) => s + r.signalScore, 0) / results.length
        : 0,
    };

    return NextResponse.json({ results: filtered, summary, timestamp: new Date().toISOString() });
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}
