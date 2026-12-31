/**
 * Backup and move: every table as lines of JSON, compressed and encrypted. Restoring checks nothing is lost.
 * Prices and strategy scores are large and can be worked out again, so the nightly file may leave them out.
 */
import { createCipheriv, createDecipheriv, createHmac, randomBytes, scryptSync } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { getPool, q } from "./db.js";

export type Read = (sql: string) => Promise<any[]>;
export interface Table { name: string; rows: string[] }
export const LARGE = ["price_blocks", "backtests"];
const PAGE: Record<string, number> = { price_blocks: 100, runs: 10, review_packets: 50, build_runs: 25 }, MAGIC = Buffer.from("ATB1");
const ident = (s: string) => `"${s.replace(/"/g, '""')}"`;

const TABLES = `SELECT c.relname AS t, (SELECT string_agg(quote_ident(a.attname), ',' ORDER BY array_position(i.indkey::int[], a.attnum::int)) FROM pg_index i JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = ANY(i.indkey) WHERE i.indrelid = c.oid AND i.indisprimary) AS k
  FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace WHERE s.nspname = 'public' AND c.relkind = 'r' ORDER BY 1`;

/** Read every table through any way of asking: this database, or the read-only SQL page of another server. */
export async function* readTables(read: Read, skip: string[] = []): AsyncGenerator<Table> {
  for (const { t, k } of await read(TABLES)) {
    if (skip.includes(t)) continue;
    const step = PAGE[t] ?? 500, rows: string[] = [], n = Number((await read(`SELECT count(*)::int AS n FROM ${ident(t)}`))[0].n);
    // a few pages at a time; the last one reaches past the count, so rows added meanwhile are noticed
    const pages = Array.from({ length: Math.floor(n / step) + 1 }, (_, i) => i * step);
    for (let i = 0; i < pages.length; i += 4)
      for (const r of await Promise.all(pages.slice(i, i + 4).map((o) => read(`SELECT row_to_json(x)::text AS j FROM (SELECT * FROM ${ident(t)} ORDER BY ${k ?? "ctid"} LIMIT ${step} OFFSET ${o}) x`)))) for (const x of r) rows.push(x.j);
    if (rows.length !== n) throw new Error(`${t} changed while it was read (${n} rows, got ${rows.length}). Try again.`);
    yield { name: t, rows };
  }
}
export const own: Read = (sql) => q(sql);
/** The other server's /api/sql page: read-only, 500 rows at a time. */
export const remote = (url: string, token: string): Read => async (sql) => {
  for (let k = 0; ; k++) {
    try {
      const r = await fetch(`${url.replace(/\/$/, "")}/api/sql`, { method: "POST", headers: { "content-type": "application/json", "x-api-key": token }, body: JSON.stringify({ query: sql }), signal: AbortSignal.timeout(60_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return ((await r.json()) as { rows: any[] }).rows;
    } catch (e) { if (k >= 5) throw e; await new Promise((ok) => setTimeout(ok, 3000 * (k + 1))); }
  }
};

export function seal(tables: Table[], secret: string): Buffer {
  // a gzip file may be made of several, so each table is packed on its own and memory stays low
  const zip = Buffer.concat(tables.map((t) => gzipSync(JSON.stringify({ table: t.name, rows: t.rows.length }) + "\n" + t.rows.map((r) => r.replace(/\n/g, " ") + "\n").join(""))));
  const salt = randomBytes(16), iv = randomBytes(12), c = createCipheriv("aes-256-gcm", scryptSync(secret, salt, 32), iv);
  return Buffer.concat([MAGIC, salt, iv, c.update(zip), c.final(), c.getAuthTag()]);
}
export function unseal(file: Buffer, secret: string): Table[] {
  if (!file.subarray(0, 4).equals(MAGIC)) throw new Error("This is not an AutoTrader backup.");
  const d = createDecipheriv("aes-256-gcm", scryptSync(secret, file.subarray(4, 20), 32), file.subarray(20, 32));
  d.setAuthTag(file.subarray(-16));
  let zip: Buffer;
  try { zip = Buffer.concat([d.update(file.subarray(32, -16)), d.final()]); } catch { throw new Error("Wrong key, or the file is damaged."); }
  const lines = gunzipSync(zip).toString("utf8").split("\n"), out: Table[] = [];
  for (let i = 0; i < lines.length - 1;) { const h = JSON.parse(lines[i]); out.push({ name: h.table, rows: lines.slice(i + 1, i + 1 + h.rows) }); i += 1 + h.rows; }
  return out;
}
/** Opens only the encrypted file, so the script that stores it never holds the key. */
export const downloadToken = (secret: string) => createHmac("sha256", secret).update("autotrader backup download").digest("hex");

/** Replace what the tables hold. All or nothing. Refuses a database that is already in use unless told otherwise. */
export async function writeTables(source: AsyncIterable<Table> | Iterable<Table>, opts: { replace?: boolean } = {}): Promise<Record<string, number>> {
  const done: Record<string, number> = {}, c = await getPool().connect();
  try {
    const used = Number((await c.query(`SELECT count(*)::int AS n FROM portfolio_targets`)).rows[0].n);
    if (used && !opts.replace) throw new Error(`This database already holds ${used} portfolios. Nothing was changed.`);
    await c.query("BEGIN");
    // read first, then order by foreign keys: parents before children
    const got = new Map<string, Table>(); for await (const t of source) got.set(t.name, t);
    const fk = (await c.query(`SELECT conrelid::regclass::text AS child, confrelid::regclass::text AS parent FROM pg_constraint WHERE contype = 'f' AND connamespace = 'public'::regnamespace AND conrelid <> confrelid`)).rows;
    const order: string[] = [], visit = (t: string, path: string[] = []) => { if (order.includes(t) || path.includes(t)) return; for (const f of fk) if (f.child === t) visit(f.parent, [...path, t]); order.push(t); };
    for (const t of got.keys()) visit(t);
    const names = order.filter((t) => got.has(t));
    if (names.length) await c.query(`TRUNCATE ${names.map(ident).join(", ")} CASCADE`);
    for (const t of names) {
      const cols = (await c.query(`SELECT quote_ident(attname) AS c, attnotnull AND atttypid = 'jsonb'::regtype AS j FROM pg_attribute WHERE attrelid = $1::regclass AND attnum > 0 AND NOT attisdropped AND attgenerated = '' ORDER BY attnum`, [ident(t)])).rows;
      if (!cols.length) throw new Error(`The new database has no table ${t}.`);
      const rows = got.get(t)!.rows, step = PAGE[t] ?? 500;
      // a stored JSON null reads back as "no value", which these columns refuse
      const pick = cols.map((x: any) => (x.j ? `coalesce(r.${x.c}, 'null'::jsonb)` : `r.${x.c}`)).join(", ");
      for (let i = 0; i < rows.length; i += step)
        await c.query(`INSERT INTO ${ident(t)} (${cols.map((x: any) => x.c).join(", ")}) OVERRIDING SYSTEM VALUE SELECT ${pick} FROM unnest($1::text[]) j, json_populate_record(null::${ident(t)}, j::json) r`, [rows.slice(i, i + step)]);
      done[t] = Number((await c.query(`SELECT count(*)::int AS n FROM ${ident(t)}`)).rows[0].n);
      if (done[t] !== rows.length) throw new Error(`${t}: ${rows.length} rows sent, ${done[t]} arrived.`);
      for (const s of (await c.query(`SELECT quote_ident(column_name) AS c, pg_get_serial_sequence($1, column_name) AS s FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $2`, [ident(t), t])).rows)
        if (s.s) await c.query(`SELECT setval($1, greatest((SELECT coalesce(max(${s.c}), 0) FROM ${ident(t)}), 1))`, [s.s]);
      got.delete(t);
    }
    await c.query("COMMIT");
    return done;
  } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); }
}
