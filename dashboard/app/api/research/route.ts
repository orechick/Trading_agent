import { backendFetch } from "@/lib/backend";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
const BACKEND_URL = process.env.BACKEND_URL;

export async function GET(req: Request) {
  if (!BACKEND_URL) return NextResponse.json({ items: [], error: "No backend configured" });
  try {
    const url = new URL(req.url);
    const category = url.searchParams.get("category") || "";
    const query = url.searchParams.get("q") || "";
    const params = new URLSearchParams();
    if (category) params.set("category", category);
    if (query) params.set("q", query);
    const qs = params.toString() ? `?${params}` : "";
    const res = await backendFetch(`${BACKEND_URL}/api/research${qs}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`Backend ${res.status}`);
    return NextResponse.json(await res.json());
  } catch {
    return NextResponse.json({ items: [], error: "Research fetch failed" });
  }
}
