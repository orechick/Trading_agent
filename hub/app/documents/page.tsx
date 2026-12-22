import Link from "next/link";
import { q, q1 } from "@/lib/db";
import { dateLabel, ils } from "@/lib/format";
import { ocrConfigured } from "@/lib/ocr";
import { Chip, Empty, Money, PageHeader } from "@/components/ui";
import { Submit } from "@/components/Submit";
import { ActionForm } from "@/components/ActionForm";
import { deleteDocument, linkDocument, updateDocument, uploadDocuments } from "@/lib/actions";

const TYPES: Record<string, string> = { receipt: "קבלה", invoice: "חשבונית", vehicle: "רכב", contract: "חוזה / פוליסה", other: "אחר" };

interface Doc {
  id: number;
  filename: string;
  mime: string;
  size: number;
  doc_type: string;
  vendor: string | null;
  amount: string | null;
  doc_date: string | null;
  doc_number: string | null;
  expires_on: string | null;
  is_business: boolean;
  transaction_id: string | null;
  project_id: number | null;
  notes: string | null;
  has_ocr: boolean;
  uploaded_at: Date;
  tx_name: string | null;
  tx_amount: string | null;
  tx_date: Date | null;
}

interface Candidate { transaction_id: string; tx_date: Date; business_name: string; amount: string; exact: boolean }

export default async function DocumentsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const filter = sp.filter ?? "all";
  const type = sp.type && TYPES[sp.type] ? sp.type : "";
  const search = (sp.q ?? "").trim();
  const txId = sp.tx ?? "";
  const editId = Number(sp.edit) || null;

  const [docs, tx, projects, counts] = await Promise.all([
    q<Doc>(
      `SELECT d.id, d.filename, d.mime, d.size, d.doc_type, d.vendor, d.amount, to_char(d.doc_date, 'YYYY-MM-DD') AS doc_date, d.doc_number,
          to_char(d.expires_on, 'YYYY-MM-DD') AS expires_on, d.is_business, d.transaction_id, d.project_id, d.notes, d.ocr IS NOT NULL AS has_ocr,
          d.uploaded_at, t.business_name AS tx_name, t.amount AS tx_amount, t.tx_date
       FROM documents d LEFT JOIN transactions t USING (transaction_id)
       WHERE ($1 = '' OR d.doc_type = $1)
         AND ($2 = '' OR d.vendor ILIKE '%' || $2 || '%' OR d.filename ILIKE '%' || $2 || '%' OR d.notes ILIKE '%' || $2 || '%' OR d.doc_number ILIKE '%' || $2 || '%' OR d.ocr::text ILIKE '%' || $2 || '%' OR d.amount::text = $2 OR t.business_name ILIKE '%' || $2 || '%')
         AND ($3 = '' OR d.transaction_id = $3)
         AND CASE $4 WHEN 'unlinked' THEN d.transaction_id IS NULL AND d.doc_type IN ('receipt','invoice')
                     WHEN 'business' THEN d.is_business
                     WHEN 'expiring' THEN d.expires_on IS NOT NULL
                     ELSE true END
       ORDER BY CASE WHEN $4 = 'expiring' THEN d.expires_on END, d.uploaded_at DESC LIMIT 200`,
      [type, search, txId, filter],
    ),
    txId ? q1<{ transaction_id: string; business_name: string; amount: string; tx_date: Date; is_income: boolean }>("SELECT transaction_id, business_name, amount, tx_date, is_income FROM transactions WHERE transaction_id = $1", [txId]) : undefined,
    q<{ id: number; name: string }>("SELECT id, name FROM projects ORDER BY name"),
    q1<{ total: string; unlinked: string; business: string; bytes: string }>(
      `SELECT count(*) AS total, count(*) FILTER (WHERE transaction_id IS NULL AND doc_type IN ('receipt','invoice')) AS unlinked,
          count(*) FILTER (WHERE is_business) AS business, coalesce(sum(size), 0) AS bytes FROM documents`,
    ),
  ]);

  const edit = editId ? docs.find((d) => d.id === editId) : undefined;
  const candidates = edit && !edit.transaction_id ? await findCandidates(edit) : [];
  const href = (patch: Record<string, string | number | null>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ filter, type, q: search, tx: txId, ...patch })) if (v && v !== "all") p.set(k, String(v));
    const s = p.toString();
    return s ? `/documents?${s}` : "/documents";
  };
  const FILTERS = [["all", `הכול (${counts?.total ?? 0})`], ["unlinked", `לא מקושרים (${counts?.unlinked ?? 0})`], ["business", `עסקיים (${counts?.business ?? 0})`], ["expiring", "עם תוקף"]];

  return (
    <>
      <PageHeader title="כספת מסמכים" subtitle={`קבלות, חשבוניות, מסמכי רכב וחוזים · ${((Number(counts?.bytes ?? 0)) / 1_048_576).toFixed(1)}MB בשימוש`} />

      <div className="card mb-4">
        <div className="card-title">{tx ? `צירוף מסמך לעסקה: ${tx.business_name} · ${ils(tx.amount)} · ${dateLabel(tx.tx_date)}` : "העלאת מסמכים"}</div>
        <ActionForm action={uploadDocuments} className="">
          <div className="flex flex-wrap items-end gap-2">
            {tx ? <input type="hidden" name="transaction_id" value={tx.transaction_id} /> : null}
            <div className="min-w-64 flex-1"><label className="label">קבצים (תמונה / PDF, עד 12MB לקובץ)</label><input name="files" type="file" multiple accept="image/*,application/pdf" className="input" required /></div>
            <div><label className="label">סוג</label><select name="doc_type" className="input"><option value="">זיהוי אוטומטי</option>{Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
            <label className="flex items-center gap-1.5 pb-2 text-sm"><input type="checkbox" name="is_business" value="1" /> שייך לעסק</label>
            <Submit pendingText="מעלה ומפענח…">העלה</Submit>
            {tx ? <Link href="/documents" className="btn-ghost !py-2">ביטול</Link> : null}
          </div>
        </ActionForm>
        <p className="mt-2 text-xs text-muted">
          {ocrConfigured()
            ? "ספק, סכום, תאריך ומספר חשבונית מזוהים אוטומטית, ומסמך שמתאים לעסקה אחת בלבד (סכום זהה, עד 10 ימים) מקושר אליה."
            : "זיהוי אוטומטי (OCR) כבוי — לא הוגדר GOOGLE_AI_API_KEY. אפשר להזין את הפרטים ידנית."}
        </p>
      </div>

      {edit ? (
        <div className="card mb-4 border-brand">
          <div className="mb-3 flex items-center justify-between">
            <div className="card-title !mb-0">עריכה: {edit.filename}</div>
            <div className="flex gap-2"><a className="btn-ghost" href={`/api/documents/${edit.id}`} target="_blank">פתח קובץ</a><Link className="btn-ghost" href={href({ edit: null })}>סגור</Link></div>
          </div>
          <form action={updateDocument} className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
            <input type="hidden" name="id" value={edit.id} />
            <div><label className="label">סוג</label><select name="doc_type" defaultValue={edit.doc_type} className="input">{Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
            <div className="col-span-2"><label className="label">ספק</label><input name="vendor" defaultValue={edit.vendor ?? ""} className="input" /></div>
            <div><label className="label">סכום</label><input name="amount" type="number" step="any" min="0" defaultValue={edit.amount ?? ""} className="input" /></div>
            <div><label className="label">תאריך</label><input name="doc_date" type="date" defaultValue={edit.doc_date ?? ""} className="input" /></div>
            <div><label className="label">מס׳ מסמך</label><input name="doc_number" defaultValue={edit.doc_number ?? ""} className="input" /></div>
            <div><label className="label">תוקף עד</label><input name="expires_on" type="date" defaultValue={edit.expires_on ?? ""} className="input" /></div>
            <div><label className="label">פרויקט</label><select name="project_id" defaultValue={edit.project_id ?? ""} className="input"><option value="">—</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
            <div className="col-span-2 sm:col-span-3"><label className="label">הערות</label><input name="notes" defaultValue={edit.notes ?? ""} className="input" /></div>
            <label className="flex items-center gap-1.5 pt-5 text-sm"><input type="checkbox" name="is_business" value="1" defaultChecked={edit.is_business} /> שייך לעסק</label>
            <div className="flex items-end"><Submit>שמור</Submit></div>
          </form>
          <div className="mt-4 border-t border-line pt-3">
            {edit.transaction_id ? (
              <div className="flex items-center justify-between text-sm">
                <span>מקושר לעסקה: <b>{edit.tx_name}</b> · {ils(edit.tx_amount)} · {dateLabel(edit.tx_date)}</span>
                <form action={linkDocument}><input type="hidden" name="id" value={edit.id} /><input type="hidden" name="transaction_id" value="" /><button className="btn-danger">נתק</button></form>
              </div>
            ) : (
              <>
                <div className="text-xs font-medium text-muted">עסקאות מתאימות (לפי סכום ותאריך)</div>
                {candidates.length ? (
                  <ul className="mt-1 space-y-1 text-sm">
                    {candidates.map((c) => (
                      <li key={c.transaction_id} className="flex items-center justify-between gap-2">
                        <span>{dateLabel(c.tx_date)} · {c.business_name} · <Money value={Number(c.amount)} /> {c.exact ? <Chip tone="pos">סכום זהה</Chip> : null}</span>
                        <form action={linkDocument}><input type="hidden" name="id" value={edit.id} /><input type="hidden" name="transaction_id" value={c.transaction_id} /><button className="btn-ghost">קשר</button></form>
                      </li>
                    ))}
                  </ul>
                ) : <p className="mt-1 text-sm text-muted">לא נמצאו התאמות. מלאו סכום ותאריך ושמרו, או צרפו את המסמך ישירות מתוך מסך התזרים החודשי.</p>}
              </>
            )}
          </div>
        </div>
      ) : null}

      <div className="card">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1">
            {FILTERS.map(([f, label]) => <Link key={f} href={href({ filter: f, edit: null })} className={`rounded-lg px-2.5 py-1 text-xs ${filter === f ? "bg-brand text-white" : "bg-paper text-muted hover:text-ink"}`}>{label}</Link>)}
            <span className="mx-1 text-line">|</span>
            {Object.entries(TYPES).map(([k, v]) => <Link key={k} href={href({ type: type === k ? null : k, edit: null })} className={`rounded-lg px-2.5 py-1 text-xs ${type === k ? "bg-brand-soft font-medium text-brand-dark" : "text-muted hover:text-ink"}`}>{v}</Link>)}
          </div>
          <form action="/documents" className="flex gap-1">
            {filter !== "all" ? <input type="hidden" name="filter" value={filter} /> : null}
            <input name="q" defaultValue={search} placeholder="חיפוש ספק / קובץ / מספר" className="input !w-52 !py-1.5" />
            <button className="btn-ghost">חפש</button>
          </form>
        </div>
        {docs.length ? (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>מסמך</th><th className="max-sm:hidden">סוג</th><th>תאריך</th><th className="!text-end">סכום</th><th>עסקה מקושרת</th><th>תוקף</th><th /></tr></thead>
              <tbody>
                {docs.map((d) => {
                  const soon = d.expires_on && new Date(d.expires_on).getTime() - Date.now() < 45 * 86_400_000;
                  return (
                    <tr key={d.id} className={d.id === editId ? "bg-brand-soft/50" : ""}>
                      <td><a href={`/api/documents/${d.id}`} target="_blank" className="font-medium hover:text-brand">{d.vendor || d.filename}</a><div className="max-w-72 truncate text-xs text-muted">{[d.doc_number ? `מס׳ ${d.doc_number}` : "", d.vendor ? d.filename : ""].filter(Boolean).join(" · ")}</div></td>
                      <td className="max-sm:hidden"><Chip>{TYPES[d.doc_type] ?? d.doc_type}</Chip> {d.is_business ? <Chip tone="brand">עסק</Chip> : null}</td>
                      <td className="num">{dateLabel(d.doc_date)}</td>
                      <td className="text-end">{d.amount ? <Money value={Number(d.amount)} /> : <span className="text-slate-300">—</span>}</td>
                      <td>{d.transaction_id ? <span className="text-xs">{d.tx_name} · {dateLabel(d.tx_date)}</span> : ["receipt", "invoice"].includes(d.doc_type) ? <Chip tone="warn">לא מקושר</Chip> : <span className="text-slate-300">—</span>}</td>
                      <td>{d.expires_on ? <Chip tone={soon ? "neg" : "muted"}>{dateLabel(d.expires_on)}</Chip> : null}</td>
                      <td className="whitespace-nowrap text-end">
                        <Link href={href({ edit: d.id })} className="btn-ghost">ערוך / קשר</Link>
                        <form action={deleteDocument} className="inline"><input type="hidden" name="id" value={d.id} /><button className="btn-danger">מחק</button></form>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <Empty>אין מסמכים להצגה</Empty>}
      </div>
    </>
  );
}

async function findCandidates(d: Doc): Promise<Candidate[]> {
  const amount = d.amount ? Number(d.amount) : null;
  if (!amount && !d.doc_date) return [];
  return q<Candidate>(
    `SELECT t.transaction_id, t.tx_date, t.business_name, t.amount, ($1::numeric IS NOT NULL AND abs(t.amount - $1) <= 0.5) AS exact
     FROM transactions t
     WHERE NOT EXISTS (SELECT 1 FROM documents x WHERE x.transaction_id = t.transaction_id)
       AND ($1::numeric IS NULL OR abs(t.amount - $1) <= greatest(1, $1 * 0.03))
       AND ($2::date IS NULL OR t.tx_date BETWEEN $2::date - 7 AND $2::date + 35)
       AND ($1::numeric IS NOT NULL OR t.tx_date BETWEEN $2::date - 2 AND $2::date + 2)
     ORDER BY exact DESC, abs(t.tx_date - coalesce($2::date, t.tx_date)), t.tx_date DESC LIMIT 8`,
    [amount, d.doc_date],
  );
}
