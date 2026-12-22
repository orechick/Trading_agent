import { NextResponse } from "next/server";
import { backendFetch } from "@/lib/backend";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Transparent proxy to the backend engine API: /api/engine/<path> -> BACKEND_URL/api/<path>. */
async function forward(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const base = process.env.BACKEND_URL;
  if (!base) return NextResponse.json({ error: "No backend configured (BACKEND_URL is not set on the dashboard service)." }, { status: 503 });
  const { path } = await ctx.params;
  const url = `${base.replace(/\/$/, "")}/api/${path.map(encodeURIComponent).join("/")}${new URL(req.url).search}`;
  const hasBody = req.method !== "GET" && req.method !== "DELETE";
  try {
    const body = hasBody ? await req.text() : undefined;
    const res = await backendFetch(url, {
      method: req.method,
      headers: { "Content-Type": "application/json" },
      body: hasBody ? body || "{}" : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(290000),
    });
    const text = await res.text();
    try { return NextResponse.json(JSON.parse(text), { status: res.status }); }
    catch { return NextResponse.json({ error: `Backend returned a non-JSON response (HTTP ${res.status}).` }, { status: res.ok ? 502 : res.status }); }
  } catch (e) {
    return NextResponse.json({ error: `Backend unreachable: ${e instanceof Error ? e.message : String(e)}` }, { status: 503 });
  }
}

export { forward as GET, forward as POST, forward as PUT, forward as PATCH, forward as DELETE };
