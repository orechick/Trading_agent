import { Chip, Empty, Fold, PageHeader, Stat } from "@/components/ui";
import { q } from "@/lib/db";
import { dateLabel, num, stampLabel } from "@/lib/format";
import { VAULT_CATEGORIES, vaultReady } from "@/lib/vault";

const ACTION: Record<string, string> = {
  login: "כניסה", "login-failed": "ניסיון כניסה שנכשל", view: "פתיחת קובץ", store: "שמירת קובץ", delete: "מחיקת קובץ", backup: "הורדת גיבוי", "export-zip": "ייצוא מסמכי העסק", "new-code": "קוד חיבור חדש", "encrypt-all": "הצפנת קבצים",
};

export default async function VaultPage() {
  const [files, [sum], log] = await Promise.all([
    q<{ id: number; filename: string; category: keyof typeof VAULT_CATEGORIES; provider: string | null; tax_year: number | null; doc_date: string | null; uploaded_at: Date }>(
      "SELECT id, filename, coalesce(vault_category, 'other') AS category, provider, tax_year, to_char(doc_date, 'YYYY-MM-DD') AS doc_date, uploaded_at FROM documents WHERE source = 'vault' ORDER BY uploaded_at DESC LIMIT 200"),
    q<{ all: string; encrypted: string }>("SELECT count(*) AS all, count(*) FILTER (WHERE encrypted) AS encrypted FROM documents"),
    q<{ id: number; at: Date; actor: string; action: string; detail: string | null }>("SELECT id, at, actor, action, detail FROM vault_audit ORDER BY id DESC LIMIT 60"),
  ]);
  const open = Number(sum.all) - Number(sum.encrypted);
  return (
    <>
      <PageHeader title="כספת" subtitle="מסמכי המקור, מי ניגש אליהם, ואיך הם מוגנים" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Stat label="קבצים מוצפנים" value={`${num(sum.encrypted)} מתוך ${num(sum.all)}`} tone={open ? "neg" : "pos"} hint={open ? "חלק מהקבצים עוד לא מוצפנים" : "כולל קבלות וחשבוניות"} />
        <Stat label="מפתח הצפנה" value={vaultReady() ? "מוגדר" : "חסר"} tone={vaultReady() ? "pos" : "neg"} hint="נשמר בנפרד ממסד הנתונים" />
        <Stat label="מסמכי מקור" value={num(files.length)} hint="דוחות ואישורים מ-Muse" />
      </div>
      <div className="card mt-4 overflow-x-auto">
        <div className="card-title">מסמכי מקור</div>
        {files.length ? (
          <table className="tbl"><thead><tr><th>מסמך</th><th>סוג</th><th>שנת מס</th><th>תאריך</th></tr></thead><tbody>
            {files.map((f) => <tr key={f.id}><td><a className="font-medium hover:text-brand" href={`/api/documents/${f.id}`} target="_blank"><bdi>{f.filename}</bdi></a><div className="text-xs text-muted">{f.provider}</div></td><td><Chip>{VAULT_CATEGORIES[f.category] ?? "אחר"}</Chip></td><td>{f.tax_year ?? "—"}</td><td className="num">{dateLabel(f.doc_date) || stampLabel(f.uploaded_at)}</td></tr>)}
          </tbody></table>
        ) : <Empty>עוד לא התקבלו מסמכים מ-<bdi>Muse</bdi>.</Empty>}
      </div>
      <Fold title="איך זה מוגן, ומה עדיין לא" className="mt-4">
        <ul className="list-disc space-y-1.5 ps-5 text-sm">
          <li>כל קובץ מוצפן לפני השמירה (<bdi>AES-256-GCM</bdi>). במסד הנתונים ובגיבויים יש רק קבצים מוצפנים.</li>
          <li>אין קישורים ציבוריים. קובץ נפתח רק אחרי כניסה עם סיסמה, וקוד של <bdi>Muse</bdi> יכול לשלוח קבצים אבל לא לפתוח אותם.</li>
          <li>שש סיסמאות שגויות חוסמות כניסה לרבע שעה, והכניסה פגה אחרי 14 יום.</li>
          <li><b>לא מוצפן:</b> שמות הקבצים, הסכומים והיתרות עצמם. הם נחוצים לחישובים.</li>
          <li><b>חסר:</b> אימות דו-שלבי. מי שיודע את הסיסמה רואה הכול.</li>
          <li><b>חשוב:</b> בלי מפתח ההצפנה אי אפשר לפתוח את הקבצים, גם מגיבוי. שמרו עותק שלו במנהל הסיסמאות.</li>
        </ul>
      </Fold>
      <Fold title="יומן גישה" className="mt-4">
        {log.length ? <ul className="divide-y divide-line text-sm">{log.map((l) => <li key={l.id} className="flex flex-wrap justify-between gap-x-4 py-2"><span>{ACTION[l.action] ?? l.action}{l.detail ? <span className="text-muted"> · <bdi>{l.detail}</bdi></span> : null}</span><span className="text-xs text-muted"><bdi>{l.actor}</bdi> · {dateLabel(l.at)} {stampLabel(l.at).replace(/^היום /, "")}</span></li>)}</ul> : <p className="text-sm text-muted">היומן ריק.</p>}
      </Fold>
    </>
  );
}
