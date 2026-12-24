import type { NextRequest } from "next/server";
import { createGzip } from "node:zlib";
import { Readable } from "node:stream";
import { q } from "@/lib/db";
import { SESSION_COOKIE, validSession } from "@/lib/auth";
import { audit } from "@/lib/vault";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Everything the Hub stores, one JSON object per line, gzipped. Files stay encrypted, so a restore needs the same VAULT_KEY. `scripts/restore.mjs` loads it into a database. */
async function* dump(): AsyncGenerator<string> {
  const tables = await q<{ name: string }>("SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'hub' AND table_type = 'BASE TABLE' ORDER BY 1");
  yield JSON.stringify({ backup: "financial-hub", version: 1, at: new Date().toISOString(), tables: tables.map((t) => t.name) }) + "\n";
  let total = 0;
  for (const { name } of tables) {
    const table = `hub."${name.replace(/"/g, '""')}"`;
    // Documents hold whole files, so they are read a few at a time.
    const page = name === "documents" ? 5 : 1000;
    for (let offset = 0; ; offset += page) {
      const rows = await q<{ row: string }>(`SELECT to_jsonb(t)::text AS row FROM ${table} t ORDER BY t.ctid LIMIT ${page} OFFSET ${offset}`);
      for (const r of rows) yield `{"table":${JSON.stringify(name)},"row":${r.row}}\n`;
      total += rows.length;
      if (rows.length < page) break;
    }
  }
  // Its absence tells the restore script that the file was cut short.
  yield JSON.stringify({ end: true, rows: total }) + "\n";
}

export async function GET(req: NextRequest) {
  await audit((await validSession(req.cookies.get(SESSION_COOKIE)?.value)) ? "משתמש" : "bridge", "backup", null, "הקבצים בגיבוי מוצפנים");
  const gzip = Readable.from(dump()).pipe(createGzip());
  return new Response(Readable.toWeb(gzip) as ReadableStream, {
    headers: {
      "Content-Type": "application/gzip",
      "Content-Disposition": `attachment; filename="financial-hub-${new Date().toISOString().slice(0, 10)}.jsonl.gz"`,
      "Cache-Control": "private, no-store",
    },
  });
}
