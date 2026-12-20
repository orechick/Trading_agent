import { backendFetch } from "@/lib/backend";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const BACKEND_URL = process.env.BACKEND_URL;

// GET /api/ibkr?resource=status|accounts|positions[&accountId=]
export async function GET(req: Request) {
  if (!BACKEND_URL) {
    return NextResponse.json({ live: false, error: "No backend configured" });
  }
  try {
    const url = new URL(req.url);
    const resource = url.searchParams.get("resource") || "status";
    const accountId = url.searchParams.get("accountId") || "";
    const path =
      resource === "positions"
        ? `/api/ibkr/positions${accountId ? `?accountId=${accountId}` : ""}`
        : resource === "accounts"
        ? "/api/ibkr/accounts"
        : "/api/ibkr/status";
    const res = await backendFetch(`${BACKEND_URL}${path}`, { next: { revalidate: 0 } });
    if (!res.ok) throw new Error(`Backend ${res.status}`);
    return NextResponse.json(await res.json());
  } catch {
    return NextResponse.json({ live: false, error: "IBKR fetch failed" });
  }
}

// POST /api/ibkr  { action: "execute"|"confirm"|"cancel", ...payload }
export async function POST(req: Request) {
  if (!BACKEND_URL) {
    return NextResponse.json({ error: "No backend configured" }, { status: 503 });
  }
  try {
    const body = await req.json();
    const { action, ...payload } = body;
    const path =
      action === "confirm" ? "/api/ibkr/confirm" : "/api/ibkr/execute";
    const method = action === "cancel" ? "DELETE" : "POST";
    const target = action === "cancel" ? "/api/ibkr/order" : path;
    const res = await backendFetch(`${BACKEND_URL}${target}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return NextResponse.json(await res.json(), { status: res.status });
  } catch {
    return NextResponse.json({ error: "IBKR action failed" }, { status: 500 });
  }
}
