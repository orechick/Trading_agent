import { NextResponse } from "next/server";
import { authEnabled, passwordMatches, SESSION_COOKIE, sessionToken } from "@/lib/session";

export const dynamic = "force-dynamic";

const attempts = new Map<string, { n: number; reset: number }>();
const MAX_ATTEMPTS = 8, WINDOW = 10 * 60 * 1000;

export async function POST(req: Request) {
  if (!authEnabled()) return NextResponse.json({ ok: true, enabled: false });
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
  const now = Date.now();
  let a = attempts.get(ip);
  if (!a || a.reset <= now) { a = { n: 0, reset: now + WINDOW }; attempts.set(ip, a); }
  if (a.n >= MAX_ATTEMPTS) return NextResponse.json({ error: "Too many attempts. Try again in a few minutes." }, { status: 429 });
  let password = "";
  try { password = String((await req.json())?.password ?? ""); } catch { /* empty body */ }
  if (!password || !(await passwordMatches(password))) { a.n++; return NextResponse.json({ error: "Wrong password." }, { status: 401 }); }
  attempts.delete(ip);
  const res = NextResponse.json({ ok: true, enabled: true });
  res.cookies.set(SESSION_COOKIE, await sessionToken(), { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 30 * 24 * 3600 });
  return res;
}
