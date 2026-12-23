import { AlertList } from "@/components/Alerts";
import { Empty, PageHeader } from "@/components/ui";
import { loadAlerts } from "@/lib/alerts";
import { currentMonth } from "@/lib/format";

const GROUPS = ["נתונים", "תוקף", "כסף", "מסמכים"] as const;

export default async function AlertsPage() {
  const alerts = await loadAlerts(currentMonth());
  return (
    <>
      <PageHeader title="דורש טיפול" subtitle={alerts.length ? `${alerts.length} פריטים, לכל אחד פעולה בלחיצה` : undefined} />
      {alerts.length ? (
        <div className="space-y-4">
          {GROUPS.map((g) => {
            const list = alerts.filter((a) => a.group === g);
            return list.length ? <div key={g} className="card"><div className="card-title">{g}</div><AlertList alerts={list} /></div> : null;
          })}
        </div>
      ) : <Empty>הכול מטופל.</Empty>}
    </>
  );
}
