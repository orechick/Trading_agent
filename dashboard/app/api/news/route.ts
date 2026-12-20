import { backendFetch } from "@/lib/backend";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const BACKEND_URL = process.env.BACKEND_URL;

export async function GET(req: Request) {
  if (!BACKEND_URL) {
    return NextResponse.json({ items: [], error: "No backend configured" });
  }
  try {
    const url = new URL(req.url);
    const category = url.searchParams.get("category") || "";
    const backendUrl = category
      ? `${BACKEND_URL}/api/news?category=${category}`
      : `${BACKEND_URL}/api/news`;
    const res = await backendFetch(backendUrl, { next: { revalidate: 0 } });
    if (!res.ok) throw new Error(`Backend ${res.status}`);
    const data = await res.json();
    return NextResponse.json(data);
  } catch {
    return NextResponse.json({ items: [], error: "News fetch failed" });
  }
}
