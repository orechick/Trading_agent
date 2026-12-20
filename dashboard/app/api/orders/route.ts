import { backendFetch } from "@/lib/backend";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
const BACKEND_URL = process.env.BACKEND_URL;

export async function POST(req: Request) {
  if (!BACKEND_URL) return NextResponse.json({ error: "No backend configured" }, { status: 503 });
  try {
    const url = new URL(req.url);
    const action = url.searchParams.get("action") || "plan";
    const body = await req.json();
    const endpoint = action === "approve" ? "/api/orders/approve"
      : action === "reject" ? "/api/orders/reject"
      : action === "send" ? "/api/orders/send"
      : action === "filled" ? "/api/orders/filled"
      : "/api/orders/plan";
    const res = await backendFetch(`${BACKEND_URL}${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`Backend ${res.status}`);
    return NextResponse.json(await res.json());
  } catch {
    return NextResponse.json({ error: "Order action failed" }, { status: 500 });
  }
}

export async function GET(req: Request) {
  if (!BACKEND_URL) return NextResponse.json({ error: "No backend configured" }, { status: 503 });
  try {
    const url = new URL(req.url);
    const planId = url.searchParams.get("planId");
    const type = url.searchParams.get("type") || "plans";
    const endpoint = planId ? `/api/orders/plan/${planId}`
      : type === "history" ? "/api/orders/history"
      : type === "approved" && url.searchParams.get("id") ? `/api/orders/approved/${url.searchParams.get("id")}`
      : "/api/orders/plans";
    const res = await backendFetch(`${BACKEND_URL}${endpoint}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`Backend ${res.status}`);
    return NextResponse.json(await res.json());
  } catch {
    return NextResponse.json({ error: "Failed to fetch orders" }, { status: 500 });
  }
}
