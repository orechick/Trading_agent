import { Suspense } from "react";
import Link from "next/link";
import { currentMonth, dateLabel, ils, monthLabel } from "@/lib/format";
import { netWorth, stamps } from "@/lib/queries";
import { decision } from "@/lib/goals";
import { GoalList } from "@/components/Goals";
import { tradingAlive, tradingConfigured, tradingOptimization, tradingSummary } from "@/lib/backend";
import { Chip, Empty, Money, PageHeader, Stat } from "@/components/ui";
import { Submit } from "@/components/Submit";
import { saveSettings } from "@/lib/actions";

const TAX_KINDS = ["hishtalmut", "gemel_invest", "gemel", "pension"];

export default async function AdvisorPage() {
  const [plan, nw, at] = await Promise.all([decision(), netWorth(), stamps()]);
  const { cap } = plan;
  const monthsLeft = 12 - Number(currentMonth().slice(5)) + 1;
  const dashboardUrl = process.env.TRADING_DASHBOARD_URL;

  // The same money as in the table next to it: cushion first, then goals, then tax-advantaged room, then the portfolio.
  const free = Math.max(0, cap.monthlySurplus - cap.committedMonthly - cap.reserveMonthly);
  const cushion = Math.min(free, cap.cushionMonthly);
  let left = plan.toInvest;
  const steps: { title: string; amount: number; why: string; tone: "warn" | "brand" | "pos" }[] = [];
  if (cushion > 0) {
    steps.push({ title: "כרית ביטחון (פיקדון או קרן כספית)", amount: cushion, why: `חסרים ${ils(cap.emergencyGap)} ליעד של ${cap.emergencyMonths} חודשי הוצאות. בקצב הזה: ${Math.ceil(cap.emergencyGap / cushion)} חודשים.`, tone: "warn" });
  }
  for (const g of plan.goals.filter((x) => x.funded > 0)) {
    steps.push({ title: `יעד: ${g.name}`, amount: g.funded, why: `${ils(g.remaining)} עד ${monthLabel(g.due_month)}. ${g.funded >= g.monthly - 0.5 ? "מספיק כדי להגיע בזמן." : `צריך ${ils(g.monthly)} בחודש כדי להגיע בזמן.`}`, tone: "brand" });
  }
  for (const a of [...nw.accounts, ...nw.otherAccounts.filter((x) => x.counted)].filter((x) => TAX_KINDS.includes(x.kind) && x.yearly_cap)) {
    if (left <= 0) break;
    const room = Math.max(0, a.yearly_cap! - a.monthly_deposit * 12);
    if (room <= 0) continue;
    const amount = Math.min(left, room / monthsLeft);
    steps.push({ title: `הגדלת הפקדה ל${a.name}`, amount, why: `נותרו ${ils(room)} עד התקרה השנתית שהגדרתם (${ils(a.yearly_cap)}) · אפיק עם הטבת מס.`, tone: "brand" });
    left -= amount;
  }
  if (left > 0) steps.push({ title: "תיק ההשקעות (IBKR / IBI)", amount: left, why: "מה שנשאר, לפי הקצאת התיק למטה.", tone: "pos" });
  const market = steps.find((s) => s.tone === "pos")?.amount ?? 0;
  const gap = cap.monthlySurplus - cap.committedMonthly - cap.reserveMonthly - cap.cushionMonthly;
  const funded = plan.goals.reduce((sum, g) => sum + g.funded, 0);
  const WATERFALL: [string, number][] = [
    ["הכנסה חודשית טיפוסית", cap.baseline.income],
    ["הוצאה חודשית טיפוסית", -cap.baseline.expense],
    ["הפקדות שכבר יוצאות להשקעות", -cap.committedMonthly],
    ["רזרבה להוצאות מתוכננות (12 חודשים)", -cap.reserveMonthly],
    ["השלמת כרית ביטחון בתוך שנה", -cap.cushionMonthly],
  ];

  return (
    <>
      <PageHeader title="יועץ השקעות" subtitle="כמה אפשר להשקיע, ולאן">
        {dashboardUrl ? <a className="btn" href={dashboardUrl} target="_blank">פתח את ה-Trading Agent</a> : null}
      </PageHeader>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="פנוי להשקעה בחודש" value={ils(plan.toInvest)} tone={plan.toInvest > 0 ? "pos" : "warn"} hint={plan.toInvest > 0 ? `${ils(plan.toInvest * 12)} בשנה` : cap.cushionMonthly > 0 ? "העודף הולך קודם לכרית הביטחון" : "כרגע אין עודף פנוי"} updated={at.month} />
        <Stat label="סכום חד-פעמי פנוי" value={ils(cap.lumpSumAvailable)} hint={`מעל כרית הביטחון, לפי היתרה הנמוכה החזויה (${ils(cap.lowestProjectedBalance)})`} />
        <Stat label="עודף חודשי טיפוסי" value={ils(cap.monthlySurplus)} tone={cap.monthlySurplus >= 0 ? "pos" : "neg"} hint={`חציון ${cap.baseline.months.length} חודשים מלאים`} />
        <Stat label="מופקד היום להשקעות" value={ils(cap.currentMonthlyDeposits)} hint={`הוגדר בחשבונות: ${ils(cap.plannedMonthlyDeposits)} לחודש`} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <div className="card">
          <div className="card-title">איך הגענו למספר</div>
          <div className="overflow-x-auto">
          <table className="tbl">
            <tbody>
              {WATERFALL.map(([label, v]) => <tr key={label}><td>{label}</td><td className="text-end"><Money value={v} signed /></td></tr>)}
              {gap < 0 ? <tr><td>חסר כדי להשלים את הכרית בזמן</td><td className="text-end"><Money value={-gap} /></td></tr> : null}
              {funded > 0 ? <tr><td>יעדים</td><td className="text-end"><Money value={-funded} signed /></td></tr> : null}
              <tr className="bg-paper font-semibold"><td>פנוי להשקעה בחודש</td><td className="text-end"><Money value={plan.toInvest} signed /></td></tr>
            </tbody>
          </table>
          </div>
          <form action={saveSettings} className="mt-3 flex items-end gap-2 border-t border-line pt-3">
            <div><label className="label">כרית ביטחון (חודשי הוצאות)</label><input name="emergency_months" type="number" min="0" max="36" step="0.5" defaultValue={cap.emergencyMonths} className="input !w-28" /></div>
            <Submit className="btn-ghost !py-2">עדכן</Submit>
            <span className="pb-2 text-xs text-muted">נזיל כרגע: {ils(cap.liquidNow)} · יעד: {ils(cap.emergencyTarget)}</span>
          </form>
          <p className="mt-2 text-xs text-muted">הוצאות מתוכננות נלקחות ממסך <Link className="text-brand" href="/annual">התכנון השנתי</Link>, והפקדות קבועות ממסך <Link className="text-brand" href="/investments">ההשקעות</Link>.</p>
        </div>

        <div className="card">
          <div className="card-title">לאן להפנות את הכסף</div>
          {steps.length ? (
            <ol className="space-y-3">
              {steps.map((s, i) => (
                <li key={s.title} className="flex items-start justify-between gap-3">
                  <div><div className="text-sm font-medium">{i + 1}. {s.title}</div><div className="text-xs text-muted">{s.why}</div></div>
                  <Chip tone={s.tone}>{ils(s.amount)} לחודש</Chip>
                </li>
              ))}
            </ol>
          ) : <Empty>אין כרגע עודף חודשי פנוי. מסך <Link className="text-brand" href="/savings">החיסכון</Link> מראה איפה אפשר לפנות תזרים.</Empty>}
          <p className="mt-3 text-xs text-muted">תקרות ההפקדה השנתיות לאפיקים עם הטבת מס מוגדרות לכל חשבון במסך ההשקעות — הן משתנות כל שנה ולכן אינן מקודדות במערכת. אין לראות בכך ייעוץ השקעות או ייעוץ מס.</p>
        </div>
      </div>

      <div className="card mt-4">
        <div className="mb-3 flex items-center justify-between gap-2"><div className="card-title !mb-0">יעדים</div><Link href="/annual#goals" className="text-xs font-medium text-brand">{plan.goals.length ? "עריכה" : "הוספת יעד"}</Link></div>
        {plan.goals.length ? <GoalList plan={plan} accounts={nw.accounts} /> : <p className="text-sm text-muted">יעד כמו ״₪100,000 לרכב עד 2028״ יראה כמה לשים בצד בכל חודש, וכמה נשאר להשקעה.</p>}
      </div>

      <div className="card mt-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="card-title !mb-0">הקצאת התיק</div>
          <Suspense><Sentiment /></Suspense>
        </div>
        {tradingConfigured() ? <Suspense fallback={<p className="py-6 text-center text-sm text-muted">טוען מפרויקט המסחר…</p>}><Allocation market={market} /></Suspense> : <Empty>פרויקט המסחר לא מחובר.</Empty>}
      </div>
    </>
  );
}

/** Loaded after the page, because the trading project works this out on request and can take a while. */
async function Sentiment() {
  const s = await tradingSummary();
  if (!s) return null;
  const [tone, label] = s.sentiment === "bullish" ? (["pos", "סנטימנט חיובי"] as const) : s.sentiment === "bearish" ? (["neg", "סנטימנט שלילי"] as const) : (["muted", "סנטימנט ניטרלי"] as const);
  return <Chip tone={tone}>{label} · {s.triggeredCount} אינדיקטורים פעילים</Chip>;
}

const KIND: Record<string, string> = { bond: "אג״ח", equity: "מניות", etf: "קרן סל", stock: "מניה", commodity: "סחורות", cash: "מזומן", crypto: "קריפטו", gold: "זהב", fx: "מט״ח" };

async function Allocation({ market }: { market: number }) {
  const [target, alive] = await Promise.all([tradingOptimization(), tradingAlive()]);
  const weights = (target?.consensus?.length ? target.consensus : target?.allocations ?? []).filter((w) => w.weight > 0).sort((a, b) => b.weight - a.weight);
  if (!target || !weights.length) return <Empty>{alive ? "עדיין אין הקצאה. הריצו אופטימיזציה בפרויקט המסחר." : "פרויקט המסחר לא זמין כרגע."}</Empty>;
  const total = weights.reduce((s, w) => s + w.weight, 0) || 1;
  const kind = (r: string) => r.split(" · ").map((x) => KIND[x.toLowerCase()] ?? x).join(" · ");
  return (
    <>
      <dl className="mb-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
        <div><dt className="text-xs text-muted">מצב</dt><dd>{target.active ? "תיק פעיל" : "הצעה, עוד לא הופעלה"}</dd></div>
        <div><dt className="text-xs text-muted">רמת סיכון</dt><dd>{target.riskLevel} מתוך 10</dd></div>
        <div><dt className="text-xs text-muted">עודכן</dt><dd>{dateLabel(new Date(target.ts))}</dd></div>
        <div><dt className="text-xs text-muted">שיטה</dt><dd className="break-words"><bdi>{target.strategy}</bdi></dd></div>
      </dl>
      {market > 0 ? <p className="mb-2 text-sm">כך מתחלקים {ils(market)} בחודש:</p> : null}
      <div className="overflow-x-auto">
        <table className="tbl">
          <thead><tr><th>נכס</th><th>סוג</th><th className="!text-end">משקל</th>{market > 0 ? <th className="!text-end">לחודש</th> : null}</tr></thead>
          <tbody>
            {weights.map((w) => (
              <tr key={w.ticker}>
                <td><bdi className="font-medium">{w.ticker}</bdi>{w.name && w.name !== w.ticker ? <div className="text-xs text-muted"><bdi>{w.name}</bdi></div> : null}</td>
                <td className="text-xs text-muted">{kind(w.rationale)}</td>
                <td className="text-end"><span className="num">{((w.weight / total) * 100).toFixed(1)}%</span></td>
                {market > 0 ? <td className="text-end"><Money value={(w.weight / total) * market} /></td> : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
