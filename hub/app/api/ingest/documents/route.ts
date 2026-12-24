import { createHash } from "node:crypto";
import { agentCaller } from "@/lib/connector";
import { q1 } from "@/lib/db";
import { insertDocument } from "@/lib/documents";
import { providerName } from "@/lib/funds";
import { findSecret } from "@/lib/ingest";
import { VAULT_CATEGORIES } from "@/lib/vault";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MIMES = ["application/pdf", "image/jpeg", "image/png", "image/webp", "text/csv", "text/plain", "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"];
const MAX = 3 * 1024 * 1024;
const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

/** Puts one source document in the vault. It can be sent but never read back with an agent's code. No OCR: the file goes nowhere else. */
export async function POST(req: Request) {
  const caller = await agentCaller(req, "ingest");
  if (!caller) return Response.json({ error: "unauthorized" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return Response.json({ error: "the body must be a JSON object of at most 4 MB" }, { status: 400 });
  const secret = findSecret(body);
  if (secret) return Response.json({ error: `field "${secret}" looks like a credential; nothing was stored` }, { status: 400 });
  const filename = text(body.filename, 200);
  const category = String(body.category ?? "");
  const mime = String(body.mime ?? "");
  const docDate = body.docDate ?? null;
  const taxYear = body.taxYear ?? null;
  if (!filename || typeof body.dataBase64 !== "string") return Response.json({ error: "filename and dataBase64 are required" }, { status: 400 });
  if (!(category in VAULT_CATEGORIES)) return Response.json({ error: `category must be one of ${Object.keys(VAULT_CATEGORIES).join(", ")}` }, { status: 400 });
  if (!MIMES.includes(mime)) return Response.json({ error: `mime must be one of ${MIMES.join(", ")}` }, { status: 400 });
  if (docDate !== null && (typeof docDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(docDate) || Number.isNaN(Date.parse(docDate)))) return Response.json({ error: "docDate must be YYYY-MM-DD" }, { status: 400 });
  if (taxYear !== null && !(Number.isInteger(taxYear) && (taxYear as number) >= 2015 && (taxYear as number) <= 2100)) return Response.json({ error: "taxYear must be a year" }, { status: 400 });
  const data = Buffer.from(body.dataBase64, "base64");
  if (!data.length || data.length > MAX) return Response.json({ error: "the file is empty or over 3 MB" }, { status: 413 });

  // The content is its own identity: sending the same file twice keeps one copy.
  const ref = createHash("sha256").update(data).digest("hex");
  const known = await q1<{ id: number }>("SELECT id FROM documents WHERE source = 'vault' AND source_ref = $1", [ref]);
  if (known) return Response.json({ status: "exists", id: known.id });
  const provider = text(body.provider, 60);
  const saved = await insertDocument({
    filename, mime, data, docType: "other", vendor: provider ? providerName(provider) : null, provider: provider ? providerName(provider) : null, docDate: docDate as string | null,
    taxYear: taxYear as number | null, notes: text(body.notes, 500), source: "vault", sourceRef: ref, vaultCategory: category, actor: caller,
  });
  return Response.json(saved ? { status: "created", id: saved.id, sha256: ref } : { status: "exists" });
}
