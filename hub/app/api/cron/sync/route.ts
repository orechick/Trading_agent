import { syncIfStale, syncRiseup, lastSync } from "@/lib/sync";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: Request) {
  const months = Math.min(36, Math.max(1, Number(new URL(req.url).searchParams.get("months")) || 3));
  const result = await syncRiseup(months);
  return Response.json(result, { status: result.ok ? 200 : 502 });
}

/** Scheduled trigger (Vercel Cron sends GET): backfills on first run, refreshes recent months afterwards. */
export async function GET() {
  await syncIfStale(6);
  return Response.json({ ok: true, last: await lastSync() });
}
