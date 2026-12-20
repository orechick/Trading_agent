import { backendFetch } from "@/lib/backend";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const BACKEND_URL = process.env.BACKEND_URL;

export async function GET() {
  if (!BACKEND_URL) {
    return NextResponse.json({
      sentiment: "neutral",
      triggeredCount: 0,
      buySignals: [],
      sellSignals: [],
      topHeadlines: [],
      recommendation: "Connect backend for live market summary.",
    });
  }
  try {
    const res = await backendFetch(`${BACKEND_URL}/api/summary`, { next: { revalidate: 0 } });
    if (!res.ok) throw new Error(`Backend ${res.status}`);
    return NextResponse.json(await res.json());
  } catch {
    return NextResponse.json({
      sentiment: "neutral",
      triggeredCount: 0,
      recommendation: "Backend unreachable.",
    });
  }
}
