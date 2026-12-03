import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
const BACKEND_URL = process.env.BACKEND_URL;

export async function POST(req: Request) {
  if (!BACKEND_URL) return NextResponse.json({ error: "No backend configured" }, { status: 503 });
  try {
    const body = await req.json();
    const res = await fetch(`${BACKEND_URL}/api/optimize`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`Backend ${res.status}`);
    return NextResponse.json(await res.json());
  } catch {
    return NextResponse.json({ error: "Optimization failed" }, { status: 500 });
  }
}

export async function GET() {
  if (!BACKEND_URL) return NextResponse.json({ error: "No backend configured" }, { status: 503 });
  try {
    const res = await fetch(`${BACKEND_URL}/api/optimize/last`, { cache: "no-store" });
    if (!res.ok) throw new Error(`Backend ${res.status}`);
    return NextResponse.json(await res.json());
  } catch {
    return NextResponse.json({ error: "Failed to get last optimization" }, { status: 500 });
  }
}
