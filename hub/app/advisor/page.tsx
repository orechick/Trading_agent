import Link from "next/link";
import { currentMonth, ils, monthLabel } from "@/lib/format";
import { capacity, netWorth } from "@/lib/queries";
import { tradingAlive, tradingConfigured, tradingOptimization, tradingSummary } from "@/lib/backend";
import { Chip, Empty, Money, PageHeader, Stat } from "@/components/ui";
import { Submit } from "@/components/Submit";
import { saveSettings } from "@/lib/actions";

const TAX_KINDS = ["hishtalmut", "gemel_invest", "gemel", "pension"];

export default async function AdvisorPage() {
  const [cap, nw, summary, optimization, alive] = await Promise.all([capacity(), netWorth(), tradingSummary(), tradingOptimization(), tradingAlive()]);
  const monthsLeft = 12 - Number(currentMonth().slice(5)) + 1;
  const dashboardUrl = process.env.TRADING_DASHBOARD_URL;

  // Split the free monthly amount: safety cushion first, then tax-advantaged room, then the market portfolio.
  let left = cap.monthlySurplus - cap.plannedMonthlyDeposits - cap.reserveMonthly;
  const steps: { title: string; amount: number; why: string; tone: "warn" | "brand" | "pos" }[] = [];
  if (cap.emergencyGap > 0 && left > 0) {
    const amount = Math.min(left, cap.emergencyGap / 6);
    steps.push({ title: "השלמת כרית ביטחון (פיקדון / קרן כספית)", amount, why: `חסרים ${ils(cap.emergencyGap)} ליעד של ${cap.emergencyMonths} חודשי הוצאות — השלמה בתוך כחצי שנה.`, tone: "warn" });
    left -= amount;
  }
  for (const a of nw.accounts.filter((x) => TAX_KINDS.includes(x.kind) && x.yearly_cap)) {
    if (left <= 0) break;
    const room = Math.max(0, a.yearly_cap! - a.monthly_deposit * 12);
    if (room <= 0) continue;
    const amount = Math.min(left, room / monthsLeft);
    steps.push({ title: `הגדלת הפקדה ל${a.name}`, amount, why: `נותרו ${ils(room)} עד התקרה השנתית שהגדרתם (${ils(a.yearly_cap)}) — אפיק עם הטבת מס.`, tone: "brand" });
    left -= amount;
  }
  if (left > 0) steps.push({ title: "תיק ההשקעות (IBKR / IBI)", amount: left, why: "היתרה הפנויה — לפי הקצאת הנכסים של ה-Trading Agent.", tone: "pos" });
  const market = steps.find((s) => s.tone === "pos")?.amount ?? 0;
  const weights = (optimization?.consensus?.length ? optimization.consensus : optimization?.allocations ?? []).filter((w) => w.weight > 0).sort((a, b) => b.weight - a.weight);
  const weightSum = weights.reduce((s, w) => s + w.weight, 0) || 1;
  const WATERFALL: [string, number][] = [
    ["הכנסה חודשית טיפוסית", cap.baseline.income],
    ["הוצאה חודשית טיפוסית", -cap.baseline.expense],
    ["הפקדות קבועות שכבר הוגדרו", -cap.plannedMonthlyDeposits],
    ["רזרבה להוצאות מתוכננות (12 חודשים)", -cap.reserveMonthly],
    ["השלמת כרית ביטחון", -(cap.emergencyGap / 12)],
  ];

  return (
    <>
      <PageHeader title="יועץ השקעות" subtitle="כמה אפשר להשקיע, ולאן">
        {dashboardUrl ? <a className="btn" href={dashboardUrl} target="_blank">פתח את ה-Trading Agent</a> : null}
      </PageHeader>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="אפשר להוסיף להשקעות בחודש" value={ils(cap.additionalMonthly)} tone={cap.additionalMonthly > 0 ? "pos" : "warn"} hint={cap.additionalMonthly > 0 ? `${ils(cap.additionalMonthly * 12)} בשנה` : "כרגע אין עודף פנוי"} />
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
              <tr className="bg-paper font-semibold"><td>פנוי להשקעה נוספת בחודש</td><td className="text-end"><Money value={cap.additionalMonthly} signed /></td></tr>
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
        <div className="mb-3 flex items-center justify-between">
          <div className="card-title !mb-0">הקצאת התיק לפי ה-Trading Agent</div>
          {summary ? <Chip tone={summary.sentiment === "bullish" ? "pos" : summary.sentiment === "bearish" ? "neg" : "muted"}>{summary.sentiment === "bullish" ? "סנטימנט חיובי" : summary.sentiment === "bearish" ? "סנטימנט שלילי" : "סנטימנט ניטרלי"} · {summary.triggeredCount} אינדיקטורים פעילים</Chip> : null}
        </div>
        {!tradingConfigured() ? (
          <Empty>לא הוגדר BACKEND_URL — אין חיבור ל-Trading Agent.</Empty>
        ) : weights.length ? (
          <>
            <p className="mb-2 text-xs text-muted">
              האופטימיזציה האחרונה: רמת סיכון {optimization!.riskLevel}/10, אופק {optimization!.horizon}, {new Date(optimization!.ts).toLocaleDateString("he-IL")}.
              {market > 0 ? ` כך מתחלקים ${ils(market)} לחודש:` : ""}
            </p>
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead><tr><th>נכס</th><th>שוק</th><th className="!text-end">משקל</th>{market > 0 ? <th className="!text-end">לחודש</th> : null}<th>נימוק</th></tr></thead>
                <tbody>
                  {weights.slice(0, 15).map((w) => (
                    <tr key={w.ticker}>
                      <td><span className="font-medium">{w.ticker}</span> <span className="text-xs text-muted">{w.name}</span></td>
                      <td>{w.market}</td>
                      <td className="num text-end">{((w.weight / weightSum) * 100).toFixed(1)}%</td>
                      {market > 0 ? <td className="text-end"><Money value={(w.weight / weightSum) * market} /></td> : null}
                      <td className="max-w-md text-xs text-muted">{w.rationale}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <Empty>{alive ? "ה-Trading Agent מחובר, אך עדיין לא הורצה בו אופטימיזציה. הריצו אופטימיזציה שם כדי לראות כאן חלוקה לפי נכסים." : "ה-Trading Agent לא זמין כרגע."}</Empty>
        )}
        <p className="mt-3 text-xs text-muted">
          ה-Trading Agent יכול למשוך את התמונה הזו בעצמו מ-<span className="num">GET /api/bridge/capacity</span> (עם BRIDGE_TOKEN), כדי להתאים את גודל התיק לתזרים האמיתי של {monthLabel(currentMonth())}.
        </p>
      </div>
    </>
  );
}
