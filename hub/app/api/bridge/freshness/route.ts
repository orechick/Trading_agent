import { setSetting } from "@/lib/db";
import { dataSources } from "@/lib/freshness";
import { today } from "@/lib/format";

export const dynamic = "force-dynamic";

/** How current each data source is. The daily mail task reads this to decide whether anything needs the user. */
export async function GET() {
  return Response.json({ sources: await dataSources() });
}

/** The daily mail task reports that it checked the mailbox, even when it found nothing to import. */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { source?: unknown } | null;
  if (body?.source !== "mail") return Response.json({ error: "source must be mail" }, { status: 400 });
  await setSetting("mail_checked_at", today());
  return Response.json({ sources: await dataSources() });
}
