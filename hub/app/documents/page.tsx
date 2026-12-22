import Form from "next/form";
import { Fragment } from "react";
import Link from "next/link";
import { q, q1 } from "@/lib/db";
import { dateLabel, ils } from "@/lib/format";
import { ocrConfigured } from "@/lib/ocr";
import { Chip, Empty, Money, PageHeader } from "@/components/ui";
import { Reveal } from "@/components/Reveal";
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

interface Candidate { transaction_id: string; tx_date: Date; business_name: string; amount: string; exact: boolean; taken: boolean }

const DOC_SQL = `SELECT d.id, d.filename, d.mime, d.size, d.doc_type, d.vendor, d.amount, to_char(d.doc_date, 'YYYY-MM-DD') AS doc_date, d.doc_number,
          to_char(d.expires_on, 'YYYY-MM-DD') AS expires_on, d.is_business, d.transaction_id, d.project_id, d.notes, d.ocr IS NOT NULL AS has_ocr,
          d.uploaded_at, t.business_name AS tx_name, t.amount AS tx_amount, t.tx_date
       FROM documents d LEFT JOIN transactions t USING (transaction_id)`;

export default async function DocumentsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const filter = sp.filter ?? "all";
  const type = sp.type && TYPES[sp.type] ? sp.type : "";
  const search = (sp.q ?? "").trim();
  const txId = sp.tx ?? "";
  const editId = Number(sp.edit) || null;
  const txSearch = (sp.txq ?? "").trim();

  const [docs, tx, projects, counts, edit] = await Promise.all([
    q<Doc>(
      `${DOC_SQL}
       WHERE d.id = $5 OR (($1 = '' OR d.doc_type = $1)
         AND ($2 = '' OR d.vendor ILIKE '%' || $2 || '%' OR d.filename ILIKE '%' || $2 || '%' OR d.notes ILIKE '%' || $2 || '%' OR d.doc_number ILIKE '%' || $2 || '%' OR d.ocr::text ILIKE '%' || $2 || '%' OR d.amount::text = $2 OR t.business_name ILIKE '%' || $2 || '%')
         AND ($3 = '' OR d.transaction_id = $3)
         AND CASE $4 WHEN 'unlinked' THEN d.transaction_id IS NULL AND d.doc_type IN ('receipt','invoice')
                     WHEN 'business' THEN d.is_business
                     WHEN 'expiring' THEN d.expires_on IS NOT NULL
                     ELSE true END)
       ORDER BY CASE WHEN $4 = 'expiring' THEN d.expires_on END, d.uploaded_at DESC LIMIT 200`,
      [type, search, txId, filter, editId],
    ),
    txId ? q1<{ transaction_id: string; business_name: string; amount: string; tx_date: Date; is_income: boolean }>("SELECT transaction_id, business_name, amount, tx_date, is_income FROM transactions WHERE transaction_id = $1", [txId]) : undefined,
    q<{ id: number; name: string }>("SELECT id, name FROM projects ORDER BY name"),
    q1<{ total: string; unlinked: string; business: string; bytes: string }>(
      `SELECT count(*) AS total, count(*) FILTER (WHERE transaction_id IS NULL AND doc_type IN ('receipt','invoice')) AS unlinked,
          count(*) FILTER (WHERE is_business) AS business, coalesce(sum(size), 0) AS bytes FROM documents`,
    ),
    editId ? q1<Doc>(`${DOC_SQL} WHERE d.id = $1`, [editId]) : undefined,
  ]);

  const [candidates, suggested, fitting] = await Promise.all([
    edit && !edit.transaction_id ? findCandidates(edit, txSearch) : [],
    suggestions(docs.filter((d) => !d.transaction_id && d.amount && d.doc_date).map((d) => d.id)),
    tx ? q<{ id: number; vendor: string | null; filename: string; amount: string | null; doc_date: string | null }>(
      `SELECT id, vendor, filename, amount, to_char(doc_date, 'YYYY-MM-DD') AS doc_date FROM documents
       WHERE transaction_id IS NULL AND (amount IS NULL OR abs(amount - $1) <= greatest(2, $1 * 0.03))
       ORDER BY amount IS NULL, abs(coalesce(doc_date, uploaded_at::date) - $2::date) LIMIT 8`, [tx.amount, tx.tx_date]) : [],
  ]);
  const href = (patch: Record<string, string | number | null>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ filter, type, q: search, tx: txId, ...patch })) if (v && v !== "all") p.set(k, String(v));
    const s = p.toString();
    return s ? `/documents?${s}` : "/documents";
  };
  const FILTERS = [["all", `הכול (${counts?.total ?? 0})`], ["unlinked", `לא מקושרים (${counts?.unlinked ?? 0})`], ["business", `עסקיים (${counts?.business ?? 0})`], ["expiring", "עם תוקף"]];

  const editor = edit ? (
    <Reveal key={edit.id}>
          <div className="mb-3 flex items-center justify-between">
            <div className="card-title !mb-0">עריכה: {edit.filename}</div>
            <div className="flex gap-2"><a className="btn-ghost" href={`/api/documents/${edit.id}`} target="_blank">פתח קובץ</a><Link scroll={false} className="btn-ghost" href={href({ edit: null })}>סגור</Link></div>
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
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span><Chip tone="pos">מקושר</Chip> <b>{edit.tx_name}</b> · {ils(edit.tx_amount)} · {dateLabel(edit.tx_date)}</span>
                <form action={linkDocument}><input type="hidden" name="id" value={edit.id} /><input type="hidden" name="transaction_id" value="" /><Submit className="btn-danger">נתק</Submit></form>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm font-medium">{txSearch ? `תוצאות עבור ״${txSearch}״` : "לאיזו עסקה המסמך שייך?"}</div>
                  <Form action="/documents" scroll={false} className="flex gap-1">
                    {Object.entries({ filter: filter === "all" ? "" : filter, type, q: search, edit: String(edit.id) }).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
                    <input name="txq" defaultValue={txSearch} placeholder="חיפוש עסקה: שם או סכום" aria-label="חיפוש עסקה" className="input !w-52 !py-1.5" />
                    <button className="btn-ghost">חפש</button>
                  </Form>
                </div>
                {candidates.length ? (
                  <ul className="mt-2 divide-y divide-line/70 text-sm">
                    {candidates.map((c) => (
                      <li key={c.transaction_id} className="flex items-center justify-between gap-2 py-1.5">
                        <span>{dateLabel(c.tx_date)} · {c.business_name || "—"} · <Money value={Number(c.amount)} /> {c.exact ? <Chip tone="pos">סכום זהה</Chip> : null} {c.taken ? <Chip>כבר יש מסמך</Chip> : null}</span>
                        <form action={linkDocument}><input type="hidden" name="id" value={edit.id} /><input type="hidden" name="transaction_id" value={c.transaction_id} /><Submit className="btn-ghost" pendingText="מקשר…">קשר</Submit></form>
                      </li>
                    ))}
                  </ul>
                ) : <p className="mt-2 text-sm text-muted">{txSearch ? "לא נמצאו עסקאות. נסו חלק מהשם, או את הסכום המדויק." : "אין עסקה דומה בסכום ובתאריך. חפשו לפי שם בית העסק או הסכום."}</p>}
              </>
            )}
          </div>
    </Reveal>
  ) : null;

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
            {tx ? <Link scroll={false} href="/documents" className="btn-ghost !py-2">ביטול</Link> : null}
          </div>
        </ActionForm>
        {tx && fitting.length ? (
          <div className="mt-4 border-t border-line pt-3">
            <div className="text-sm font-medium">או קשרו מסמך שכבר בכספת</div>
            <ul className="mt-1 divide-y divide-line/70 text-sm">
              {fitting.map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-2 py-1.5">
                  <a href={`/api/documents/${d.id}`} target="_blank" className="hover:text-brand">{d.vendor || d.filename} · {dateLabel(d.doc_date)} · {d.amount ? ils(d.amount) : "בלי סכום"}</a>
                  <form action={linkDocument}><input type="hidden" name="id" value={d.id} /><input type="hidden" name="transaction_id" value={tx.transaction_id} /><Submit className="btn-ghost" pendingText="מקשר…">קשר</Submit></form>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <p className="mt-2 text-xs text-muted">
          {ocrConfigured()
            ? "ספק, סכום, תאריך ומספר חשבונית מזוהים אוטומטית, ומסמך שמתאים לעסקה אחת בלבד (סכום זהה, עד 10 ימים) מקושר אליה."
            : "זיהוי אוטומטי (OCR) כבוי — לא הוגדר GOOGLE_AI_API_KEY. אפשר להזין את הפרטים ידנית."}
        </p>
      </div>

      {edit && !docs.some((d) => d.id === edit.id) ? <div className="card mb-4 border-brand">{editor}</div> : null}

      <div className="card">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1">
            {FILTERS.map(([f, label]) => <Link scroll={false} key={f} href={href({ filter: f, edit: null })} className={`rounded-lg px-2.5 py-1 text-xs ${filter === f ? "bg-brand text-white" : "bg-paper text-muted hover:text-ink"}`}>{label}</Link>)}
            <span className="mx-1 text-line">|</span>
            {Object.entries(TYPES).map(([k, v]) => <Link scroll={false} key={k} href={href({ type: type === k ? null : k, edit: null })} className={`rounded-lg px-2.5 py-1 text-xs ${type === k ? "bg-brand-soft font-medium text-brand-dark" : "text-muted hover:text-ink"}`}>{v}</Link>)}
          </div>
          <Form action="/documents" scroll={false} className="flex gap-1">
            {filter !== "all" ? <input type="hidden" name="filter" value={filter} /> : null}
            <input name="q" defaultValue={search} placeholder="חיפוש ספק / קובץ / מספר" className="input !w-52 !py-1.5" />
            <button className="btn-ghost">חפש</button>
          </Form>
        </div>
        {docs.length ? (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>מסמך</th><th className="max-sm:hidden">סוג</th><th>תאריך</th><th className="!text-end">סכום</th><th>עסקה מקושרת</th><th>תוקף</th><th /></tr></thead>
              <tbody>
                {docs.map((d) => {
                  const soon = d.expires_on && new Date(d.expires_on).getTime() - Date.now() < 45 * 86_400_000;
                  return (
                    <Fragment key={d.id}><tr className={d.id === editId ? "bg-brand-soft/50" : ""}>
                      <td><a href={`/api/documents/${d.id}`} target="_blank" className="font-medium hover:text-brand">{d.vendor || d.filename}</a><div className="max-w-72 truncate text-xs text-muted">{[d.doc_number ? `מס׳ ${d.doc_number}` : "", d.vendor ? d.filename : ""].filter(Boolean).join(" · ")}</div></td>
                      <td className="max-sm:hidden"><Chip>{TYPES[d.doc_type] ?? d.doc_type}</Chip> {d.is_business ? <Chip tone="brand">עסק</Chip> : null}</td>
                      <td className="num">{dateLabel(d.doc_date)}</td>
                      <td className="text-end">{d.amount ? <Money value={Number(d.amount)} /> : <span className="text-slate-300">—</span>}</td>
                      <td>{d.transaction_id ? <span className="text-xs">{d.tx_name} · {dateLabel(d.tx_date)}</span> : ["receipt", "invoice"].includes(d.doc_type) ? (
                        suggested.has(d.id) ? (
                          <form action={linkDocument} className="flex items-center gap-2 text-xs">
                            <input type="hidden" name="id" value={d.id} /><input type="hidden" name="transaction_id" value={suggested.get(d.id)!.transaction_id} />
                            <span className="text-muted">{suggested.get(d.id)!.business_name} · {dateLabel(suggested.get(d.id)!.tx_date)}?</span>
                            <Submit className="btn-ghost" pendingText="מקשר…">קשר</Submit>
                          </form>
                        ) : <Chip tone="warn">לא מקושר</Chip>
                      ) : <span className="text-slate-300">—</span>}</td>
                      <td>{d.expires_on ? <Chip tone={soon ? "neg" : "muted"}>{dateLabel(d.expires_on)}</Chip> : null}</td>
                      <td className="whitespace-nowrap text-end">
                        <Link scroll={false} href={href({ edit: d.id === editId ? null : d.id })} className="btn-ghost">{d.id === editId ? "סגור" : d.transaction_id ? "ערוך" : "ערוך / קשר"}</Link>
                        <form action={deleteDocument} className="inline"><input type="hidden" name="id" value={d.id} /><button className="btn-danger">מחק</button></form>
                      </td>
                    </tr>
                    {d.id === editId ? <tr><td colSpan={7} className="!p-0"><div className="border-y-2 border-brand bg-white p-4">{editor}</div></td></tr> : null}
                    </Fragment>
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

/** Charges a document may belong to: by free search when given, otherwise near its amount and date. */
async function findCandidates(d: Doc, search: string): Promise<Candidate[]> {
  const amount = d.amount ? Number(d.amount) : null;
  const taken = "EXISTS (SELECT 1 FROM documents x WHERE x.transaction_id = t.transaction_id) AS taken";
  if (search) {
    const sum = Number(search.replace(/[₪,\s]/g, ""));
    return q<Candidate>(
      `SELECT t.transaction_id, t.tx_date, t.business_name, t.amount, ($1::numeric IS NOT NULL AND abs(t.amount - $1) <= 0.5) AS exact, ${taken}
       FROM transactions t WHERE t.business_name ILIKE '%' || $2 || '%' OR abs(t.amount - $3::numeric) <= 1
       ORDER BY abs(t.tx_date - coalesce($4::date, current_date)), t.tx_date DESC LIMIT 12`,
      [amount, search, sum > 0 ? sum : null, d.doc_date],
    );
  }
  if (!amount && !d.doc_date) return [];
  return q<Candidate>(
    `SELECT t.transaction_id, t.tx_date, t.business_name, t.amount, ($1::numeric IS NOT NULL AND abs(t.amount - $1) <= 0.5) AS exact, ${taken}
     FROM transactions t
     WHERE ($1::numeric IS NULL OR abs(t.amount - $1) <= greatest(2, $1 * 0.05))
       AND ($2::date IS NULL OR t.tx_date BETWEEN $2::date - 20 AND $2::date + 60)
       AND ($1::numeric IS NOT NULL OR t.tx_date BETWEEN $2::date - 3 AND $2::date + 3)
     ORDER BY exact DESC, taken, abs(t.tx_date - coalesce($2::date, t.tx_date)), t.tx_date DESC LIMIT 10`,
    [amount, d.doc_date],
  );
}

/** For the list: the free charge with the same amount closest to each document's date. */
async function suggestions(ids: number[]): Promise<Map<number, { transaction_id: string; business_name: string; tx_date: Date }>> {
  if (!ids.length) return new Map();
  const rows = await q<{ id: number; transaction_id: string; business_name: string; tx_date: Date }>(
    `SELECT d.id, c.* FROM documents d JOIN LATERAL (
       SELECT t.transaction_id, t.business_name, t.tx_date FROM transactions t
       WHERE abs(t.amount - d.amount) <= greatest(1, d.amount * 0.01) AND t.tx_date BETWEEN d.doc_date - 10 AND d.doc_date + 45
         AND NOT EXISTS (SELECT 1 FROM documents x WHERE x.transaction_id = t.transaction_id)
       ORDER BY abs(t.amount - d.amount) > 0.5, abs(t.tx_date - d.doc_date) LIMIT 1) c ON true
     WHERE d.id = ANY($1::int[])`,
    [ids],
  );
  return new Map(rows.map((r) => [r.id, r]));
}
