/** Receives, keeps and erases the owner's wealth data. Nothing here logs a value, and nothing here is read by a model prompt. */
import { createHash } from "node:crypto";
import { q, q1 } from "../db.js";
import { addDays, today } from "../data/prices.js";
import { check, DATASETS, FORMAT_VERSION, type Dataset, type Delivery, type Ibi, type NetWorth, type Problem, type Rsu } from "./format.js";

/** Days after which a data set counts as late, and how often it is expected. */
export const EXPECT: Record<Dataset, { every: string; lateAfter: number }> = { rsu: { every: "every weekday", lateAfter: 5 }, ibi: { every: "weekly", lateAfter: 10 }, networth: { every: "monthly", lateAfter: 40 } };
export interface Doc<T> { asOf: string; receivedAt: string; source: string; retrievedAt: string; verifiedBy: string; complete: boolean; warnings: Problem[]; data: T }

const row = <T>(r: any): Doc<T> => ({ asOf: r.as_of, receivedAt: r.received_at, source: r.meta.source.name, retrievedAt: r.meta.source.retrievedAt, verifiedBy: r.meta.verified.by, complete: r.meta.complete, warnings: r.meta.warnings ?? [], data: r.data });
async function newest<T>(d: Dataset): Promise<Doc<T> | null> { const r = await q1(`SELECT * FROM wealth_documents WHERE dataset = $1 ORDER BY as_of DESC LIMIT 1`, [d]); return r ? row<T>(r) : null; }
export async function loadDocs() { const [rsu, ibi, networth] = await Promise.all([newest<Rsu>("rsu"), newest<Ibi>("ibi"), newest<NetWorth>("networth")]); return { rsu, ibi, networth }; }
export type Docs = Awaited<ReturnType<typeof loadDocs>>;

/** Things that are allowed but unlikely, compared with the last delivery. */
function surprises(d: Delivery, before: any): Problem[] {
  if (!before) return [];
  if (d.dataset === "networth") { const a = before.totals.netWorthIls, b = d.data.totals.netWorthIls; return Math.abs(b - a) > 0.25 * Math.max(1, Math.abs(a)) ? [{ path: "data.totals.netWorthIls", problem: "moved by more than 25% since the last delivery. Please check it" }] : []; }
  if (d.dataset === "rsu") { const now = new Set(d.data.grants.map((g) => g.grantId)), gone = before.grants.filter((g: any) => !now.has(g.grantId)).length; return gone ? [{ path: "data.grants", problem: `${gone} grant(s) from the last delivery are missing. Every delivery must be the full picture` }] : []; }
  const now = new Set(d.data.taxYears.map((t) => t.year)), gone = before.taxYears.filter((t: any) => !now.has(t.year)).length;
  return gone ? [{ path: "data.taxYears", problem: `${gone} tax year(s) from the last delivery are missing` }] : [];
}

export async function receive(raw: unknown, dryRun = false): Promise<{ http: number; body: object }> {
  const c = check(raw, today());
  if (!c.ok) return { http: 422, body: { status: "refused", error: "Nothing was stored. Fix the listed fields and send the whole delivery again.", problems: c.problems } };
  const d = c.value, digest = createHash("sha256").update(JSON.stringify([d.complete, d.data])).digest("hex");
  const [same, last] = await Promise.all([q1(`SELECT digest FROM wealth_documents WHERE dataset = $1 AND as_of = $2`, [d.dataset, d.asOf]), q1(`SELECT as_of, data FROM wealth_documents WHERE dataset = $1 AND as_of <> $2 ORDER BY as_of DESC LIMIT 1`, [d.dataset, d.asOf])]);
  const current = !last || last.as_of < d.asOf, warnings = [...c.warnings, ...(current ? surprises(d, last?.data) : [])];
  const head = { dataset: d.dataset, asOf: d.asOf, current, warnings };
  if (dryRun) return { http: 200, body: { status: "valid", ...head } };
  if (same?.digest === digest) return { http: 200, body: { status: "exists", ...head } };
  await q(`INSERT INTO wealth_documents (dataset, as_of, delivery_id, digest, meta, data) VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT (dataset, as_of) DO UPDATE SET (delivery_id, digest, meta, data, received_at) = (EXCLUDED.delivery_id, EXCLUDED.digest, EXCLUDED.meta, EXCLUDED.data, now())`,
    [d.dataset, d.asOf, d.deliveryId, digest, JSON.stringify({ source: d.source, verified: d.verified, complete: d.complete, warnings }), JSON.stringify(d.data)]);
  return { http: 200, body: { status: same ? "replaced" : "saved", ...head } };
}

/** What Muse may see again: when each data set last arrived and what was odd about it. Never the figures. */
export async function deliveryStatus() {
  const rows = await q(`SELECT DISTINCT ON (dataset) dataset, as_of, delivery_id, received_at, meta FROM wealth_documents ORDER BY dataset, as_of DESC`);
  return { schemaVersion: FORMAT_VERSION, datasets: DATASETS.map((d) => { const r = rows.find((x) => x.dataset === d); return { dataset: d, expected: EXPECT[d].every, asOf: r?.as_of ?? null, deliveryId: r?.delivery_id ?? null, receivedAt: r?.received_at ?? null, complete: r?.meta.complete ?? null, warnings: r?.meta.warnings ?? [], late: !r || r.as_of < addDays(today(), -EXPECT[d].lateAfter) }; }) };
}
export const netWorthHistory = () => q<{ date: string; value: number }>(`SELECT as_of AS date, (data->'totals'->>'netWorthIls')::float8 AS value FROM wealth_documents WHERE dataset = 'networth' ORDER BY as_of`);
export async function eraseWealth() { return { erased: (await q(`DELETE FROM wealth_documents RETURNING id`)).length }; }
