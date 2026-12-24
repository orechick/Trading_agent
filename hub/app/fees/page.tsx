import Form from "next/form";
import { Submit } from "@/components/Submit";
import { Chip, Empty, Fold, Money, PageHeader, Stat } from "@/components/ui";
import { feeRows } from "@/lib/fees";
import { dateLabel, ils } from "@/lib/format";

const p = (n: number | null) => (n === null ? "חסר" : `${Number(n.toFixed(2))}%`);

/** What a yearly fee difference grows to over the years, at a real return of 4%. */
const overYears = (yearly: number, years: number) => yearly * ((1.04 ** years - 1) / 0.04);

export default async function FeesPage({ searchParams }: { searchParams: Promise<{ target?: string }> }) {
  const raw = Number((await searchParams).target);
  const target = raw >= 0 && raw <= 2 && (await searchParams).target ? raw : 0.5;
  const rows = await feeRows();
  const known = rows.filter((r) => r.yearly !== null);
  const yearly = known.reduce((s, r) => s + r.yearly!, 0);
  const save = (r: (typeof rows)[number]) => (r.average !== null && r.average > target ? (r.balance * (r.average - target)) / 100 : 0);
  const saving = known.reduce((s, r) => s + save(r), 0);
  return (
    <>
      <PageHeader title="דמי ניהול" subtitle="כמה עולים הגופים שמנהלים את החיסכון, וכמה שווה להוריד" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Stat label="דמי ניהול בשנה" value={ils(yearly)} hint={known.length < rows.length ? `${rows.length - known.length} גופים בלי נתון` : "מצבירה בלבד"} />
        <Stat label={`חיסכון בשנה ב-${target}%`} value={ils(saving)} tone={saving > 0 ? "pos" : undefined} hint="אם כל גוף יקר יותר ירד ליעד" />
        <Stat label="אותו חיסכון ב-20 שנה" value={ils(overYears(saving, 20))} hint="בהנחת תשואה ריאלית של 4%" />
      </div>
      <Form action="/fees" className="card mt-4 flex max-w-md items-end gap-2">
        <label className="flex-1"><span className="label">יעד דמי ניהול מצבירה, באחוזים</span><input name="target" type="number" min="0" max="2" step="0.01" defaultValue={target} className="input" /></label>
        <Submit className="btn-ghost">חשב</Submit>
      </Form>
      {rows.length ? (
        <div className="card mt-4 overflow-x-auto">
          <table className="tbl"><thead><tr><th>גוף</th><th className="!text-end">יתרה</th><th>דמי ניהול</th><th className="!text-end">עולה בשנה</th><th className="!text-end">חיסכון ביעד</th></tr></thead><tbody>
            {rows.map((r) => (
              <tr key={r.provider}>
                <td className="font-medium"><bdi>{r.provider}</bdi>{r.exact ? null : <div><Chip tone="warn">אומדן</Chip></div>}</td>
                <td className="text-end"><Money value={r.balance} /><div className="text-xs text-muted">{dateLabel(r.asOf)}</div></td>
                <td><bdi>{p(r.average)}</bdi>{r.low !== r.high ? <div className="text-xs text-muted"><bdi>{p(r.low)} – {p(r.high)}</bdi></div> : null}{r.deposits ? <div className="text-xs text-muted">ועוד <bdi>{p(r.deposits)}</bdi> מהפקדות</div> : null}</td>
                <td className="text-end">{r.yearly === null ? "—" : <Money value={r.yearly} />}</td>
                <td className="text-end">{save(r) > 0 ? <Money value={save(r)} /> : "—"}</td>
              </tr>
            ))}
          </tbody></table>
          <p className="mt-3 text-xs text-muted">״אומדן״: יש סכום כולל עדכני מהגוף, אבל דמי הניהול של כל קופה הם מהדוח הקודם, והממוצע מחושב לפיהם.</p>
        </div>
      ) : <div className="mt-4"><Empty>אין קופות.</Empty></div>}
      {rows.some((r) => r.funds.length) ? (
        <Fold title="פירוט לפי קופה" className="mt-4">
          <div className="overflow-x-auto"><table className="tbl"><thead><tr><th>קופה</th><th className="!text-end">יתרה</th><th>מצבירה</th><th>מהפקדה</th><th>נכון ל-</th></tr></thead><tbody>
            {rows.flatMap((r) => r.funds).map((f) => <tr key={f.account.id}><td>{f.account.name}<div className="text-xs text-muted">{f.account.provider}</div></td><td className="text-end"><Money value={f.balance} /></td><td><bdi>{p(f.fee)}</bdi></td><td><bdi>{f.onDeposits === null ? "—" : p(f.onDeposits)}</bdi></td><td className="num">{dateLabel(f.account.as_of)}</td></tr>)}
          </tbody></table></div>
        </Fold>
      ) : null}
    </>
  );
}
