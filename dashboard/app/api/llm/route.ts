import { backendFetch } from "@/lib/backend";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
const BACKEND_URL = process.env.BACKEND_URL;

export async function POST(req: Request) {
  if (!BACKEND_URL) return NextResponse.json({ error: "No backend configured" }, { status: 503 });
  try {
    const url = new URL(req.url);
    const action = url.searchParams.get("action") || "analyze";
    const body = await req.json();
    const endpoint = action === "insight" ? "/api/llm/insight" : "/api/llm/analyze";
    const res = await backendFetch(`${BACKEND_URL}${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`Backend ${res.status}`);
    return NextResponse.json(await res.json());
  } catch {
    return NextResponse.json({ error: "LLM analysis failed" }, { status: 500 });
  }
}

export async function GET(req: Request) {
  if (!BACKEND_URL) return NextResponse.json({ analyses: [], error: "No backend configured" });
  try {
    const url = new URL(req.url);
    const limit = url.searchParams.get("limit") || "20";
    const res = await backendFetch(`${BACKEND_URL}/api/llm/history?limit=${limit}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`Backend ${res.status}`);
    return NextResponse.json(await res.json());
  } catch {
    return NextResponse.json({ analyses: [], error: "Failed to fetch LLM history" });
  }
}
