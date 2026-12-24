import Link from "next/link";
import { Submit } from "@/components/Submit";
import { Chip, Fold, Money, PageHeader } from "@/components/ui";
import { setDeadline, toggleTaxItem } from "@/lib/actions";
import { currentMonth, dateLabel, ils, today } from "@/lib/format";
import { netWorth } from "@/lib/queries";
import { daysTo, holdings } from "@/lib/rsu";
import { TAX_FIELDS, checklist, deadlines, filingYear, positions, taxReports } from "@/lib/taxcentre";

const money = (n: number, currency: string) => (currency === "USD" ? `$${Math.round(n).toLocaleString("en-US")}` : ils(n));

export default async function TaxPage() {
  const year = filingYear();
  const thisYear = Number(currentMonth().slice(0, 4));
  const now = today();
  const [reports, pos, list, dates, items, nw] = await Promise.all([taxReports(), positions(), holdings(), deadlines(), checklist(year), netWorth()]);
  const brokers = nw.accounts.filter((a) => a.kind === "brokerage" || a.kind === "rsu");
  const losers = pos.filter((p) => p.gain !== null && p.gain < 0);
  const unknownCost = pos.filter((p) => p.gain === null && p.symbol !== "CASH").length;
  const vestYears = new Map<string, { shares: Map<string, number>; value: number }>();
  for (const h of list) for (const v of h.coming) {
    const y = v.vest_on.slice(0, 4);
    const row = vestYears.get(y) ?? { shares: new Map(), value: 0 };
    row.shares.set(h.account.symbol ?? "", (row.shares.get(h.account.symbol ?? "") ?? 0) + v.shares);
    row.value += v.shares * h.price * h.rate;
    vestYears.set(y, row);
  }
  const early = list.flatMap((h) => h.vests.filter((v) => v.vested && v.capital_from && v.capital_from > now).map((v) => ({ h, v })));
  const done = items.filter((i) => i.done).length;
  return (
    <>
      <PageHeader title="מס" subtitle="נתונים להכנת הדוח השנתי ולתכנון. לא ייעוץ מס, ויש לאשר עם רואה החשבון" />

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card">
          <div className="card-title">מועדים</div>
          {dates.length ? (
            <ul className="divide-y divide-line text-sm">
              {dates.map((d) => (
                <li key={d.key} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div className="min-w-0"><div className={d.done ? "text-muted line-through" : "font-medium"}>{d.title}</div><div className="text-xs text-muted">{dateLabel(d.due_on)}{d.note ? ` · ${d.note}` : ""}</div></div>
                  <div className="flex items-center gap-2">
                    {d.done ? null : <Chip tone={daysTo(d.due_on) <= 14 ? "neg" : "warn"}>{daysTo(d.due_on) < 0 ? "עבר" : daysTo(d.due_on) === 0 ? "היום" : `עוד ${daysTo(d.due_on)} ימים`}</Chip>}
                    <form action={setDeadline}><input type="hidden" name="key" value={d.key} /><input type="hidden" name="done" value={d.done ? "0" : "1"} /><Submit className="btn-ghost" pendingText="…">{d.done ? "בטל" : "בוצע"}</Submit></form>
                  </div>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted">אין מועדים פתוחים.</p>}
        </div>
        <div className="card">
          <div className="card-title">מסמכים לדוח {year} <span className="text-sm font-normal text-muted">({done} מתוך {items.length})</span></div>
          <ul className="divide-y divide-line text-sm">
            {items.map((i) => (
              <li key={i.key} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0"><div className={i.done ? "text-muted line-through" : "font-medium"}>{i.title}</div><div className="text-xs text-muted">{i.from}{i.files ? ` · ${i.files === 1 ? "קובץ אחד מהסוג הזה" : `${i.files} קבצים מהסוג הזה`} בכספת` : ""}</div></div>
                <form action={toggleTaxItem}><input type="hidden" name="year" value={year} /><input type="hidden" name="key" value={i.key} /><Submit className="btn-ghost" pendingText="…">{i.done ? "בטל" : "יש"}</Submit></form>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="card mt-4 overflow-x-auto">
        <div className="card-title">רווחים, הפסדים ומס שנוכה</div>
        <table className="tbl"><thead><tr><th>חשבון</th><th>שנה</th>{Object.values(TAX_FIELDS).map((l) => <th key={l}>{l}</th>)}<th>טופס 867</th></tr></thead><tbody>
          {[thisYear, thisYear - 1].flatMap((y) => brokers.map((a) => {
            const r = reports.find((x) => x.account_id === a.id && x.year === y);
            return (
              <tr key={`${a.id}:${y}`}><td className="font-medium">{a.name}</td><td>{y}</td>
                {r ? (Object.keys(TAX_FIELDS) as (keyof typeof TAX_FIELDS)[]).map((k) => <td key={k}>{r[k] === null ? <span className="text-warn">חסר</span> : <bdi>{money(r[k], r.currency)}</bdi>}</td>) : <td colSpan={7} className="text-warn">עוד לא התקבלו נתונים</td>}
                <td>{r?.form_867 ? <Chip tone="pos">התקבל</Chip> : "—"}</td></tr>
            );
          }))}
        </tbody></table>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <div className="card">
          <div className="card-title">הפסדים שאפשר לממש</div>
          {losers.length ? (
            <>
              <ul className="divide-y divide-line text-sm">{losers.map((p) => <li key={`${p.account_id}:${p.symbol}`} className="flex justify-between gap-3 py-2"><span><bdi>{p.name ?? p.symbol}</bdi> <span className="text-xs text-muted">{p.account}</span></span><bdi className="text-neg">{money(p.gain!, p.currency)}</bdi></li>)}</ul>
              <p className="mt-3 text-xs text-muted">מכירה בהפסד עד 31.12 יכולה לקזז רווחים של אותה שנה. בדקו עם רואה החשבון, גם לגבי קנייה חוזרת.</p>
            </>
          ) : <p className="text-sm text-muted">{pos.length && !unknownCost ? "אין אחזקות בהפסד." : "חסרים מחירי הקנייה של האחזקות, ולכן אי אפשר לדעת אם יש הפסד לקזז."}</p>}
        </div>
        <div className="card">
          <div className="card-title">הבשלות לפי שנת מס</div>
          {vestYears.size ? (
            <table className="tbl"><thead><tr><th>שנה</th><th>מניות</th><th className="!text-end">לפני מס</th></tr></thead><tbody>
              {[...vestYears].sort().map(([y, r]) => <tr key={y}><td>{y}</td><td><bdi>{[...r.shares].map(([s, n]) => `${s} ${Math.round(n)}`).join(" · ")}</bdi></td><td className="text-end"><Money value={r.value} /></td></tr>)}
            </tbody></table>
          ) : <p className="text-sm text-muted">יוצג כשיגיע לוח ההבשלה. <Link className="text-brand" href="/shares">למניות</Link></p>}
          {early.length ? <p className="mt-3 text-sm text-warn">{early.length === 1 ? "מנה אחת שהבשילה עוד לא עברה" : `${early.length} מנות שהבשילו עוד לא עברו`} 24 חודשים מההענקה. מכירה מוקדמת עלולה לבטל את מסלול רווח ההון.</p> : null}
        </div>
      </div>

      <Fold title="כללים שהתכנון נשען עליהם" className="mt-4">
        <ul className="list-disc space-y-1.5 ps-5 text-sm">
          <li>מסלול רווח הון (סעיף 102): המניות מוחזקות אצל נאמן <a className="text-brand" href="https://www.bshcpa.co.il/מיסוי-אופציות-ומניות-לעובדים/" target="_blank" rel="noreferrer">24 חודשים מההענקה</a>.</li>
          <li>מס יסף: מהכנסה שנתית של <a className="text-brand" href="https://www.nisha.co.il/מס-יסף-אופציות-עובדים/" target="_blank" rel="noreferrer">₪721,560</a>. פריסת מכירות בין שנים יכולה להשאיר אתכם מתחת לסף.</li>
          <li>שווי המניות ב-<bdi>Hub</bdi> הוא תמיד לפני מס. ה-<bdi>Hub</bdi> לא מחשב מס סופי כשחסר נתון.</li>
        </ul>
      </Fold>
    </>
  );
}
