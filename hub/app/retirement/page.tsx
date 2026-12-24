import { ActionForm } from "@/components/ActionForm";
import { Submit } from "@/components/Submit";
import { Empty, PageHeader, Stat } from "@/components/ui";
import { saveRetirement } from "@/lib/actions";
import { getSetting } from "@/lib/db";
import { currentMonth, ils } from "@/lib/format";
import { netWorth } from "@/lib/queries";

const SCENARIOS = [["זהיר", 2], ["אמצע", 4], ["אופטימי", 5.5]] as const;

/** Savings after `years` at a real yearly return, with a fixed monthly deposit. Everything is in today's money. */
function grow(start: number, monthly: number, years: number, realPct: number) {
  const m = (1 + realPct / 100) ** (1 / 12) - 1;
  const n = Math.max(0, Math.round(years * 12));
  return start * (1 + m) ** n + (m ? monthly * (((1 + m) ** n - 1) / m) : monthly * n);
}

export default async function RetirementPage() {
  const [set, nw] = await Promise.all([getSetting<{ birthYear: number; age: number; monthly: number; factor: number } | null>("retirement", null), netWorth()]);
  const deposits = nw.accounts.reduce((s, a) => s + Number(a.monthly_deposit ?? 0), 0);
  const start = nw.investments + nw.bank + nw.bankSavings + nw.bankSecurities - nw.loans - nw.cards;
  const age = set ? Number(currentMonth().slice(0, 4)) - set.birthYear : 0;
  const ages = set ? [...new Set([60, 62, 64, 67, 70, set.age])].filter((a) => a > age).sort((a, b) => a - b) : [];
  return (
    <>
      <PageHeader title="פרישה" subtitle="כמה יהיה, ומה זה אומר בחודש. הכול בכסף של היום, אחרי אינפלציה" />
      {set ? (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {SCENARIOS.map(([name, r]) => {
              const total = grow(start, set.monthly, set.age - age, r);
              return <Stat key={name} label={`${name}: ${r}% בשנה`} value={`${ils(total / set.factor)} בחודש`} hint={`חיסכון של ${ils(total)} בגיל ${set.age}, לפני מס`} />;
            })}
          </div>
          <div className="card mt-4 overflow-x-auto">
            <div className="card-title">ומה אם פורשים בגיל אחר?</div>
            <table className="tbl"><thead><tr><th>גיל</th>{SCENARIOS.map(([n]) => <th key={n} className="!text-end">{n}, בחודש</th>)}</tr></thead><tbody>
              {ages.map((a) => <tr key={a} className={a === set.age ? "font-semibold" : ""}><td>{a}</td>{SCENARIOS.map(([n, r]) => <td key={n} className="text-end">{ils(grow(start, set.monthly, a - age, r) / set.factor)}</td>)}</tr>)}
            </tbody></table>
            <p className="mt-3 text-xs text-muted">בפרישה מוקדמת הסכום החודשי בפועל יהיה נמוך יותר, כי מקדם הקצבה גבוה יותר.</p>
          </div>
        </>
      ) : <Empty>כדי לחשב צריך רק שנת לידה. את שאר המספרים אפשר לשנות.</Empty>}

      <div className="card mt-4">
        <div className="card-title">הנחות</div>
        <ActionForm action={saveRetirement}>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <label><span className="label">שנת לידה</span><input name="birthYear" inputMode="numeric" defaultValue={set?.birthYear ?? ""} className="input" required /></label>
            <label><span className="label">גיל פרישה</span><input name="age" inputMode="numeric" defaultValue={set?.age ?? 67} className="input" required /></label>
            <label><span className="label">הפקדה חודשית, כולל מעסיק</span><input name="monthly" inputMode="numeric" defaultValue={set?.monthly ?? Math.round(deposits)} className="input" required /></label>
            <label><span className="label">מקדם קצבה</span><input name="factor" inputMode="numeric" defaultValue={set?.factor ?? 200} className="input" required /></label>
          </div>
          <div className="mt-3"><Submit>חשב</Submit></div>
        </ActionForm>
        <ul className="mt-3 list-disc space-y-1 ps-5 text-xs text-muted">
          <li>נקודת הפתיחה: {ils(start)}. זה כל החיסכון וההשקעות פחות הלוואות, בלי הדירה והמשכנתא. מניות מהעבודה נספרות לפני מס.</li>
          <li>״בחודש״ הוא הסכום הכולל חלקי מקדם הקצבה. 200 הוא ערך עגול להתחלה, והמקדם שלכם מופיע בדוח השנתי של הפנסיה.</li>
          <li>התשואות הן הנחות, לא תחזית. קצבת ביטוח לאומי לא נכללת.</li>
        </ul>
      </div>
    </>
  );
}
