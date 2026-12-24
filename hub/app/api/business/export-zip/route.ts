import JSZip from "jszip";
import { PDFDocument } from "pdf-lib";
import { q } from "@/lib/db";
import { audit, open } from "@/lib/vault";
import { RULE_JOIN } from "@/lib/rules";
import { businessTransactions, taxRates, vatReport } from "@/lib/tax";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const cell = (v: unknown) => {
  let s = v == null ? "" : String(v);
  if (!/^-?\d+(\.\d+)?$/.test(s) && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};
const csv = (header: string[], rows: unknown[][]) => "\uFEFF" + [header.map(cell).join(","), ...rows.map((r) => r.map(cell).join(","))].join("\r\n");
const safe = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 120);

/**
 * Everything the accountant needs for one year of Ayelet's business: transactions CSV, VAT summary, every business
 * document as its original file, and one merged PDF of all of them in date order. Auth is enforced by middleware.
 */
export async function GET(req: Request) {
  const y = new URL(req.url).searchParams.get("year") ?? "";
  const year = /^\d{4}$/.test(y) ? Number(y) : new Date().getFullYear();

  const [txs, docs, rates] = await Promise.all([
    q<Record<string, unknown>>(
      `SELECT to_char(t.tx_date, 'YYYY-MM-DD') AS date, t.business_name, t.category,
          CASE WHEN t.is_income THEN 'הכנסה' ELSE 'הוצאה' END AS kind,
          CASE WHEN t.is_income THEN t.amount ELSE -t.amount END AS amount, d.doc_number, d.id AS doc_id, coalesce(br.label, t.category) AS label,
          CASE WHEN t.is_income THEN NULL ELSE coalesce(br.income_pct, 100) END AS income_pct, CASE WHEN t.is_income THEN NULL ELSE coalesce(br.vat_pct, 100) END AS vat_pct
       FROM transactions t JOIN tx_meta m USING (transaction_id)
       LEFT JOIN LATERAL (SELECT id, doc_number FROM documents WHERE transaction_id IN (t.transaction_id, m.business_group) ORDER BY id LIMIT 1) d ON true
       ${RULE_JOIN}
       WHERE m.is_business AND t.cashflow_month LIKE $1 ORDER BY t.tx_date`,
      [`${year}-%`],
    ),
    q<{ id: number; filename: string; mime: string; data: Buffer; encrypted: boolean; vendor: string | null; amount: string | null; d: string | null; doc_number: string | null }>(
      `SELECT d.id, d.filename, d.mime, d.data, d.encrypted, d.vendor, d.amount, to_char(coalesce(d.doc_date, t.tx_date, d.uploaded_at::date), 'YYYY-MM-DD') AS d, d.doc_number
       FROM documents d LEFT JOIN transactions t USING (transaction_id)
       WHERE d.is_business AND to_char(coalesce(d.doc_date, t.tx_date, d.uploaded_at::date), 'YYYY') = $1
       ORDER BY 7, d.id`,
      [String(year)],
    ),
    taxRates(),
  ]);
  const vat = vatReport(year, await businessTransactions(year), rates.vat);

  const zip = new JSZip();
  zip.file(
    `עסקאות-${year}.csv`,
    csv(["תאריך", "בית עסק", "קטגוריה", "סוג", "סכום", "סעיף", "אחוז הוצאה מוכרת", "אחוז מע״מ לקיזוז", "מס׳ חשבונית", "מסמך"], txs.map((r) => [r.date, r.business_name, r.category, r.kind, r.amount, r.label, r.income_pct, r.vat_pct, r.doc_number, r.doc_id ? `docs/${r.doc_id}` : "חסר"])),
  );
  zip.file(
    `מעמ-${year}.csv`,
    csv(
      ["תקופה", "מחזור כולל מע״מ", "מע״מ עסקאות", "מע״מ תשומות עם חשבונית", "לתשלום משוער", "שולם"],
      vat.map((p) => [p.label, p.turnover.toFixed(2), p.outputVat.toFixed(2), p.inputVatDocumented.toFixed(2), p.due.toFixed(2), (p.paid - p.refunds).toFixed(2)]),
    ),
  );

  const merged = await PDFDocument.create();
  const skipped: string[] = [];
  await audit("משתמש", "export-zip", null, `${docs.length} מסמכי עסק, ${year}`);
  for (const d of docs) {
    d.data = open(d.data, d.encrypted);
    zip.file(`docs/${d.id}-${safe(d.d ?? "")}-${safe(d.filename)}`, d.data);
    try {
      if (d.mime === "application/pdf") {
        const src = await PDFDocument.load(d.data, { ignoreEncryption: true });
        for (const page of await merged.copyPages(src, src.getPageIndices())) merged.addPage(page);
      } else if (d.mime === "image/jpeg" || d.mime === "image/png") {
        const img = d.mime === "image/png" ? await merged.embedPng(d.data) : await merged.embedJpg(d.data);
        const scale = Math.min(1, 560 / img.width, 800 / img.height);
        const page = merged.addPage([595, 842]);
        page.drawImage(img, { x: (595 - img.width * scale) / 2, y: 842 - 20 - img.height * scale, width: img.width * scale, height: img.height * scale });
      } else skipped.push(d.filename);
    } catch {
      skipped.push(d.filename);
    }
  }
  if (merged.getPageCount()) zip.file(`כל-המסמכים-${year}.pdf`, await merged.save());
  if (skipped.length) zip.file("לא-אוחדו.txt", `קבצים שלא אוחדו ל-PDF (נמצאים בתיקיית docs):\n${skipped.join("\n")}\n`);

  const body = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  return new Response(body as unknown as BodyInit, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="ayelet-business-${year}.zip"`,
      "Cache-Control": "private, no-store",
    },
  });
}
