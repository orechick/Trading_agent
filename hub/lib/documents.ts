import { q, q1 } from "./db";
import { audit, seal } from "./vault";

export const DOC_TYPES = ["receipt", "invoice", "vehicle", "contract", "other"];

/** Words that say nothing about who the merchant is. */
const NOISE = new Set(["בע\"מ", "בעמ", "ltd", "inc", "gmbh", "the", "של", "חשבונית", "קבלה", "מס", "invoice", "receipt", "pdf", "txt", "ביטוח", "חברת", "חשבון", "שוהם", "ישראל", "מרכז", "סופר"]);

function tokens(s: string | null | undefined): string[] {
  return (s ?? "")
    .toLowerCase()
    .replace(/[()"'״׳.,|*\-_/\\]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !NOISE.has(w));
}

/** True when the merchant's name shares a telling word with one of the hints. */
export const sharesName = (hints: (string | null | undefined)[], merchant: string) => {
  const words = new Set(hints.flatMap(tokens));
  return tokens(merchant).some((w) => words.has(w));
};

/**
 * Finds the bank/card transaction a receipt belongs to. Amount must match (±1% or ₪1); the charge may land
 * up to 10 days before and 35 days after the document date (monthly bills are charged later). When several
 * transactions fit, the one whose merchant name shares a word with the vendor wins; otherwise nothing is linked.
 */
export async function matchTransaction(
  amount: number | null,
  date: string | null,
  vendorHints: (string | null | undefined)[] = [],
  docId: number | null = null,
): Promise<string | null> {
  if (!amount || amount <= 0 || !date) return null;
  const rows = await q<{ transaction_id: string; business_name: string; tx_date: Date }>(
    `SELECT t.transaction_id, t.business_name, t.tx_date FROM transactions t
     WHERE abs(t.amount - $1) <= greatest(1, $1 * 0.01) AND t.tx_date BETWEEN $2::date - 10 AND $2::date + 35
       AND NOT EXISTS (SELECT 1 FROM documents d WHERE d.transaction_id = t.transaction_id)
       AND NOT EXISTS (SELECT 1 FROM link_rejections r WHERE r.document_id = $3 AND r.transaction_id = t.transaction_id)
     ORDER BY abs(t.tx_date - $2::date) LIMIT 10`,
    [amount, date, docId],
  );
  if (rows.length === 0) return null;
  const hints = new Set(vendorHints.flatMap(tokens));
  const named = rows.filter((r) => tokens(r.business_name).some((w) => hints.has(w)));
  if (named.length >= 1) return named[0].transaction_id;
  // Without a name match, trust only an unambiguous amount within a week of the document.
  const near = rows.filter((r) => Math.abs(new Date(r.tx_date).getTime() - new Date(date).getTime()) <= 7 * 86_400_000);
  return near.length === 1 ? near[0].transaction_id : null;
}

/**
 * Links receipts still waiting for their charge (a bill is often charged weeks after it is mailed), and marks the
 * documents of business transactions as business. A link the user removed by hand is not made again.
 */
export async function linkOpenDocuments(): Promise<number> {
  const open = await q<{ id: number; amount: string; d: string; vendor: string | null; filename: string }>(
    `SELECT id, amount, to_char(doc_date, 'YYYY-MM-DD') AS d, vendor, filename FROM documents
     WHERE transaction_id IS NULL AND NOT link_locked AND doc_type IN ('receipt','invoice','vehicle') AND amount > 0 AND doc_date > current_date - 800
     ORDER BY doc_date, id`,
  );
  let linked = 0;
  for (const d of open) {
    const tx = await matchTransaction(Number(d.amount), d.d, [d.vendor, d.filename], d.id);
    if (!tx) continue;
    await q("UPDATE documents SET transaction_id = $2 WHERE id = $1 AND transaction_id IS NULL", [d.id, tx]);
    linked++;
  }
  await q(
    `UPDATE documents d SET is_business = true FROM tx_meta m
     WHERE m.transaction_id = d.transaction_id AND m.is_business AND NOT d.is_business`,
  );
  return linked;
}

export async function isBusinessTx(txId: string | null): Promise<boolean> {
  if (!txId) return false;
  const row = await q1<{ b: boolean }>("SELECT coalesce(is_business,false) AS b FROM tx_meta WHERE transaction_id = $1", [txId]);
  return Boolean(row?.b);
}

export interface NewDocument {
  filename: string;
  mime: string;
  data: Buffer;
  docType?: string | null;
  vendor?: string | null;
  amount?: number | null;
  docDate?: string | null;
  docNumber?: string | null;
  expiresOn?: string | null;
  isBusiness?: boolean;
  transactionId?: string | null;
  notes?: string | null;
  ocr?: unknown;
  source?: string;
  sourceRef?: string | null;
  vaultCategory?: string | null;
  provider?: string | null;
  taxYear?: number | null;
  /** Who stored it, for the audit log. */
  actor?: string;
}

/** Stores a document; returns null when the same source item was imported before. */
export async function insertDocument(d: NewDocument): Promise<{ id: number; transactionId: string | null } | null> {
  const file = seal(d.data);
  const row = await q1<{ id: number; transaction_id: string | null }>(
    `INSERT INTO documents (filename, mime, size, data, doc_type, vendor, amount, doc_date, doc_number, is_business,
        transaction_id, notes, ocr, source, source_ref, expires_on, encrypted, vault_category, provider, tax_year)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
     ON CONFLICT (source, source_ref) WHERE source_ref IS NOT NULL DO NOTHING
     RETURNING id, transaction_id`,
    [
      d.filename.slice(0, 200),
      d.mime,
      d.data.length,
      file.data,
      d.docType && DOC_TYPES.includes(d.docType) ? d.docType : "receipt",
      d.vendor ?? null,
      d.amount ?? null,
      d.docDate ?? null,
      d.docNumber ?? null,
      Boolean(d.isBusiness),
      d.transactionId ?? null,
      d.notes ?? null,
      d.ocr ? JSON.stringify(d.ocr) : null,
      d.source ?? "upload",
      d.sourceRef ?? null,
      d.expiresOn ?? null,
      file.encrypted,
      d.vaultCategory ?? null,
      d.provider ?? null,
      d.taxYear ?? null,
    ],
  );
  if (row) await audit(d.actor ?? "משתמש", "store", row.id, d.filename);
  return row ? { id: row.id, transactionId: row.transaction_id } : null;
}
