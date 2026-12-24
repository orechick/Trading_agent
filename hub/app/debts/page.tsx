import { ActionForm } from "@/components/ActionForm";
import { Submit } from "@/components/Submit";
import { Fold, Money, PageHeader, Stat } from "@/components/ui";
import { closeLoan, saveLoan } from "@/lib/actions";
import { q } from "@/lib/db";
import { dateLabel, ils } from "@/lib/format";
import { LOAN_KINDS, debtGaps, type Debt } from "@/lib/loans";
import { netWorth, stamps } from "@/lib/queries";

function LoanForm({ d }: { d?: Debt }) {
  return (
    <ActionForm action={saveLoan}>
      {d?.id ? <input type="hidden" name="id" value={d.id} /> : null}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <label><span className="label">שם</span><input name="name" defaultValue={d?.name} className="input" required /></label>
        <label><span className="label">מלווה</span><input name="lender" defaultValue={d?.lender} className="input" /></label>
        <label><span className="label">סוג</span><select name="kind" defaultValue={d?.kind ?? "bank"} className="input">{Object.entries(LOAN_KINDS).filter(([k]) => k !== "mortgage").map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label><span className="label">יתרה ב-₪</span><input name="balance" inputMode="decimal" defaultValue={d?.balance ?? ""} className="input" /></label>
        <label><span className="label">ריבית שנתית %</span><input name="rate_pct" inputMode="decimal" defaultValue={d?.rate_pct ?? ""} className="input" /></label>
        <label><span className="label">החזר חודשי ב-₪</span><input name="monthly_payment" inputMode="decimal" defaultValue={d?.monthly_payment ?? ""} className="input" /></label>
        <label><span className="label">מועד סיום</span><input name="end_on" type="date" defaultValue={d?.end_on ?? ""} className="input" /></label>
        <div className="flex items-end"><Submit>שמור</Submit></div>
      </div>
    </ActionForm>
  );
}

export default async function DebtsPage() {
  const [nw, at, changes] = await Promise.all([
    netWorth(),
    stamps(),
    q<{ id: number; label: string; before_pct: string; after_pct: string; day: string }>("SELECT id, label, before_pct, after_pct, to_char(noticed_on, 'YYYY-MM-DD') AS day FROM rate_changes ORDER BY id DESC LIMIT 12"),
  ]);
  const unknown = nw.debts.filter((d) => d.balance === null);
  const own = nw.debts.filter((d) => d.id !== null);
  // A year's interest at today's rates, over the debts whose rate is known.
  const interest = nw.debts.reduce((s, d) => s + ((d.balance ?? 0) * (d.rate_pct ?? 0)) / 100, 0);
  return (
    <>
      <PageHeader title="חובות" subtitle="כל מה שצריך להחזיר, והשפעתו על השווי הנקי" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="שווי ברוטו" value={ils(nw.assets)} hint="כל הנכסים" updated={at.netWorth} />
        <Stat label="חובות" value={ils(nw.liabilities)} tone="neg" hint={unknown.length ? `לא כולל ${unknown.length === 1 ? "חוב אחד שהיתרה שלו חסרה" : `${unknown.length} חובות שהיתרה שלהם חסרה`}` : "כל היתרות ידועות"} />
        <Stat label="שווי נקי" value={ils(nw.net)} hint="נכסים פחות חובות" />
        <Stat label="ריבית לשנה, בערך" value={ils(interest)} hint="לפי הריביות הידועות היום" />
      </div>

      <div className="card mt-4 overflow-x-auto">
        <table className="tbl">
          <thead><tr><th>חוב</th><th className="!text-end">יתרה</th><th>ריבית</th><th className="!text-end">החזר חודשי</th><th>סיום</th><th>נכון ל-</th></tr></thead>
          <tbody>
            {nw.debts.map((d) => {
              const gaps = debtGaps(d);
              return (
                <tr key={d.key}>
                  <td className="min-w-48"><div className="font-medium"><bdi>{d.name}</bdi></div><div className="text-xs text-muted">{[d.lender, d.note].filter(Boolean).join(" · ")}</div>{gaps.length ? <div className="text-xs text-warn">חסר: {gaps.join(", ")}</div> : null}</td>
                  <td className="text-end">{d.balance === null ? "—" : <Money value={d.balance} />}</td>
                  <td>{d.rate_pct === null ? "—" : <bdi>{Number(d.rate_pct.toFixed(2))}%</bdi>}</td>
                  <td className="text-end">{d.monthly_payment === null ? "—" : <Money value={d.monthly_payment} />}</td>
                  <td className="num">{dateLabel(d.end_on) || "—"}</td>
                  <td className="num">{dateLabel(d.as_of) || "—"}</td>
                </tr>
              );
            })}
            {nw.cards ? <tr><td><div className="font-medium">חיובי אשראי שטרם ירדו</div><div className="text-xs text-muted">קניות שכבר נעשו והבנק עוד לא גבה</div></td><td className="text-end"><Money value={nw.cards} /></td><td>—</td><td className="text-end">—</td><td>—</td><td className="num">{at.bank ?? "—"}</td></tr> : null}
          </tbody>
          <tfoot><tr><td className="font-semibold">סה״כ</td><td className="text-end font-semibold"><Money value={nw.liabilities} /></td><td colSpan={4} /></tr></tfoot>
        </table>
        <p className="mt-3 text-xs text-muted">המשכנתא מגיעה מ-<bdi>RiseUp</bdi>, שמציג את ההחזר החודשי רק ביחד ולא לכל מסלול.</p>
      </div>

      {own.length ? (
        <Fold title="עדכון הלוואה" className="mt-4" open={own.some((d) => debtGaps(d).length > 0)}>
          <div className="divide-y divide-line">
            {own.map((d) => (
              <div key={d.id} className="py-4 first:pt-0">
                <LoanForm d={d} />
                <form action={closeLoan} className="mt-2"><input type="hidden" name="id" value={d.id!} /><Submit className="btn-danger">ההלוואה נסגרה</Submit></form>
              </div>
            ))}
          </div>
        </Fold>
      ) : null}
      <Fold title="הוספת הלוואה" className="mt-4"><LoanForm /></Fold>
      {changes.length ? (
        <Fold title="שינויי ריבית" className="mt-4">
          <ul className="divide-y divide-line text-sm">{changes.map((c) => <li key={c.id} className="flex justify-between gap-3 py-2"><span>{c.label}</span><span><bdi>{Number(c.before_pct)}%</bdi> ← <bdi>{Number(c.after_pct)}%</bdi> · {dateLabel(c.day)}</span></li>)}</ul>
        </Fold>
      ) : null}
    </>
  );
}
