import Link from "next/link";
import type { Alert, AlertAction } from "@/lib/alerts";
import { acceptReading, addPlanItems, confirmMatch, pullFlex, renewDocument, setBudget, setDeadline, snoozeAlert, syncNow } from "@/lib/actions";
import { ActionForm } from "./ActionForm";
import { Submit } from "./Submit";

/** The one tap that settles an alert. */
export function AlertButton({ action: a }: { action: AlertAction }) {
  const go = <Submit className="btn-ghost !border-brand !text-brand" pendingText="רגע…">{a.label}</Submit>;
  switch (a.kind) {
    case "link": return <Link href={a.href} className="btn-ghost !border-brand !text-brand">{a.label}</Link>;
    case "sync": return <form action={syncNow}><input type="hidden" name="months" value="3" />{go}</form>;
    case "flex": return <ActionForm action={pullFlex}>{go}</ActionForm>;
    case "match": return <form action={confirmMatch}><input type="hidden" name="id" value={a.docId} /><input type="hidden" name="transaction_id" value={a.txId} />{go}</form>;
    case "plan": return <form action={addPlanItems}><input type="hidden" name="items" value={a.items} />{go}</form>;
    case "reading": return <ActionForm action={acceptReading}><input type="hidden" name="id" value={a.id} />{go}</ActionForm>;
    case "renew": return <form action={renewDocument}><input type="hidden" name="id" value={a.docId} />{go}</form>;
    case "deadline": return <form action={setDeadline}><input type="hidden" name="key" value={a.key} /><input type="hidden" name="done" value="1" />{go}</form>;
    case "budget": return <form action={setBudget}><input type="hidden" name="category" value={a.category} /><input type="hidden" name="monthly" value={a.monthly} />{go}</form>;
  }
}

const DOT = { neg: "bg-neg", warn: "bg-amber-500", muted: "bg-slate-300" };

export function AlertList({ alerts }: { alerts: Alert[] }) {
  return (
    <ul className="divide-y divide-line/70 text-sm">
      {alerts.map((a) => (
        <li key={a.key} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 py-2.5 first:pt-0">
          <div className="flex min-w-0 flex-1 basis-56 items-start gap-2">
            <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${DOT[a.tone]}`} aria-hidden />
            <div className="min-w-0"><Link href={a.href} className="font-medium hover:text-brand">{a.text}</Link><div className="text-xs text-muted">{a.detail}</div></div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <AlertButton action={a.action} />
            {a.firm ? null : <form action={snoozeAlert}><input type="hidden" name="key" value={a.key} /><Submit className="px-1.5 text-xs text-muted hover:text-ink" pendingText="…">דחה חודש</Submit></form>}
          </div>
        </li>
      ))}
    </ul>
  );
}
