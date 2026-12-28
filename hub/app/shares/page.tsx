import { ActionForm } from "@/components/ActionForm";
import { Submit } from "@/components/Submit";
import { Chip, Empty, Fold, Money, PageHeader, Stat } from "@/components/ui";
import { addVests, deleteSale, deleteVest, recordSale, setShares } from "@/lib/actions";
import { getSetting } from "@/lib/db";
import { dateLabel, ils, pct, today } from "@/lib/format";
import { netWorth } from "@/lib/queries";
import { daysTo, exposure, holdings } from "@/lib/rsu";
import { positions } from "@/lib/taxcentre";

const count = (n: number) => n.toLocaleString("he-IL", { maximumFractionDigits: 1 });
const usd = (n: number | null) => (n === null ? "חסר" : `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`);

export default async function SharesPage() {
  const list = await holdings();
  const [exp, rateOn, pos, nw] = await Promise.all([
    exposure(list), getSetting<string | null>("usd_ils_on", null), positions(), netWorth(),
  ]);
  // Accounts that hold only cash next to employer stock are already shown on that stock's card.
  const trading = nw.accounts.filter((a) => a.kind === "brokerage" && pos.some((p) => p.account_id === a.id && !p.symbol.startsWith("CASH")));
  const now = today();
  const unsure = list.filter((h) => !h.verified).map((h) => h.account.symbol).join(", ");
  const settled = list.filter((h) => h.settled).map((h) => h.account.symbol).join(", ");
  const unknown = list.filter((h) => !h.settled && !(h.verified && h.vests.length)).map((h) => h.account.symbol).join(", ");
  const next = list.flatMap((h) => h.coming.filter((v) => v.vest_on >= now).map((v) => ({ ...v, h }))).sort((a, b) => a.vest_on.localeCompare(b.vest_on));
  return (
    <>
      <PageHeader title="מניות מהעבודה" subtitle="כל הסכומים לפני מס. במכירה ינוכה מס, והסכום שיגיע לבנק יהיה נמוך יותר" />
      <p className="-mt-2 mb-4 text-sm text-muted">השווי מחושב כל יום: מספר מניות × מחיר המניה × שער הדולר{list[0]?.rate ? <> (<bdi>{list[0].rate.toFixed(3)}</bdi>{rateOn ? `, ${dateLabel(rateOn)}` : ""})</> : null}. מספר המניות ולוח ההבשלה נקראים מהברוקר פעם אחת.</p>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="שווי המניות" value={ils(exp.stock)} hint={unsure ? `${unsure} לפי אומדן, לא מאומת` : "מניות שהבשילו"} tone={unsure ? "warn" : undefined} />
        <Stat label="חלק מההשקעות והחיסכון" value={pct(exp.ofInvested)} hint="תלוי בשתי החברות שגם משלמות משכורת" tone={exp.ofInvested > 25 ? "warn" : undefined} />
        <Stat label="חשיפה לדולר" value={pct(exp.usdOfInvested)} hint={`${ils(exp.usd)} בנכסים דולריים ישירים`} />
        <Stat label="עוד לא הבשילו" value={unknown ? "—" : ils(exp.unvested)} hint={unknown ? `לוח ההבשלה של ${unknown} לא התקבל` : "לא נספר בשווי הנקי"} />
      </div>
      <p className="mt-2 text-xs text-muted">ירידה של 20% במניות האלה תוריד את השווי הנקי בכ-{ils(exp.stock * 0.2)}, ושינוי של 5% בשער הדולר ישנה אותו בכ-{ils(exp.usd * 0.05)}. קופות הגמל והפנסיה מחזיקות גם הן נכסים דולריים, והם לא נספרים כאן.</p>

      {list.length ? null : <div className="mt-4"><Empty>אין מניות מהעבודה.</Empty></div>}
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        {list.map((h) => (
          <section key={h.account.id} className="card min-w-0" aria-label={h.account.name}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 dir="rtl" className="text-base font-semibold">{h.account.name}{h.account.provider ? <span className="text-sm font-normal text-muted"> · <bdi>{h.account.provider}</bdi></span> : null}</h2>
              {h.verified ? <Chip tone="pos">מאומת {dateLabel(h.account.verified_on)}</Chip> : <Chip tone="warn">לא מאומת</Chip>}
            </div>
            <dl className="mt-3 grid grid-cols-3 gap-2 text-sm">
              <div><dt className="text-xs text-muted">{h.verified ? "הבשילו ומוחזקות" : "מניות, אומדן"}</dt><dd className="font-semibold">{count(h.account.shares ?? 0)}</dd></div>
              <div><dt className="text-xs text-muted">שווי</dt><dd className="font-semibold">{ils(h.account.value_ils)}</dd></div>
              <div><dt className="text-xs text-muted">מחיר מניה</dt><dd className="font-semibold"><bdi>{usd(h.price)}</bdi></dd><dd className="text-xs text-muted">{dateLabel(h.account.as_of)}</dd></div>
            </dl>
            {h.verified ? null : <p className="mt-3 text-sm text-warn">המספר חושב מסכום מעוגל, ואולי כולל מניות שעוד לא הבשילו. הוא יוחלף כשיגיעו הנתונים מ-<bdi>{h.account.provider || "הברוקר"}</bdi>.</p>}
            {h.verified ? (
              <p className="mt-3 text-sm"><bdi>{count(h.account.shares ?? 0)} × {usd(h.price)} × {h.rate.toFixed(3)} = {ils(h.account.value_ils)}</bdi></p>
            ) : null}
            {h.cash ? <p className="mt-1 text-sm">מזומן בחשבון: <bdi>{usd(h.cash.value)}</bdi> ({ils(h.cash.value_ils)}), לפי הבדיקה ב-{dateLabel(h.cash.pulled_on)}. דיבידנדים שנכנסו מאז לא נספרים.</p> : null}
            {(() => {
              const p = h.vests.filter((v) => v.projected);
              return p.length ? <p className="mt-1 text-sm">כולל {count(p.reduce((s, v) => s + (v.added_shares ?? 0), 0))} מניות שהבשילו לפי הלוח מאז הבדיקה{p.some((v) => v.added_shares !== null && v.added_shares < v.shares) ? ", אחרי ניכוי מניות למס לפי ההבשלות הקודמות" : ""}.</p> : null;
            })()}
            {h.blockedUntil ? <p className="mt-2 text-sm text-warn">חסום למכירה עד {dateLabel(h.blockedUntil)}, אז נפתח חלון המסחר.</p> : null}
            {h.settled ? <p className="mt-3 text-sm">כל המניות הבשילו, ואין הבשלות נוספות.</p> : null}
            {h.account.broker_note ? <p className="mt-2 text-xs text-muted">{h.account.broker_note}</p> : null}
            {h.recheckOn ? <p className="mt-2 text-xs text-muted">בדיקה נוספת אצל הברוקר היא רשות, החל מ-{dateLabel(h.recheckOn)}.</p> : null}
            {h.missing.length ? <p className="mt-2 text-xs text-muted">חסר לתכנון מס: {h.missing.join(", ")}.</p> : null}
            {h.sales.length ? (
              <details className="mt-3"><summary className="cursor-pointer text-sm font-medium text-brand">מכירות ({h.sales.length})</summary>
                <div className="overflow-x-auto"><table className="tbl mt-2"><thead><tr><th>תאריך</th><th>מניות</th><th>מחיר</th><th>תמורה</th><th>הכנסת עבודה</th><th>רווח הון</th><th>מס שנוכה</th><th /></tr></thead><tbody>
                  {h.sales.map((s) => <tr key={s.sale_ref}><td>{dateLabel(s.sold_on)}</td><td>{count(s.shares)}</td><td><bdi>{usd(s.price)}</bdi></td><td><bdi>{usd(s.proceeds_usd ?? (s.price === null ? null : s.price * s.shares))}</bdi></td><td><bdi>{usd(s.ordinary_usd)}</bdi></td><td><bdi>{usd(s.capital_usd ?? s.gain_usd)}</bdi></td><td>{s.tax_withheld_ils === null ? "חסר" : ils(s.tax_withheld_ils)}</td><td>{s.sale_ref.startsWith("manual:") ? <form action={deleteSale}><input type="hidden" name="account_id" value={h.account.id} /><input type="hidden" name="sale_ref" value={s.sale_ref} /><Submit className="btn-danger" pendingText="…">מחק</Submit></form> : null}</td></tr>)}
                </tbody></table></div>
              </details>
            ) : null}
            {h.verified ? (
              <details className="mt-3">
                <summary className="cursor-pointer text-sm font-medium text-brand">מכרתי מניות</summary>
                <ActionForm action={recordSale} className="mt-2">
                  <input type="hidden" name="account_id" value={h.account.id} />
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <label><span className="label">כמה מניות</span><input name="shares" type="number" min="0" step="any" className="input" required /></label>
                    <label><span className="label">תאריך</span><input name="sold_on" type="date" max={now} className="input" required /></label>
                    <label><span className="label">מחיר בדולר (רשות)</span><input name="price" type="number" min="0" step="any" className="input" /></label>
                    <div className="self-end"><Submit>רשום</Submit></div>
                  </div>
                </ActionForm>
              </details>
            ) : null}
            {h.vests.length || h.settled ? null : (
              <details className="mt-3">
                <summary className="cursor-pointer text-sm font-medium text-brand">הזנה ידנית</summary>
                <ActionForm action={setShares} className="mt-2">
                  <input type="hidden" name="id" value={h.account.id} />
                  <div className="flex items-end gap-2">
                    <label className="w-24"><span className="label">סימול</span><input name="symbol" defaultValue={h.account.symbol ?? ""} className="input" required /></label>
                    <label className="flex-1"><span className="label">מניות שהבשילו</span><input name="shares" type="number" min="0" step="any" className="input" required /></label>
                    <Submit>שמור</Submit>
                  </div>
                </ActionForm>
                <ActionForm action={addVests} className="mt-3">
                  <input type="hidden" name="account_id" value={h.account.id} />
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <label><span className="label">הבשלה ראשונה</span><input name="vest_on" type="date" className="input" required /></label>
                    <label><span className="label">מניות בכל פעם</span><input name="shares" type="number" min="0" step="any" className="input" required /></label>
                    <label><span className="label">כמה פעמים</span><input name="times" type="number" min="1" max="40" defaultValue={1} className="input" /></label>
                    <label><span className="label">כל כמה חודשים</span><input name="every" type="number" min="1" max="24" defaultValue={3} className="input" /></label>
                  </div>
                  <div className="mt-2"><Submit className="btn-ghost">הוסף ללוח</Submit></div>
                </ActionForm>
              </details>
            )}
          </section>
        ))}
      </div>

      <div className="card mt-4 overflow-x-auto">
        <div className="card-title">הבשלות קרובות</div>
        {next.length ? (
          <table className="tbl"><thead><tr><th>תאריך</th><th>מניה</th><th>מניות</th><th className="!text-end">לפני מס</th><th /></tr></thead><tbody>
            {next.slice(0, 16).map((v) => (
              <tr key={`${v.h.account.id}:${v.vest_on}:${v.id}:${v.shares}`}>
                <td>{dateLabel(v.vest_on)} {daysTo(v.vest_on) <= 30 ? <Chip tone="warn">{daysTo(v.vest_on) === 0 ? "היום" : `בעוד ${daysTo(v.vest_on)} ימים`}</Chip> : null}</td>
                <td><bdi>{v.h.account.symbol}</bdi></td><td>{count(v.shares)}</td><td className="text-end"><Money value={v.shares * v.h.price * v.h.rate} /></td>
                <td className="text-end">{v.id ? <form action={deleteVest}><input type="hidden" name="id" value={v.id} /><Submit className="btn-danger" pendingText="…">מחק</Submit></form> : null}</td>
              </tr>
            ))}
          </tbody></table>
        ) : <p className="text-sm text-muted">{[unknown && `לוח ההבשלה של ${unknown} עוד לא התקבל.`, settled && `ל-${settled} אין הבשלות נוספות.`].filter(Boolean).join(" ")}</p>}
      </div>

      {trading.map((a) => (
        <div key={a.id} className="card mt-4 overflow-x-auto">
          <div className="card-title">{a.name}: {ils(a.value_ils)} <span className="text-sm font-normal text-muted">נכון ל-{dateLabel(a.as_of)}</span></div>
          <table className="tbl"><thead><tr><th>אחזקה</th><th>כמות</th><th>שווי</th><th>עלות</th><th>רווח או הפסד</th></tr></thead><tbody>
            {pos.filter((p) => p.account_id === a.id).map((p) => {
              const m = (n: number) => (p.currency === "USD" ? usd(n) : ils(n));
              return <tr key={p.symbol}><td>{p.symbol.startsWith("CASH") ? `מזומן ב${p.currency === "USD" ? "דולר" : "שקל"}` : <bdi>{p.symbol}</bdi>}</td><td>{p.quantity === null ? "—" : count(p.quantity)}</td><td><bdi>{m(p.value)}</bdi></td><td>{p.cost === null ? "—" : <bdi>{m(p.cost)}</bdi>}</td><td>{p.gain === null ? "—" : <bdi className={p.gain < 0 ? "text-neg" : "text-pos"}>{m(p.gain)}</bdi>}</td></tr>;
            })}
          </tbody></table>
          {a.broker_note ? <p className="mt-3 text-sm text-warn">{a.broker_note}</p> : null}
        </div>
      ))}

      {list.some((h) => h.grants.length) ? (
        <div className="card mt-4 overflow-x-auto">
          <div className="card-title">מענקים</div>
          <table className="tbl"><thead><tr><th>מענק</th><th>הוענק</th><th>מניות</th><th>הבשילו</th><th>נשארו</th><th>מסלול מס</th><th>24 חודשים מההענקה</th></tr></thead><tbody>
            {list.flatMap((h) => h.grants.map((g) => (
              <tr key={`${h.account.id}:${g.grant_ref}`}>
                <td><bdi>{h.account.symbol} {g.grant_ref === g.granted_on ? "" : g.grant_ref}</bdi></td><td>{dateLabel(g.granted_on) || "חסר"}</td><td>{g.shares === null ? "—" : count(g.shares)}</td><td>{g.vested === null ? "—" : count(g.vested)}</td><td>{g.left === null ? "—" : count(g.left)}</td><td>{g.tax_track ?? <span className="text-warn">חסר</span>}</td>
                <td>{g.capital_from ? <Chip tone={g.capital_from <= now ? "pos" : "warn"}>{g.capital_from <= now ? "עברו" : dateLabel(g.capital_from)}</Chip> : "—"}</td>
              </tr>
            )))}
          </tbody></table>
        </div>
      ) : null}

      {list.some((h) => h.vests.length) ? (
        <Fold title="כל המנות, לתכנון מס" className="mt-4">
          <div className="overflow-x-auto"><table className="tbl"><thead><tr><th>מענק</th><th>הענקה</th><th>הבשלה</th><th>מניות</th><th>מחיר בהענקה</th><th>מחיר בהבשלה</th><th>מס שנוכה</th><th>24 חודשים מההענקה</th></tr></thead><tbody>
            {list.flatMap((h) => h.vests.map((v) => (
              <tr key={`${h.account.id}:${v.grant_ref}:${v.vest_on}`}>
                <td><bdi>{h.account.symbol} {v.grant_ref}</bdi></td><td>{dateLabel(v.granted_on) || "חסר"}</td><td>{dateLabel(v.vest_on)}{v.projected ? <span className="text-xs text-muted"> · לפי הלוח</span> : null}</td><td>{count(v.shares)}</td><td><bdi>{usd(v.grant_fmv)}</bdi></td>
                <td>{v.vested ? <bdi>{usd(v.vest_fmv)}</bdi> : "—"}</td><td>{v.vested ? <bdi>{usd(v.tax_withheld_usd)}</bdi> : "—"}</td>
                <td>{v.capital_from ? <Chip tone={v.capital_from <= now ? "pos" : "warn"}>{v.capital_from <= now ? "עברו" : dateLabel(v.capital_from)}</Chip> : "—"}</td>
              </tr>
            )))}
          </tbody></table></div>
        </Fold>
      ) : null}
    </>
  );
}
