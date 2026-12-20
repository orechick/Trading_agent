import { backendFetch } from "@/lib/backend";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const BACKEND_URL = process.env.BACKEND_URL;

export async function GET() {
  if (!BACKEND_URL) {
    return NextResponse.json({ alerts: [], error: "No backend configured" });
  }
  try {
    const res = await backendFetch(`${BACKEND_URL}/api/alerts`, { next: { revalidate: 0 } });
    if (!res.ok) throw new Error(`Backend ${res.status}`);
    return NextResponse.json(await res.json());
  } catch {
    return NextResponse.json({ alerts: [], error: "Alerts fetch failed" });
  }
}
