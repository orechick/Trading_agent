import { q1 } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  if (!process.env.DATABASE_URL) return Response.json({ ok: true, db: false });
  try {
    const row = await q1<{ n: number }>("SELECT count(*)::int AS n FROM sync_log WHERE ok = true");
    return Response.json({ ok: true, db: true, synced: (row?.n ?? 0) > 0 });
  } catch {
    return Response.json({ ok: true, db: false });
  }
}
