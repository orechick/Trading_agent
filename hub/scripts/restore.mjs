// Loads a Hub backup into an EMPTY Hub database:
//   DATABASE_URL=postgresql://... node scripts/restore.mjs financial-hub-2026-01-01.jsonl.gz
// Document files in a backup are encrypted: give the new Hub the same VAULT_KEY, or they cannot be opened.
// Start the Hub once against the new database first, so that it creates the tables.
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import pg from "pg";

const url = process.env.DATABASE_URL;
const file = process.argv[2];
if (!url || !file) throw new Error("usage: DATABASE_URL=... node scripts/restore.mjs <backup.jsonl.gz>");
const lines = gunzipSync(readFileSync(file)).toString("utf8").trimEnd().split("\n").map((l) => JSON.parse(l));
const head = lines[0];
const end = lines.at(-1);
if (head?.backup !== "financial-hub" || !end?.end || end.rows !== lines.length - 2) throw new Error("the backup file is incomplete");

const db = new pg.Client({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? undefined : { rejectUnauthorized: false } });
await db.connect();
try {
  await db.query("BEGIN");
  const used = await db.query("SELECT (SELECT count(*) FROM hub.transactions) + (SELECT count(*) FROM hub.documents) + (SELECT count(*) FROM hub.investment_accounts) AS n");
  if (Number(used.rows[0].n) > 0) throw new Error("the target database already holds Hub data; nothing was changed");
  // A new database holds only the default rules and settings, which the backup contains too.
  await db.query("DELETE FROM hub.business_rules");
  await db.query("DELETE FROM hub.settings");
  await db.query("DELETE FROM hub.sync_log");
  await db.query("DELETE FROM hub.snapshots");
  const byTable = new Map(head.tables.map((t) => [t, []]));
  for (const { table, row } of lines.slice(1, -1)) byTable.get(table).push(row);
  // Tables that others refer to go first.
  const first = ["projects", "scenarios", "investment_accounts", "documents", "rsu_grants"].filter((t) => head.tables.includes(t));
  const order = [...first, ...head.tables.filter((t) => !first.includes(t))];
  for (const table of order) {
    const rows = byTable.get(table) ?? [];
    for (let i = 0; i < rows.length; i += table === "documents" ? 5 : 500) {
      const part = rows.slice(i, i + (table === "documents" ? 5 : 500));
      await db.query(`INSERT INTO hub."${table}" SELECT * FROM jsonb_populate_recordset(NULL::hub."${table}", $1::jsonb)`, [JSON.stringify(part)]);
    }
    const id = await db.query("SELECT pg_get_serial_sequence($1, 'id') AS s FROM information_schema.columns WHERE table_schema = 'hub' AND table_name = $2 AND column_name = 'id'", [`hub.${table}`, table]);
    if (id.rows[0]?.s) await db.query(`SELECT setval($1, greatest((SELECT max(id) FROM hub."${table}"), 1))`, [id.rows[0].s]);
    console.log(`${table}: ${rows.length}`);
  }
  await db.query("COMMIT");
} catch (e) {
  await db.query("ROLLBACK");
  throw e;
} finally {
  await db.end();
}
