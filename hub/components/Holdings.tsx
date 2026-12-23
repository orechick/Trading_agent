import { addVests, deleteVest, setHomeValue, setShares } from "@/lib/actions";
import { dateLabel, ils, today } from "@/lib/format";
import type { InvestmentAccount } from "@/lib/queries";
import { ActionForm } from "./ActionForm";
import { Submit } from "./Submit";
import { Chip, Money } from "./ui";

export interface Vest { id: number; account_id: number; vest_on: string; shares: number }

const count = (n: number) => n.toLocaleString("he-IL", { maximumFractionDigits: 1 });
const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

export function HomeCard({ home, mortgage }: { home: InvestmentAccount | undefined; mortgage: number }) {
  const value = home?.value_ils ?? 0;
  return (
    <div id="home" className={`card scroll-mt-16 ${value ? "" : "border-amber-200"}`}>
      <div className="card-title">הדירה</div>
      {value ? (
        <dl className="mb-3 grid grid-cols-3 gap-2 text-sm">
          <div><dt className="text-xs text-muted">שווי משוער</dt><dd className="font-semibold">{ils(value)}</dd></div>
          <div><dt className="text-xs text-muted">יתרת משכנתא</dt><dd className="font-semibold">{ils(mortgage)}</dd></div>
          <div><dt className="text-xs text-muted">הון עצמי בדירה</dt><dd className="font-semibold">{ils(value - mortgage)}</dd></div>
        </dl>
      ) : <p className="mb-3 text-sm text-warn">השווי הנקי מפחית משכנתא של {ils(mortgage)} ולא סופר את הדירה עצמה. הערכה גסה מספיקה.</p>}
      <ActionForm action={setHomeValue}>
        <div className="flex items-end gap-2">
          <label className="flex-1"><span className="label">{value ? `עדכון שווי · עודכן ${dateLabel(home!.as_of)}` : "שווי משוער ב-₪"}</span><input name="value" inputMode="numeric" className="input" placeholder={value ? String(Math.round(value)) : "3,200,000"} required /></label>
          <Submit>שמור</Submit>
        </div>
      </ActionForm>
    </div>
  );
}

export function RsuCard({ accounts, vests }: { accounts: InvestmentAccount[]; vests: Vest[] }) {
  return (
    <div id="rsu" className="card scroll-mt-16">
      <div className="card-title">מניות מהעבודה (RSU)</div>
      <p className="-mt-2 mb-3 text-xs text-muted">כל הסכומים לפני מס. במכירה ינוכה מס, והסכום שיגיע לבנק יהיה נמוך יותר.</p>
      <div className="grid gap-6 lg:grid-cols-2">
        {accounts.map((a) => {
          const shares = a.shares ?? 0;
          const price = shares ? a.value / shares : 0;
          const rate = a.value ? a.value_ils / a.value : 0;
          const next = vests.filter((v) => v.account_id === a.id && v.vest_on > today());
          const waiting = next.reduce((s, v) => s + v.shares, 0);
          return (
            <section key={a.id} aria-label={a.name} className="min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2"><h3 dir="rtl" className="font-semibold">{a.name}</h3>{a.shares_estimated ? <Chip tone="warn">מספר מניות משוער</Chip> : shares ? <Chip tone="pos">מספר מדויק</Chip> : null}</div>
              <dl className="mt-2 grid grid-cols-3 gap-2 text-sm">
                <div><dt className="text-xs text-muted">סה״כ</dt><dd className="font-semibold">{count(shares)} מניות</dd><dd className="text-xs text-muted">{ils(a.value_ils)}</dd></div>
                <div><dt className="text-xs text-muted">הבשילו</dt><dd className="font-semibold">{next.length ? count(Math.max(0, shares - waiting)) : "—"}</dd>{next.length ? <dd className="text-xs text-muted">{ils(Math.max(0, shares - waiting) * price * rate)}</dd> : null}</div>
                <div><dt className="text-xs text-muted">עוד לא הבשילו</dt><dd className="font-semibold">{next.length ? count(waiting) : "—"}</dd>{next.length ? <dd className="text-xs text-muted">{ils(waiting * price * rate)}</dd> : null}</div>
              </dl>
              {waiting > shares + 0.01 ? <p className="mt-2 text-xs text-neg">בלוח ההבשלה יש יותר מניות מהמספר הכולל. יש לתקן אחד מהם.</p> : null}
              {next.length ? (
                <table className="tbl mt-3">
                  <thead><tr><th>הבשלה</th><th>מניות</th><th className="!text-end">לפני מס</th><th /></tr></thead>
                  <tbody>
                    {next.slice(0, 12).map((v) => (
                      <tr key={v.id}><td>{dateLabel(v.vest_on)}</td><td>{count(v.shares)}</td><td className="text-end"><Money value={v.shares * price * rate} /><div className="text-xs text-muted"><bdi>{usd(v.shares * price)}</bdi></div></td>
                        <td className="text-end"><form action={deleteVest}><input type="hidden" name="id" value={v.id} /><button className="btn-danger" aria-label={`מחק הבשלה ${dateLabel(v.vest_on)}`}>מחק</button></form></td></tr>
                    ))}
                  </tbody>
                </table>
              ) : <p className="mt-3 text-sm text-muted">לוח ההבשלה עוד לא הוזן.</p>}
              {next.length > 12 ? <p className="mt-1 text-xs text-muted">ועוד {next.length - 12} הבשלות בהמשך</p> : null}
              {price ? <p className="mt-2 text-xs text-muted">לפי מחיר מניה <bdi>${price.toFixed(2)}</bdi> מ-{dateLabel(a.as_of)}</p> : null}
              <details className="mt-3" open={a.shares_estimated || !shares}>
                <summary className="cursor-pointer text-sm font-medium text-brand">מספר מניות מדויק</summary>
                <ActionForm action={setShares} className="mt-2">
                  <div className="flex items-end gap-2">
                    <input type="hidden" name="id" value={a.id} />
                    <label className="w-24"><span className="label">סימול</span><input name="symbol" defaultValue={a.symbol ?? ""} className="input" required /></label>
                    <label className="flex-1"><span className="label">כל המניות, כולל כאלה שלא הבשילו</span><input name="shares" type="number" min="0" step="any" defaultValue={shares && !a.shares_estimated ? shares : ""} className="input" required /></label>
                    <Submit pendingText="שומר…">שמור</Submit>
                  </div>
                </ActionForm>
              </details>
              <details className="mt-2">
                <summary className="cursor-pointer text-sm font-medium text-brand">הוספת הבשלות</summary>
                <ActionForm action={addVests} className="mt-2">
                  <input type="hidden" name="account_id" value={a.id} />
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <label><span className="label">תאריך ראשון</span><input name="vest_on" type="date" className="input" required /></label>
                    <label><span className="label">מניות בכל פעם</span><input name="shares" type="number" min="0" step="any" className="input" required /></label>
                    <label><span className="label">כמה פעמים</span><input name="times" type="number" min="1" max="40" defaultValue={1} className="input" /></label>
                    <label><span className="label">כל כמה חודשים</span><input name="every" type="number" min="1" max="24" defaultValue={3} className="input" /></label>
                  </div>
                  <div className="mt-2"><Submit className="btn-ghost">הוסף ללוח</Submit></div>
                </ActionForm>
              </details>
            </section>
          );
        })}
      </div>
    </div>
  );
}
