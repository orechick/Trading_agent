import { NextResponse, type NextRequest } from "next/server";
import { authEnabled, sameString, SESSION_COOKIE, sessionToken } from "./lib/session";

/** Everything except the login page and its API needs a valid session once a password is configured. */
export async function middleware(req: NextRequest) {
  if (!authEnabled()) return NextResponse.next();
  const { pathname } = req.nextUrl;
  if (pathname === "/login" || pathname.startsWith("/api/auth/")) return NextResponse.next();
  const cookie = req.cookies.get(SESSION_COOKIE)?.value ?? "";
  if (cookie && sameString(cookie, await sessionToken())) return NextResponse.next();
  if (pathname.startsWith("/api/")) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const url = req.nextUrl.clone();
  url.pathname = "/login"; url.search = "";
  return NextResponse.redirect(url);
}

export const config = { runtime: "nodejs", matcher: ["/((?!_next/static|_next/image|favicon.ico|sw\\.js|.*\\.(?:png|jpg|svg|ico|webmanifest)$).*)"] };
