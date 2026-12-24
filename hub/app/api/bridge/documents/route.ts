import { q1 } from "@/lib/db";
import { DOC_TYPES, insertDocument, isBusinessTx, matchTransaction } from "@/lib/documents";
import { extractDocument } from "@/lib/ocr";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MIMES = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic", "text/html", "text/plain"];
const isDate = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);

/**
 * Imports one document from an outside source (e.g. a receipt e-mailed to Gmail). Authenticated by BRIDGE_TOKEN
 * in middleware. Idempotent per (source, sourceRef). Fields the caller leaves out are read from the file by OCR
 * when GOOGLE_AI_API_KEY is set; the document is linked to its transaction and inherits its business flag.
 */
export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  const source = typeof body.source === "string" && /^[a-z]{2,20}$/.test(body.source) ? body.source : null;
  const sourceRef = typeof body.sourceRef === "string" && body.sourceRef.length <= 200 ? body.sourceRef : null;
  const filename = typeof body.filename === "string" ? body.filename : null;
  const mime = typeof body.mime === "string" && MIMES.includes(body.mime) ? body.mime : null;
  if (!source || !sourceRef || !filename || !mime || typeof body.dataBase64 !== "string") {
    return Response.json({ error: "source, sourceRef, filename, mime and dataBase64 are required" }, { status: 400 });
  }
  const existing = await q1<{ id: number; transaction_id: string | null }>(
    "SELECT id, transaction_id FROM documents WHERE source = $1 AND source_ref = $2",
    [source, sourceRef],
  );
  if (existing) return Response.json({ status: "exists", id: existing.id, transactionId: existing.transaction_id });

  const data = Buffer.from(body.dataBase64, "base64");
  if (!data.length || data.length > 12 * 1024 * 1024) return Response.json({ error: "file is empty or over 12MB" }, { status: 413 });

  const given = {
    vendor: typeof body.vendor === "string" ? body.vendor.slice(0, 200) : null,
    amount: typeof body.amount === "number" && body.amount > 0 ? body.amount : null,
    date: isDate(body.docDate) ? body.docDate : null,
    docNumber: typeof body.docNumber === "string" ? body.docNumber.slice(0, 60) : null,
    docType: typeof body.docType === "string" && DOC_TYPES.includes(body.docType) ? body.docType : null,
  };
  const ocr = given.amount && given.date ? null : await extractDocument(data, mime);
  const amount = given.amount ?? ocr?.amount ?? null;
  const date = given.date ?? ocr?.date ?? null;
  const vendor = given.vendor ?? ocr?.vendor ?? null;
  const hints = [vendor, typeof body.sender === "string" ? body.sender : null, typeof body.subject === "string" ? body.subject : null];
  // A caller that already matched the charge (e.g. by RiseUp transactionId) keeps its link if that transaction exists.
  const givenTx = typeof body.transactionId === "string" && body.transactionId.length <= 80
    ? (await q1<{ transaction_id: string }>("SELECT transaction_id FROM transactions WHERE transaction_id = $1", [body.transactionId]))?.transaction_id ?? null
    : null;
  const txId = givenTx ?? (await matchTransaction(amount, date, hints));

  const saved = await insertDocument({
    filename,
    mime,
    data,
    docType: given.docType ?? ocr?.doc_type ?? "receipt",
    vendor,
    amount,
    docDate: date,
    docNumber: given.docNumber ?? ocr?.doc_number ?? null,
    expiresOn: isDate(body.expiresOn) ? body.expiresOn : null,
    isBusiness: body.isBusiness === true || (await isBusinessTx(txId)),
    transactionId: txId,
    notes: typeof body.notes === "string" ? body.notes.slice(0, 500) : null,
    ocr,
    source,
    sourceRef,
    actor: `bridge:${source}`,
  });
  if (!saved) return Response.json({ status: "exists" });
  return Response.json({ status: "created", id: saved.id, transactionId: saved.transactionId });
}
