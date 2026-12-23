import { dataVersion } from "@/lib/queries";
import { syncRunning } from "@/lib/sync";

export const dynamic = "force-dynamic";

/** Lets an open page notice that its numbers are out of date. */
export async function GET() {
  const [version, running] = await Promise.all([dataVersion(), syncRunning()]);
  return Response.json({ version, running }, { headers: { "Cache-Control": "no-store" } });
}
