import { q } from "@/lib/db";
import { connectorAllowed, takeReading, type Reading } from "@/lib/connector";
import { today } from "@/lib/format";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const denied = () => Response.json({ error: "unauthorized" }, { status: 401 });

/** The accounts a balance can be sent for. Names only: a connector code never reveals what they hold. */
export async function GET(req: Request) {
  if (!(await connectorAllowed(req))) return denied();
  const accounts = await q("SELECT id, name, provider, kind, currency, symbol FROM investment_accounts WHERE active AND kind <> 'real_estate' ORDER BY kind, name");
  return Response.json({ accounts });
}

function parse(x: unknown): Reading | null {
  const r = (x ?? {}) as Record<string, unknown>;
  const field = r.field ?? "value";
  const asOf = r.asOf ?? null;
  if (!Number.isInteger(r.accountId) || (field !== "value" && field !== "shares")) return null;
  if (typeof r.value !== "number" || !Number.isFinite(r.value) || Math.abs(r.value) >= 1e10) return null;
  if (asOf !== null && (typeof asOf !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(asOf) || Number.isNaN(Date.parse(asOf)) || asOf > today() || asOf < "2000-01-01")) return null;
  return {
    accountId: r.accountId as number, field, value: r.value, asOf: asOf as string | null,
    currency: typeof r.currency === "string" ? r.currency.slice(0, 8) : null, site: typeof r.site === "string" ? r.site.slice(0, 60) : "",
  };
}

/** {"readings":[{"accountId":1,"field":"value","value":123.45,"currency":"ILS","asOf":"2026-11-30","site":"..."}]} */
export async function POST(req: Request) {
  if (!(await connectorAllowed(req))) return denied();
  const body = (await req.json().catch(() => null)) as { readings?: unknown } | null;
  if (!Array.isArray(body?.readings) || !body.readings.length || body.readings.length > 50) return Response.json({ error: "readings are required" }, { status: 400 });
  const results = [];
  for (const x of body.readings) {
    const r = parse(x);
    results.push(r ? { accountId: r.accountId, ...(await takeReading(r)) } : { status: "failed", error: "המספר או התאריך לא תקינים" });
  }
  return Response.json({ results });
}
