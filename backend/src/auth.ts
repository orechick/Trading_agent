/**
 * API protection. When API_TOKEN is set, every /api route needs it (x-api-key or Bearer),
 * except the health probe and the ingest endpoint, which has its own token. A small
 * in-memory rate limiter runs regardless, with a tighter budget for expensive calls.
 */
import { timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

const OPEN = new Set(["/api/health", "/api/data/ingest"]);
const HEAVY = /^\/api\/(optimize$|portfolios\/\d+\/overview|scenarios\/run|backtest\/run|cycle\/run|signals\/collect|strategies\/propose|llm\/|google-finance|data\/refresh|sql$)/;

function same(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
export const authEnabled = () => !!process.env.API_TOKEN;

export function requireApiToken(req: Request, res: Response, next: NextFunction) {
  const token = process.env.API_TOKEN;
  if (!token || !req.path.startsWith("/api/") || OPEN.has(req.path) || req.method === "OPTIONS") return next();
  const given = req.get("x-api-key") ?? (req.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (given && same(given, token)) return next();
  res.status(401).json({ error: "Unauthorized: this API needs a valid key." });
}

interface Bucket { count: number; heavy: number; reset: number }
const buckets = new Map<string, Bucket>();
const WINDOW = 60_000;

export function rateLimit(req: Request, res: Response, next: NextFunction) {
  if (!req.path.startsWith("/api/") || req.path === "/api/health") return next();
  const max = Number(process.env.RATE_LIMIT_PER_MIN) || 240, maxHeavy = Number(process.env.RATE_LIMIT_HEAVY_PER_MIN) || 20;
  const ip = (req.get("x-forwarded-for") ?? "").split(",")[0].trim() || req.ip || "unknown";
  const now = Date.now();
  let b = buckets.get(ip);
  if (!b || b.reset <= now) { b = { count: 0, heavy: 0, reset: now + WINDOW }; buckets.set(ip, b); }
  b.count++;
  const heavy = req.method !== "GET" && HEAVY.test(req.path) ? ++b.heavy > maxHeavy : false;
  if (b.count > max || heavy) {
    res.setHeader("Retry-After", String(Math.ceil((b.reset - now) / 1000)));
    return res.status(429).json({ error: "Too many requests. Try again in a minute." });
  }
  if (buckets.size > 5000) for (const [k, v] of buckets) if (v.reset <= now) buckets.delete(k);
  next();
}
