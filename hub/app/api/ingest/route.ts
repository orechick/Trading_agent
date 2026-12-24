import { agentCaller } from "@/lib/connector";
import { q } from "@/lib/db";
import { SCHEMA_VERSION, ingest } from "@/lib/ingest";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const denied = () => Response.json({ error: "unauthorized" }, { status: 401 });

/** What an agent needs to address items: the accounts and loans that exist. Names only, never what they hold. */
export async function GET(req: Request) {
  if (!(await agentCaller(req, "ingest"))) return denied();
  const [accounts, loans] = await Promise.all([
    q("SELECT id AS \"accountId\", name, provider, kind, owner, currency, symbol, agent_ref AS \"savedRef\" FROM investment_accounts WHERE active AND NOT aggregate ORDER BY kind, name"),
    q("SELECT external_ref AS \"savedRef\", name, lender, kind FROM loans WHERE active ORDER BY id"),
  ]);
  return Response.json({ schemaVersion: SCHEMA_VERSION, docs: "hub/docs/ingest.md", accounts, loans });
}

/** Takes one pull of household data. See docs/ingest.md for the format. */
export async function POST(req: Request) {
  const caller = await agentCaller(req, "ingest");
  if (!caller) return denied();
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) return Response.json({ error: "the body must be a JSON object" }, { status: 400 });
  const result = await ingest(body as Record<string, unknown>, caller);
  if ("error" in result) return Response.json(result, { status: 400 });
  return Response.json(result, { status: result.ok ? 200 : 207 });
}
