import { q } from "./db";
import { sharesName } from "./documents";

export interface Match {
  docId: number;
  vendor: string;
  docAmount: number | null;
  docDate: string | null;
  txId: string;
  txName: string;
  txAmount: number;
  txDate: Date;
  installment: boolean;
  score: number;
  /** Safe to confirm together with others: amount, date and name all agree. */
  strong: boolean;
  reasons: string[];
}

interface Row {
  id: number; vendor: string | null; filename: string; amount: string | null; doc_date: string | null; income_doc: boolean; is_business: boolean;
  transaction_id: string; tx_date: Date; business_name: string; tx_amount: string; is_income: boolean; is_installment: boolean; tx_business: boolean;
  days: number; known: boolean;
}

/** Number of equal payments that add up to the document's total, or 0 when the charge is no such part. */
export function payments(total: number, part: number): number {
  if (part <= 0) return 0;
  const n = Math.round(total / part);
  return n >= 2 && n <= 36 && Math.abs(n * part - total) <= Math.max(0.5, n * 0.02) ? n : 0;
}

function score(r: Row): { score: number; reasons: string[]; named: boolean } | null {
  const amount = r.amount === null ? null : Number(r.amount);
  const tx = Number(r.tx_amount);
  const named = r.known || sharesName([r.vendor, r.filename], r.business_name);
  const away = Math.abs(r.days);
  const reasons: string[] = [];
  let points = 0;
  if (amount !== null) {
    const gap = Math.abs(tx - amount);
    const n = r.is_installment ? payments(amount, tx) : 0;
    if (gap <= 0.5) { points += 45; reasons.push("סכום זהה"); }
    else if (n && (named || away <= 3)) { points += 40; reasons.push(`${n} תשלומים`); }
    else if (gap <= Math.max(1, amount * 0.01)) { points += 30; reasons.push("סכום כמעט זהה"); }
    else if (named && gap <= amount * 0.1) { points += 10; reasons.push(`הפרש ₪${Math.round(gap)}`); }
    else return null;
  } else if (!named) return null;
  else reasons.push("אין סכום במסמך");
  if (r.doc_date === null) {
    // No date on the document: only a recent charge from the same merchant is worth asking about.
    if (!named || r.days > 0 || away > 60) return null;
    points += 20;
  } else {
    // More than a few days from the document's date, or with no amount to compare, the name has to agree.
    if (amount === null ? away > 7 : !named && away > 3) return null;
    points += away <= 1 ? 30 : away <= 3 ? 26 : away <= 7 ? 20 : away <= 14 ? 14 : away <= 35 ? 8 : 4;
    reasons.push(away === 0 ? "אותו יום" : away === 1 ? "יום הפרש" : `${away} ימים הפרש`);
  }
  if (named) { points += 30; reasons.push("שם מתאים"); }
  if (r.is_business && r.tx_business) points += 5;
  return points >= 50 ? { score: Math.min(100, points), reasons, named } : null;
}

/** The best free charge for each receipt that has none, best matches first. A charge is offered to one receipt only. */
export async function findMatches(): Promise<Match[]> {
  const rows = await q<Row>(
    `SELECT d.id, d.vendor, d.filename, d.amount, to_char(d.doc_date, 'YYYY-MM-DD') AS doc_date, d.is_business,
        t.transaction_id, t.tx_date, t.business_name, t.amount AS tx_amount, t.is_income, t.is_installment, coalesce(m.is_business, false) AS tx_business,
        t.tx_date - coalesce(d.doc_date, d.uploaded_at::date) AS days,
        EXISTS (SELECT 1 FROM documents k JOIN transactions kt USING (transaction_id) WHERE k.vendor = d.vendor AND kt.business_name = t.business_name) AS known
     FROM documents d
     JOIN transactions t ON t.tx_date BETWEEN coalesce(d.doc_date, d.uploaded_at::date - 45) - 15 AND coalesce(d.doc_date, d.uploaded_at::date) + 75
     LEFT JOIN tx_meta m ON m.transaction_id = t.transaction_id
     WHERE d.transaction_id IS NULL AND d.doc_type IN ('receipt','invoice','vehicle')
       AND t.is_income = (coalesce(d.notes, '') ~ 'פרילנס|הכנסה')
       AND NOT EXISTS (SELECT 1 FROM documents x WHERE x.transaction_id = t.transaction_id)
       AND NOT EXISTS (SELECT 1 FROM link_rejections r WHERE r.document_id = d.id AND r.transaction_id = t.transaction_id)`,
  );
  const all: Match[] = [];
  for (const r of rows) {
    const s = score(r);
    if (!s) continue;
    all.push({
      docId: r.id, vendor: r.vendor || r.filename, docAmount: r.amount === null ? null : Number(r.amount), docDate: r.doc_date,
      txId: r.transaction_id, txName: r.business_name || "—", txAmount: Number(r.tx_amount), txDate: r.tx_date, installment: r.is_installment,
      score: s.score, strong: s.named && s.score >= 75, reasons: s.reasons,
    });
  }
  all.sort((a, b) => b.score - a.score || b.txAmount - a.txAmount);
  const docs = new Set<number>();
  const txs = new Set<string>();
  return all.filter((m) => {
    if (docs.has(m.docId) || txs.has(m.txId)) return false;
    docs.add(m.docId);
    txs.add(m.txId);
    return true;
  });
}
