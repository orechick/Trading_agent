import Link from "next/link";
import { Submit } from "@/components/Submit";
import { Chip, Fold, Money, PageHeader } from "@/components/ui";
import { setDeadline, toggleTaxItem } from "@/lib/actions";
import { currentMonth, dateLabel, ils, today } from "@/lib/format";
import { netWorth } from "@/lib/queries";
import { daysTo, holdings } from "@/lib/rsu";
import { TAX_FIELDS, brokerSales, checklist, deadlines, filingYear, positions, taxReports } from "@/lib/taxcentre";

const money = (n: number, currency: string) => (currency === "USD" ? `$${Math.round(n).toLocaleString("en-US")}` : ils(n));

export default async function TaxPage() {
  const year = filingYear();
  const thisYear = Number(currentMonth().slice(0, 4));
  const now = today();
  const [reports, pos, list, dates, items, nw, trades] = await Promise.all([taxReports(), positions(), holdings(), deadlines(), checklist(year), netWorth(), brokerSales()]);
  const brokers = nw.accounts.filter((a) => a.kind === "brokerage" || a.kind === "rsu");
  const losers = pos.filter((p) => p.gain !== null && p.gain < 0);
  const unknownCost = pos.filter((p) => p.gain === null && !p.symbol.startsWith("CASH")).length;
  const vestYears = new Map<string, { shares: Map<string, number>; value: number }>();
  for (const h of list) for (const v of h.coming) {
    const y = v.vest_on.slice(0, 4);
    const row = vestYears.get(y) ?? { shares: new Map(), value: 0 };
    row.shares.set(h.account.symbol ?? "", (row.shares.get(h.account.symbol ?? "") ?? 0) + v.shares);
    row.value += v.shares * h.price * h.rate;
    vestYears.set(y, row);
  }
  const early = list.flatMap((h) => h.grants.filter((g) => (g.left ?? 0) > 0 && g.capital_from && g.capital_from > now).map((g) => ({ h, g })));
  const sales = new Map<string, { symbol: string; year: string; shares: number; proceeds: number; ordinary: number | null; capital: number | null; tax: number | null }>();
  const add = (a: number | null, b: number | null) => (a === null || b === null ? null : a + b);
  for (const h of list) for (const s of h.sales) {
    const key = `${s.sold_on.slice(0, 4)}:${h.account.symbol}`;
    const row = sales.get(key) ?? { symbol: h.account.symbol ?? "", year: s.sold_on.slice(0, 4), shares: 0, proceeds: 0, ordinary: 0, capital: 0, tax: 0 };
    sales.set(key, { ...row, shares: row.shares + s.shares, proceeds: row.proceeds + (s.proceeds_usd ?? (s.price ?? 0) * s.shares), ordinary: add(row.ordinary, s.ordinary_usd), capital: add(row.capital, s.capital_usd), tax: add(row.tax, s.tax_withheld_ils) });
  }
  const unnamed = list.flatMap((h) => h.grants.filter((g) => !g.tax_track).map((g) => `${h.account.symbol} ${g.granted_on?.slice(0, 4) ?? g.grant_ref}`));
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
        {reports.filter((r) => r.note && r.year >= thisYear - 1).map((r) => <p key={`${r.account_id}:${r.year}`} className="mt-3 text-sm text-warn"><span className="font-medium">{r.account} {r.year}:</span> {r.note}</p>)}
        {trades.length ? (
          <details className="mt-3"><summary className="cursor-pointer text-sm font-medium text-brand">מכירות בתיק המסחר, להשוואה מול 867 ({trades.length})</summary>
            <table className="tbl mt-2"><thead><tr><th>תאריך</th><th>נייר</th><th>כמות</th><th>תמורה</th><th>רווח או הפסד</th></tr></thead><tbody>
              {trades.map((t) => <tr key={t.id}><td>{dateLabel(t.sold_on)}</td><td><bdi>{t.symbol}</bdi>{t.note ? <div className="text-xs text-warn">{t.note}</div> : null}</td><td>{t.quantity === null ? "—" : t.quantity.toLocaleString("he-IL")}</td><td>{t.proceeds === null ? "—" : <bdi>{money(t.proceeds, t.currency)}</bdi>}</td><td><bdi className={t.gain < 0 ? "text-neg" : "text-pos"}>{money(t.gain, t.currency)}</bdi></td></tr>)}
            </tbody></table>
          </details>
        ) : null}
      </div>

      {sales.size ? (
        <div className="card mt-4 overflow-x-auto">
          <div className="card-title">מכירות מניות מהעבודה</div>
          <table className="tbl"><thead><tr><th>שנה</th><th>מניה</th><th>מניות</th><th>תמורה</th><th>הכנסת עבודה</th><th>רווח הון</th><th>מס שנוכה</th></tr></thead><tbody>
            {[...sales.values()].sort((a, b) => b.year.localeCompare(a.year)).map((s) => (
              <tr key={`${s.year}:${s.symbol}`}><td>{s.year}</td><td><bdi>{s.symbol}</bdi></td><td>{Math.round(s.shares).toLocaleString("he-IL")}</td><td><bdi>{money(s.proceeds, "USD")}</bdi></td>
                {[s.ordinary, s.capital].map((v, i) => <td key={i}>{v === null ? <span className="text-warn">חסר</span> : <bdi>{money(v, "USD")}</bdi>}</td>)}<td>{s.tax === null ? <span className="text-warn">חסר</span> : ils(s.tax)}</td></tr>
            ))}
          </tbody></table>
          <p className="mt-3 text-sm">ב-<bdi>ISRG</bdi> לא נוכה מס בהבשלה. לפי אישורי הנאמן <bdi>IBI Capital</bdi>, המניות שנמכרו היו במסלול 102 רווח הון, והמס נוכה במכירה והועבר דרך המעסיק: מחיר ההענקה כהכנסת עבודה, והשאר כרווח הון.{unnamed.length ? <> המסלול עוד לא אושר במסמך עבור <bdi>{unnamed.join(", ")}</bdi>.</> : null}</p>
          <p className="mt-1 text-xs text-muted">הניכוי הוא מקדמה. ההתאמה הסופית נעשית בתלוש ובדוח השנתי.</p>
        </div>
      ) : null}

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
          {early.map(({ h, g }) => <p key={g.grant_ref} className="mt-3 text-sm text-warn">{g.left} מניות <bdi>{h.account.symbol}</bdi> ממענק {dateLabel(g.granted_on)} ישלימו 24 חודשים רק ב-{dateLabel(g.capital_from)}. מכירה לפני כן עלולה לבטל להן את מסלול רווח ההון.</p>)}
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
