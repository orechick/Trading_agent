import { q } from "@/lib/db";
import { RULE_JOIN } from "@/lib/rules";

export const dynamic = "force-dynamic";

const cell = (v: unknown) => {
  let s = v == null ? "" : String(v);
  // Neutralise spreadsheet formulas: bank descriptions are free text.
  if (!/^-?\d+(\.\d+)?$/.test(s) && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};

export async function GET(req: Request) {
  const y = new URL(req.url).searchParams.get("year") ?? "";
  const year = /^\d{4}$/.test(y) ? y : String(new Date().getFullYear());
  const rows = await q<Record<string, unknown>>(
    `SELECT to_char(t.tx_date, 'YYYY-MM-DD') AS date, t.cashflow_month, t.business_name, t.category,
        CASE WHEN t.is_income THEN 'הכנסה' ELSE 'הוצאה' END AS kind,
        CASE WHEN t.is_income THEN t.amount ELSE -t.amount END AS amount,
        t.source, coalesce(br.label, t.category) AS label, CASE WHEN t.is_income THEN NULL ELSE coalesce(br.income_pct, 100) END AS income_pct, CASE WHEN t.is_income THEN NULL ELSE coalesce(br.vat_pct, 100) END AS vat_pct, d.doc_number, d.filename, t.transaction_id
     FROM transactions t JOIN tx_meta m USING (transaction_id)
     LEFT JOIN LATERAL (SELECT doc_number, filename FROM documents WHERE transaction_id IN (t.transaction_id, m.business_group) ORDER BY id LIMIT 1) d ON true
     ${RULE_JOIN}
     WHERE m.is_business AND t.cashflow_month LIKE $1 ORDER BY t.tx_date`,
    [`${year}-%`],
  );
  const header = ["תאריך", "חודש תזרים", "בית עסק", "קטגוריה", "סוג", "סכום", "אמצעי תשלום", "סעיף", "אחוז הוצאה מוכרת", "אחוז מע״מ לקיזוז", "מס׳ חשבונית", "קובץ", "מזהה עסקה RiseUp"];
  const keys = ["date", "cashflow_month", "business_name", "category", "kind", "amount", "source", "label", "income_pct", "vat_pct", "doc_number", "filename", "transaction_id"];
  const csv = "\uFEFF" + [header.map(cell).join(","), ...rows.map((r) => keys.map((k) => cell(r[k])).join(","))].join("\r\n");
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="ayelet-business-${year}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}
