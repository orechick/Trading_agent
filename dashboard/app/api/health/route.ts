import { backendFetch } from "@/lib/backend";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const BACKEND_URL = process.env.BACKEND_URL;

export async function GET() {
  if (!BACKEND_URL) {
    return NextResponse.json(
      { status: "unconfigured", services: {}, error: "No backend configured" },
      { status: 200 },
    );
  }
  try {
    const res = await backendFetch(`${BACKEND_URL}/api/health`, { next: { revalidate: 0 } });
    if (!res.ok) throw new Error(`Backend ${res.status}`);
    return NextResponse.json(await res.json());
  } catch {
    return NextResponse.json(
      { status: "unreachable", services: {}, error: "Backend health fetch failed" },
      { status: 200 },
    );
  }
}
