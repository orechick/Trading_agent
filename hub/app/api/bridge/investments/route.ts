import { q1 } from "@/lib/db";
import { KINDS, LIQUID_KINDS, writeSnapshot } from "@/lib/investments";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const isDate = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const text = (v: unknown, max = 200) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

/**
 * Imports account values from a statement (pension clearinghouse report, IBI monthly statement). Accounts are matched
 * by `ref`, so a newer report updates the same accounts; the user's own edits to an existing account are kept.
 */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { source?: unknown; accounts?: unknown } | null;
  const source = typeof body?.source === "string" && /^[a-z]{2,20}$/.test(body.source) ? body.source : null;
  if (!source || !Array.isArray(body?.accounts) || body.accounts.length > 100) {
    return Response.json({ error: "source and accounts are required" }, { status: 400 });
  }
  const rows = body.accounts as Record<string, unknown>[];
  for (const [i, a] of rows.entries()) {
    const valid = text(a.ref) && text(a.name) && KINDS.includes(String(a.kind)) && ["ILS", "USD"].includes(String(a.currency ?? "ILS")) &&
      typeof a.value === "number" && a.value >= 0 && isDate(a.asOf);
    if (!valid) return Response.json({ error: `account ${i} is not valid` }, { status: 400 });
  }
  const results: { id: number; status: string; error?: string }[] = [];
  for (const a of rows) {
    const ref = `${source}:${text(a.ref)}`;
    const currency = String(a.currency ?? "ILS");
    const existing = await q1<{ id: number; currency: string }>("SELECT id, currency FROM investment_accounts WHERE external_ref = $1", [ref]);
    if (existing && existing.currency !== currency) {
      results.push({ id: existing.id, status: "failed", error: "currency differs from the saved account" });
      continue;
    }
    const id = existing?.id ?? (await q1<{ id: number }>(
      `INSERT INTO investment_accounts (name, provider, kind, owner, currency, liquid, notes, opened_on, external_ref)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [text(a.name), text(a.provider) ?? "", a.kind, text(a.owner) ?? "", currency, LIQUID_KINDS.includes(String(a.kind)), text(a.notes, 500),
        isDate(a.openedOn) ? a.openedOn : null, ref],
    ))!.id;
    const error = await writeSnapshot(id, a.value as number, currency, a.asOf as string, source);
    results.push({ id, status: error ? "failed" : existing ? "updated" : "created", ...(error ? { error } : {}) });
  }
  return Response.json({ results }, { status: results.some((r) => r.error) ? 207 : 200 });
}
