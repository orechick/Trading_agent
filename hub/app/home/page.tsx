import { ActionForm } from "@/components/ActionForm";
import { Submit } from "@/components/Submit";
import { Chip, Empty, Fold, Money, PageHeader, Stat } from "@/components/ui";
import { saveHomeFacts, setHomeValue } from "@/lib/actions";
import { dateLabel, ils, num } from "@/lib/format";
import { homeData, valueHome } from "@/lib/home";
import { netWorth } from "@/lib/queries";

const KIND = { deal: "עסקה", area: "ממוצע ברחוב", city: "ממוצע רחב יותר", asking: "מחיר מבוקש" };
const AREAS = [["registeredSqm", "שטח רשום בטאבו"], ["municipalSqm", "שטח לארנונה"], ["gardenSqm", "גינה או חצר"], ["rooms", "חדרים"], ["parking", "חניות"]] as const;
const CHOICES = [
  ["floor", "קומה או מפלסים", null],
  ["condition", "מצב הדירה", [["renovated", "שופצה בשנים האחרונות"], ["good", "שמורה, בלי שיפוץ"], ["needs_work", "דורשת שיפוץ"]]],
  ["mamad", "ממ״ד", [["yes", "יש"], ["no", "אין"]]],
  ["storage", "מחסן", [["yes", "יש"], ["no", "אין"]]],
  ["elevator", "מעלית", [["yes", "יש"], ["no", "אין"]]],
  ["extension", "תוספות בנייה", [["none", "אין"], ["permit", "יש, בהיתר"], ["no_permit", "יש, בלי היתר"]]],
] as const;

export default async function HomePage() {
  const [data, nw] = await Promise.all([homeData(), netWorth()]);
  const v = valueHome(data);
  const home = nw.accounts.find((a) => a.kind === "real_estate");
  const manual = home?.source === "manual";
  const open = CHOICES.filter(([k]) => !data.facts[k]).length;
  return (
    <>
      <PageHeader title="הדירה" subtitle="אומדן לפי עסקאות דומות באזור. זו לא שמאות" />
      {home ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="טווח השווי" value={nw.homeLow < nw.homeHigh ? `${ils(nw.homeLow)} – ${ils(nw.homeHigh)}` : ils(nw.home)} hint={`${manual ? "ערך שהזנתם" : "עסקאות דומות × שטח"} · נכון ל-${dateLabel(home.as_of)}`} />
          <Stat label="נספר בשווי הנקי" value={ils(nw.home)} hint={manual ? "לפי הזנה ידנית" : "אמצע הטווח"} />
          <Stat label="הון עצמי בדירה" value={ils(nw.home - nw.mortgage)} hint={`אחרי משכנתא של ${ils(nw.mortgage)}`} />
          <Stat label="רמת ביטחון" value={manual ? "—" : (v?.confidence ?? "—")} hint={manual ? "ערך ידני" : "ככל שהשאלון מלא יותר, הטווח צר יותר"} tone={!manual && v?.confidence === "נמוכה" ? "warn" : undefined} />
        </div>
      ) : <Empty>חסרים שטח ומחירים באזור כדי לחשב אומדן. אפשר גם להזין שווי ידנית.</Empty>}

      {v && !manual ? (
        <div className="card mt-4">
          <div className="card-title">איך חושב הטווח</div>
          <p className="text-sm">מהשטח הקטן במחיר הנמוך ביותר למ״ר ({ils(v.perSqmLow)}), ועד השטח הגדול במחיר הגבוה ביותר ({ils(v.perSqmHigh)}).</p>
          {v.why.length ? <ul className="mt-2 list-disc space-y-1 ps-5 text-sm text-muted">{v.why.map((w) => <li key={w}>{w}</li>)}</ul> : null}
        </div>
      ) : null}

      <Fold title={`שאלון קצר${open ? ` (${open} שאלות פתוחות)` : ""}`} className="mt-4" open={open > 0}>
        <ActionForm action={saveHomeFacts}>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {AREAS.map(([k, label]) => <label key={k}><span className="label">{label}</span><input name={k} inputMode="decimal" defaultValue={data.facts[k] ?? ""} className="input" /></label>)}
            {CHOICES.map(([k, label, options]) => (
              <label key={k}><span className="label">{label}</span>
                {options ? <select name={k} defaultValue={data.facts[k] ?? ""} className="input"><option value="">לא ידוע</option>{options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select>
                  : <input name={k} defaultValue={data.facts[k] ?? ""} className="input" />}
              </label>
            ))}
          </div>
          <div className="mt-3"><Submit>שמור וחשב מחדש</Submit></div>
          <p className="mt-2 text-xs text-muted">השטח ומצב הדירה משנים את הטווח. שאר התשובות נשמרות לשמאי או לסוכן, ולא משנות את החישוב.</p>
        </ActionForm>
      </Fold>

      {data.comparables.length ? (
        <div className="card mt-4 overflow-x-auto">
          <div className="card-title">מקורות</div>
          <table className="tbl"><thead><tr><th>מקור</th><th>סוג</th><th>מ״ר</th><th className="!text-end">מחיר</th><th className="!text-end">למ״ר</th><th>תאריך</th></tr></thead><tbody>
            {data.comparables.map((c) => (
              <tr key={c.label}><td className="min-w-40">{c.url ? <a className="text-brand" href={c.url} target="_blank" rel="noreferrer">{c.label}</a> : c.label}{c.checked ? null : <div className="text-xs text-muted">מתוצאת חיפוש, לא נבדק בדף עצמו</div>}</td>
                <td><Chip tone={c.kind === "deal" ? "brand" : "muted"}>{KIND[c.kind]}</Chip></td><td>{c.sizeSqm ? num(c.sizeSqm) : "—"}</td><td className="text-end">{c.price ? <Money value={c.price} /> : "—"}</td><td className="text-end">{c.perSqm ? <Money value={c.perSqm} /> : "—"}</td><td className="num">{dateLabel(c.date) || "—"}</td></tr>
            ))}
          </tbody></table>
          <p className="mt-3 text-xs text-muted">ממוצעים רחבים ומחירים מבוקשים מוצגים להשוואה בלבד, ולא נכנסים לחישוב.</p>
        </div>
      ) : null}

      <Fold title="יש לכם הערכת שמאי?" className="mt-4">
        <ActionForm action={setHomeValue}>
          <div className="flex max-w-md items-end gap-2"><label className="flex-1"><span className="label">שווי ב-₪. יחליף את האומדן</span><input name="value" inputMode="numeric" className="input" required /></label><Submit>שמור</Submit></div>
        </ActionForm>
      </Fold>
    </>
  );
}
