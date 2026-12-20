import { backendFetch } from "@/lib/backend";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const BACKEND_URL = process.env.BACKEND_URL;

export async function GET(req: Request) {
  if (!BACKEND_URL) {
    return NextResponse.json({ answer: "", sources: [], searchQueries: [], configured: false, error: "No backend configured" });
  }
  try {
    const url = new URL(req.url);
    const q = url.searchParams.get("q") || "";
    const ticker = url.searchParams.get("ticker") || "";
    const backendUrl = ticker
      ? `${BACKEND_URL}/api/google-finance/ticker/${encodeURIComponent(ticker)}`
      : `${BACKEND_URL}/api/google-finance?q=${encodeURIComponent(q)}`;
    const res = await backendFetch(backendUrl, { next: { revalidate: 0 } });
    if (!res.ok) throw new Error(`Backend ${res.status}`);
    const data = await res.json();
    return NextResponse.json(data);
  } catch {
    return NextResponse.json({ answer: "", sources: [], searchQueries: [], configured: false, error: "Google Finance fetch failed" });
  }
}
