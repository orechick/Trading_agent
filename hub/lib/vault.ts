import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { q, q1 } from "./db";

/**
 * Files are encrypted before they reach the database (AES-256-GCM, a fresh nonce per file), so the database, its
 * backups and anyone else who can read it hold only ciphertext. The key lives in VAULT_KEY and nowhere else.
 */
function key(): Buffer | null {
  const raw = process.env.VAULT_KEY;
  if (!raw) {
    // On the hosted Hub a missing key must stop the upload; storing the file in the clear would go unnoticed.
    if (process.env.VERCEL) throw new Error("VAULT_KEY is not configured");
    return null;
  }
  const k = Buffer.from(raw, "base64");
  if (k.length !== 32) throw new Error("VAULT_KEY must be 32 bytes in base64");
  return k;
}
export const vaultReady = () => Boolean(process.env.VAULT_KEY);

export function seal(data: Buffer): { data: Buffer; encrypted: boolean } {
  const k = key();
  if (!k) return { data, encrypted: false };
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", k, iv);
  const body = Buffer.concat([c.update(data), c.final()]);
  return { data: Buffer.concat([iv, c.getAuthTag(), body]), encrypted: true };
}

/** Returns the original file; throws when it was altered or the key is wrong. */
export function open(data: Buffer, encrypted: boolean): Buffer {
  if (!encrypted) return data;
  const k = key();
  if (!k) throw new Error("VAULT_KEY is not configured");
  const d = createDecipheriv("aes-256-gcm", k, data.subarray(0, 12));
  d.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([d.update(data.subarray(28)), d.final()]);
}

/** Records who did what with the files. A failure to record stops the action it belongs to. */
export async function audit(actor: string, action: string, documentId: number | null = null, detail: string | null = null): Promise<void> {
  await q("INSERT INTO vault_audit (actor, action, document_id, detail) VALUES ($1,$2,$3,$4)", [actor.slice(0, 80), action, documentId, detail?.slice(0, 200) ?? null]);
}

/** Encrypts files stored before the vault existed, a few per call. Each one is read back before it replaces the original. */
export async function encryptOld(limit = 15): Promise<{ done: number; left: number }> {
  if (!vaultReady()) throw new Error("VAULT_KEY is not configured");
  const rows = await q<{ id: number; data: Buffer }>("SELECT id, data FROM documents WHERE NOT encrypted ORDER BY id LIMIT $1", [limit]);
  for (const r of rows) {
    const sealed = seal(r.data);
    if (!open(sealed.data, true).equals(r.data)) throw new Error(`document ${r.id} did not survive encryption`);
    await q("UPDATE documents SET data = $2, encrypted = true WHERE id = $1 AND NOT encrypted", [r.id, sealed.data]);
  }
  const left = Number((await q1<{ n: string }>("SELECT count(*) AS n FROM documents WHERE NOT encrypted"))!.n);
  if (rows.length && !left) {
    await q("VACUUM (FULL) hub.documents"); // the replaced rows still hold the readable files until the table is rewritten
    await audit("system", "encrypt-all", null, "כל הקבצים הישנים הוצפנו");
  }
  return { done: rows.length, left };
}

export const VAULT_CATEGORIES = {
  pension_report: "דוח פנסיה, גמל והשתלמות",
  rsu_statement: "מניות מהעבודה",
  broker_statement: "תיק השקעות",
  tax_form: "מסמך מס",
  loan: "הלוואה",
  home: "דירה",
  other: "אחר",
} as const;
