import { agentCaller } from "@/lib/connector";
import { household } from "@/lib/wealth";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** The consolidated household dataset for the Trading Agent. Its own code can read this and nothing else. */
export async function GET(req: Request) {
  if (!(await agentCaller(req, "household"))) return Response.json({ error: "unauthorized" }, { status: 401 });
  return Response.json(await household(), { headers: { "Cache-Control": "private, no-store" } });
}
