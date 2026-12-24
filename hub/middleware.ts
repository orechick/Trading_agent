import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, authConfigured, safeEqual, validSession } from "./lib/auth";

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (pathname === "/api/health" || pathname === "/login") return NextResponse.next();

  // These check their own, much narrower codes: see lib/connector.ts.
  if (pathname === "/api/ingest" || pathname === "/api/ingest/documents" || pathname === "/api/bridge/household") return NextResponse.next();

  if (pathname.startsWith("/api/bridge") || pathname.startsWith("/api/cron")) {
    const token = process.env.BRIDGE_TOKEN;
    const given = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    // X-Hub-Token carries the same BRIDGE_TOKEN for callers whose proxy rewrites the Authorization header.
    const alt = req.headers.get("x-hub-token") ?? "";
    if (token && (safeEqual(given, token) || safeEqual(alt, token))) return NextResponse.next();
    const cron = process.env.CRON_SECRET;
    if (cron && pathname.startsWith("/api/cron") && safeEqual(given, cron)) return NextResponse.next();
  }

  if (!authConfigured()) {
    if (process.env.NODE_ENV !== "production") return NextResponse.next();
    return new NextResponse("HUB_PASSWORD is not configured", { status: 503 });
  }
  if (await validSession(req.cookies.get(SESSION_COOKIE)?.value)) return NextResponse.next();

  if (pathname.startsWith("/api/")) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  return NextResponse.redirect(url);
}
