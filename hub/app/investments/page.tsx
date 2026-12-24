import { getSetting, q } from "@/lib/db";
import { addMonths, currentMonth, dateLabel, ils, monthLabel, monthsDiff, today } from "@/lib/format";
import { INVEST_SQL, accountHistory, baseline, knownOn, netWorth, stamps } from "@/lib/queries";
import { KIND_LABEL, fundFacts } from "@/lib/funds";
import { ageDays } from "@/lib/freshness";
import { tradingConfigured } from "@/lib/backend";
import { flexConfigured } from "@/lib/investments";
import { Donut, SimpleBars, ValueLine } from "@/components/Charts";
import { Chip, Empty, Fold, Money, PageHeader, Stat } from "@/components/ui";
import { Submit } from "@/components/Submit";
import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { AutoSelect } from "@/components/AutoSubmit";
import { addAccount, addSnapshot, archiveAccount, bulkSnapshots, pullIbkr, setTxAccount, updateAccount } from "@/lib/actions";

const KIND = KIND_LABEL;

export default async function InvestmentsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const updating = (await searchParams).update === "1";
  const now = currentMonth();
  const [nw, history, deposits, flows, transfers, usd, base, at] = await Promise.all([
    netWorth(),
    accountHistory(24),
    q<{ month: string; out: string }>(
      `SELECT t.cashflow_month AS month, sum(CASE WHEN t.is_income THEN -t.amount ELSE t.amount END) AS out
       FROM cash_tx t WHERE NOT t.excluded AND ${INVEST_SQL} AND t.cashflow_month BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 1`,
      [addMonths(now, -11), now],
    ),
    q<{ account_id: number; net: string }>(
      `SELECT m.invest_account_id AS account_id, sum(CASE WHEN t.is_income THEN -t.amount ELSE t.amount END) AS net
       FROM tx_meta m JOIN transactions t USING (transaction_id) WHERE m.invest_account_id IS NOT NULL GROUP BY 1`,
    ),
    q<{ transaction_id: string; tx_date: Date; business_name: string; amount: string; is_income: boolean; is_excluded: boolean; invest_account_id: number | null }>(
      `SELECT t.transaction_id, t.tx_date, t.business_name, t.amount, t.is_income, t.is_excluded, m.invest_account_id
       FROM transactions t LEFT JOIN tx_meta m USING (transaction_id)
       WHERE t.cashflow_month >= $1 AND ((t.is_excluded AND t.amount >= 3000 AND t.source_type = 'checkingAccount') OR (${INVEST_SQL} AND t.amount >= 1000) OR m.invest_account_id IS NOT NULL)
       ORDER BY t.tx_date DESC LIMIT 60`,
      [addMonths(now, -17)],
    ),
    getSetting<number | null>("usd_ils", null),
    baseline(),
    stamps(),
  ]);
  const depositRatio = base.income > 0 ? (base.investOut / base.income) * 100 : 0;
  const hishtalmut = nw.accounts
    .concat(nw.otherAccounts.filter((a) => a.counted && a.value_ils > 0))
    .filter((a) => a.kind === "hishtalmut")
    .map((a) => {
      if (!a.opened_on) return { a, liquidOn: null as string | null, monthsLeft: null as number | null };
      const d = new Date(a.opened_on);
      d.setFullYear(d.getFullYear() + 6);
      const liquidOn = d.toISOString().slice(0, 10);
      return { a, liquidOn, monthsLeft: Math.max(0, monthsDiff(now, liquidOn.slice(0, 7))) };
    });
  const accounts = nw.accounts;
  const flowBy = new Map(flows.map((f) => [f.account_id, Number(f.net)]));
  const byKind = new Map<string, number>();
  for (const a of accounts) byKind.set(KIND[a.kind] ?? a.kind, (byKind.get(KIND[a.kind] ?? a.kind) ?? 0) + a.value_ils);
  if (nw.bank > 0) byKind.set("עו״ש", nw.bank);
  if (nw.bankSavings + nw.bankSecurities > 0) byKind.set("חיסכון וני״ע בבנק", nw.bankSavings + nw.bankSecurities);
  const hasHistory = history.some((h) => Number(h.total) > 0);

  return (
    <>
      <PageHeader title="השקעות ושווי נקי" subtitle="כל החשבונות, החיסכון והחובות במקום אחד" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="שווי נקי" value={ils(nw.net)} hint={`ברוטו ${ils(nw.assets)}`} updated={at.netWorth} />
        <Stat label="השקעות וחיסכון" value={ils(nw.investments)} hint={`בלי הדירה · נזיל: ${ils(nw.liquidInvestments)}`} updated={at.investments} />
        <Stat label="יחס הפקדות להכנסה" value={`${depositRatio.toFixed(1)}%`} hint={`${ils(base.investOut)} בחודש טיפוסי מתוך ${ils(base.income)}`} tone={depositRatio >= 10 ? "pos" : depositRatio < 5 ? "warn" : undefined} />
        <Stat label="עו״ש וחיסכון בבנק" value={ils(nw.bank + nw.bankSavings + nw.bankSecurities)} updated={at.bank} />
        <Stat label="חובות" value={ils(nw.liabilities)} tone="neg" hint={`משכנתא ${ils(nw.mortgage)} · אחר ${ils(nw.loans + nw.cards)}`} />
      </div>

      {!usd && accounts.some((a) => a.currency !== "ILS") ? (
        <div className="card mt-4 border-amber-200 bg-amber-50 text-sm text-warn">יש חשבון דולרי אך לא ידוע שער דולר–שקל (ה-Trading Agent לא החזיר שער חי). הזינו שער במסך ההגדרות ואז עדכנו את השווי — עד אז החשבון לא נספר.</div>
      ) : null}
      <div className="card mt-4">
        <div className="card-title">חשבונות</div>
        {accounts.length ? (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>חשבון</th><th>סוג</th><th className="!text-end">שווי</th><th>עודכן</th><th className="!text-end">הופקד (משויך)</th><th className="!text-end">רווח</th><th>עדכון</th></tr></thead>
              <tbody>
                {accounts.map((a) => {
                  const dep = flowBy.get(a.id);
                  const known = knownOn(a);
                  const stale = known !== null && a.kind !== "real_estate" && ageDays(known) > 35;
                  const facts = fundFacts(a);
                  const extra = [facts.track, facts.feeFromBalancePct != null ? `דמי ניהול ${facts.feeFromBalancePct}%` : "", facts.expectedPensionMonthly ? `קצבה צפויה ${ils(facts.expectedPensionMonthly)}` : ""].filter(Boolean).join(" · ");
                  return (
                    <tr key={a.id}>
                      <td><div className="font-medium">{a.name}</div><div className="text-xs text-muted">{[a.provider, a.owner].filter(Boolean).join(" · ")}</div>{extra ? <div className="text-xs text-muted">{extra}</div> : null}</td>
                      <td><Chip tone={a.liquid ? "brand" : "muted"}>{KIND[a.kind] ?? a.kind}</Chip></td>
                      <td className="text-end"><Money value={a.value_ils} className="font-semibold" />{a.currency !== "ILS" ? <div className="num text-xs text-muted">{a.currency} {Math.round(a.value).toLocaleString()}</div> : null}{a.shares ? <div className="text-xs text-muted">{a.shares.toLocaleString(undefined, { maximumFractionDigits: 1 })} מניות {a.symbol}{a.shares_estimated ? <span className="text-warn"> · אומדן</span> : null}</div> : null}</td>
                      <td className="text-xs">{a.as_of ? <span className={stale ? "text-warn" : "text-muted"}>{dateLabel(a.as_of)}{a.source === "ibkr" ? " · IBKR" : a.source === "maslaka" ? " · מסלקה" : a.source === "ibi" ? " · דוח IBI" : a.source === "market" ? " · מחיר שוק" : a.source === "muse" ? " · Muse" : a.source === "estimate" ? " · אומדן" : ""}</span> : <span className="text-warn">אין שווי</span>}</td>
                      <td className="text-end">{dep ? <Money value={dep} /> : <span className="text-slate-300">—</span>}</td>
                      <td className="text-end">{dep && a.value_ils ? <Money value={a.value_ils - dep} signed /> : <span className="text-slate-300">—</span>}</td>
                      <td>
                        <details className="text-xs">
                          <summary className="cursor-pointer whitespace-nowrap text-brand">עדכון שווי ופרטים</summary>
                          <div className="mt-2 space-y-2">
                        <form action={updateAccount} className="flex items-center gap-1">
                          <input type="hidden" name="id" value={a.id} />
                          <input name="monthly_deposit" type="number" min="0" step="any" defaultValue={a.monthly_deposit || ""} placeholder="חודשי" className="input !w-20 !px-2 !py-1 text-xs" />
                          <input name="yearly_cap" type="number" min="0" step="any" defaultValue={a.yearly_cap ?? ""} placeholder="תקרה" className="input !w-20 !px-2 !py-1 text-xs" />
                          {a.kind === "hishtalmut" || a.kind === "gemel" || a.kind === "gemel_invest" ? <input name="opened_on" type="date" defaultValue={a.opened_on ?? ""} title="תאריך פתיחה" className="input !w-32 !px-2 !py-1 text-xs" /> : null}
                          <button className="btn-ghost">שמור</button>
                        </form>
                        <form action={addSnapshot} className="flex items-center gap-1">
                          <input type="hidden" name="account_id" value={a.id} />
                          <input name="value" type="number" min="0" step="any" placeholder={a.currency} className="input !w-24 !px-2 !py-1 text-xs" required />
                          <input name="as_of" type="date" defaultValue={today()} className="input !w-32 !px-2 !py-1 text-xs" />
                          <button className="btn-ghost">עדכן</button>
                        </form>
                        {a.provider.toUpperCase().includes("IBKR") && tradingConfigured() && !flexConfigured() ? (
                          <ActionForm action={pullIbkr} className="mt-1">
                            <input type="hidden" name="account_id" value={a.id} />
                            <Submit className="btn-ghost" pendingText="מושך…">משוך מ-IBKR</Submit>
                          </ActionForm>
                        ) : null}
                        <form action={archiveAccount}><input type="hidden" name="id" value={a.id} /><button className="btn-danger">הסר</button></form>
                          </div>
                        </details>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <Empty>עדיין לא הוגדרו חשבונות. הוסיפו את IBKR, IBI, קרנות הפנסיה, הגמל וההשתלמות כדי לראות תמונה מלאה.</Empty>}

        <details className="mt-4 border-t border-line pt-4">
          <summary className="cursor-pointer text-sm font-medium text-brand">הוספת חשבון</summary>
        <form action={addAccount} className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
          <div className="col-span-2"><label className="label">שם החשבון</label><input name="name" className="input" placeholder="קרן השתלמות אור" required /></div>
          <div><label className="label">גוף</label><input name="provider" className="input" list="providers" placeholder="IBI" /><datalist id="providers">{["IBKR", "IBI", "מיטב", "הראל", "מור", "אלטשולר שחם", "מגדל", "כלל", "הפניקס", "מנורה"].map((p) => <option key={p} value={p} />)}</datalist></div>
          <div><label className="label">סוג</label><select name="kind" className="input">{Object.entries(KIND).filter(([k]) => k !== "mixed").map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          <div><label className="label">בעלים</label><input name="owner" className="input" placeholder="אור / איילת" /></div>
          <div><label className="label">מטבע</label><select name="currency" className="input"><option>ILS</option><option>USD</option></select></div>
          <div><label className="label">שווי נוכחי</label><input name="value" type="number" min="0" step="any" className="input" /></div>
          <div><label className="label">נפתח בתאריך</label><input name="opened_on" type="date" className="input" /></div>
          <div className="flex items-end"><Submit>הוסף חשבון</Submit></div>
        </form>
        </details>
        <p className="mt-2 text-xs text-muted">
          פנסיה, גמל והשתלמות מתעדכנים מהמשיכה החודשית של Muse, ו-IBI מהדוח החודשי. אפשר גם לעדכן ידנית. פרטים: <Link className="text-brand" href="/shares">מניות</Link> · <Link className="text-brand" href="/home">הדירה</Link> · <Link className="text-brand" href="/debts">חובות</Link>. חשבון דולרי מומר לפי שער {usd ? usd.toFixed(3) : "שלא הוגדר עדיין (הגדרות)"}.
        </p>
      </div>

      {nw.otherAccounts.length ? (
        <Fold title={`לא נספרים בסכום (${nw.otherAccounts.length})`} className="mt-4">
          <p className="mb-3 text-xs text-muted">קופות שהיתרה שלהן ישנה מהסכום הכולל שהתקבל מהגוף, קופות שנסגרו וחסכונות של הילדים. הן מוצגות כאן כדי שלא ייספרו פעמיים.</p>
          <div className="overflow-x-auto"><table className="tbl"><thead><tr><th>חשבון</th><th>למה לא נספר</th><th className="!text-end">יתרה אחרונה</th><th>נכון ל-</th></tr></thead><tbody>
            {nw.otherAccounts.map((a) => <tr key={a.id}><td>{a.name}<div className="text-xs text-muted">{[a.provider, a.owner].filter(Boolean).join(" · ")}</div></td><td className="text-xs">{!a.counted ? "לא שלכם, רק במעקב" : fundFacts(a).closed ? "כבר לא מופיע אצל הגוף" : a.aggregate ? "הוחלף בפירוט הקופות" : `כלול בסך הכול של ${a.provider}`}</td><td className="text-end"><Money value={a.value_ils} /></td><td className="num">{dateLabel(a.as_of)}</td></tr>)}
          </tbody></table></div>
        </Fold>
      ) : null}

      <div id="bulk" className="scroll-mt-16" />
      <Fold title="עדכון כל החשבונות מדוח אחד" className="mt-4" open={updating}>
        <p className="mb-3 text-xs text-muted">קיבלתם דוח מסלקה? הזינו תאריך ואת הסכומים שהשתנו, ושמרו פעם אחת. שדה ריק לא משתנה.</p>
        <ActionForm action={bulkSnapshots}>
          <div className="mb-3 w-44"><label className="label" htmlFor="bulk-date">תאריך הדוח</label><input id="bulk-date" name="as_of" type="date" max={today()} defaultValue={today()} className="input" required /></div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {[...accounts, ...nw.otherAccounts].filter((a) => !a.aggregate && a.kind !== "rsu" && a.kind !== "real_estate" && !fundFacts(a).closed).map((a) => (
              <label key={a.id}><span className="label">{a.name} · {a.as_of ? dateLabel(a.as_of) : "אין שווי"}</span><input name={`value_${a.id}`} type="number" min="0" step="any" placeholder={`${Math.round(a.value).toLocaleString()} ${a.currency}`} className="input" /></label>
            ))}
          </div>
          <div className="mt-3"><Submit>שמור הכול</Submit></div>
        </ActionForm>
      </Fold>

      {hishtalmut.length ? (
        <div className="card mt-4">
          <div className="card-title">קרנות השתלמות — מועד נזילות</div>
          <div className="overflow-x-auto">
          <table className="tbl"><thead><tr><th>קרן</th><th>נפתחה</th><th>נזילה מ-</th><th className="!text-end">שווי</th><th /></tr></thead><tbody>
            {hishtalmut.map(({ a, liquidOn, monthsLeft }) => (
              <tr key={a.id}>
                <td>{a.name}<div className="text-xs text-muted">{[a.provider, a.owner].filter(Boolean).join(" · ")}</div></td>
                <td className="num">{a.opened_on ? dateLabel(a.opened_on) : <span className="text-warn">חסר — הזינו בטבלה למעלה</span>}</td>
                <td className="num">{liquidOn ? dateLabel(liquidOn) : "—"}</td>
                <td className="text-end"><Money value={a.value_ils} /></td>
                <td>{monthsLeft === null ? null : monthsLeft === 0 ? <Chip tone="pos">נזילה</Chip> : monthsLeft <= 12 ? <Chip tone="warn">בעוד {monthsLeft} חודשים</Chip> : <Chip>בעוד {Math.round(monthsLeft / 12 * 10) / 10} שנים</Chip>}</td>
              </tr>
            ))}
          </tbody></table>
          </div>
          <p className="mt-2 text-xs text-muted">קרן השתלמות נזילה 6 שנים מההפקדה הראשונה (או 3 שנים למטרת לימודים / בגיל פרישה). כספים נזילים אפשר להשאיר לצבירה פטורה ממס — או לשקול אותם כחלק מכרית הביטחון.</p>
        </div>
      ) : null}

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <div className="card">
          <div className="card-title">חלוקת נכסים</div>
          {byKind.size ? <Donut data={[...byKind].map(([name, value]) => ({ name, value: Math.round(value) }))} /> : <Empty>אין נתונים</Empty>}
        </div>
        <div className="card">
          <div className="card-title">שווי ההשקעות לאורך זמן</div>
          {hasHistory ? <ValueLine name="שווי" data={history.filter((h) => Number(h.total) > 0).map((h) => ({ label: monthLabel(h.month, true), value: Math.round(Number(h.total)) }))} /> : <Empty>הגרף יתמלא ככל שיתווספו עדכוני שווי</Empty>}
        </div>
        <div className="card">
          <div className="card-title">הפקדות נטו מהתזרים (12 חודשים)</div>
          <SimpleBars name="הפקדות" data={deposits.map((d) => ({ label: monthLabel(d.month, true), value: Math.round(Number(d.out)) }))} />
        </div>
      </div>

      <Fold title="העברות להשקעות — שיוך לחשבון" className="mt-4">
        <p className="mb-3 text-xs text-muted">העברות גדולות מהעו״ש (ש-RiseUp מוציא מהתזרים) והפקדות לחיסכון. שיוך לחשבון מאפשר לראות כמה הופקד מול השווי הנוכחי.</p>
        {transfers.length ? (
          <div className="max-h-96 overflow-y-auto">
            <table className="tbl">
              <thead><tr><th>תאריך</th><th>תיאור</th><th className="!text-end">סכום</th><th>חשבון השקעה</th></tr></thead>
              <tbody>
                {transfers.map((t) => (
                  <tr key={t.transaction_id}>
                    <td className="num">{dateLabel(t.tx_date)}</td>
                    <td>{t.business_name} {t.is_excluded ? <Chip>מחוץ לתזרים</Chip> : null}</td>
                    <td className="text-end"><Money value={(t.is_income ? 1 : -1) * Number(t.amount)} signed /></td>
                    <td>
                      <form action={setTxAccount}>
                        <input type="hidden" name="transaction_id" value={t.transaction_id} />
                        <AutoSelect name="account_id" defaultValue={String(t.invest_account_id ?? "")} className="rounded border border-line bg-white px-1 py-1 text-xs">
                          <option value="">לא משויך</option>
                          {[...accounts, ...nw.otherAccounts].filter((a) => !a.aggregate).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                        </AutoSelect>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>לא נמצאו העברות</Empty>}
      </Fold>
    </>
  );
}
