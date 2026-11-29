import { NextResponse } from "next/server";
import { fetchAllQuotes, fetchFxRate } from "@/lib/market-data";
import { ALLOCATION_TICKERS } from "@/lib/config";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [quotes, fxRate] = await Promise.all([
      fetchAllQuotes([...ALLOCATION_TICKERS]),
      fetchFxRate(),
    ]);

    return NextResponse.json({
      timestamp: new Date().toISOString(),
      fxRate,
      quotes,
    });
  } catch (error) {
    return NextResponse.json(
      { error: String(error) },
      { status: 500 },
    );
  }
}
