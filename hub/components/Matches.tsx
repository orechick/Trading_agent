import { confirmMatch, confirmStrongMatches, rejectMatch } from "@/lib/actions";
import { dateLabel, ils } from "@/lib/format";
import type { Match } from "@/lib/matches";
import { Submit } from "./Submit";
import { Chip } from "./ui";

/** Receipts next to the charge they probably belong to, for the user to confirm or reject. */
export function MatchReview({ matches }: { matches: Match[] }) {
  if (!matches.length) return null;
  const strong = matches.filter((m) => m.strong);
  return (
    <div id="matches" className="card mb-4 scroll-mt-16">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="card-title !mb-0">התאמות לאישור ({matches.length})</div>
        {strong.length > 1 ? (
          <form action={confirmStrongMatches}>{strong.map((m) => <input key={m.docId} type="hidden" name="pair" value={`${m.docId}:${m.txId}`} />)}<Submit className="btn-ghost" pendingText="מקשר…">אשר את {strong.length} הוודאיות</Submit></form>
        ) : null}
      </div>
      <ul className="divide-y divide-line/70 text-sm">
        {matches.map((m) => (
          <li key={m.docId} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
            <div className="grid min-w-0 flex-1 basis-72 gap-x-4 gap-y-1 sm:grid-cols-2">
              <div><div className="text-xs text-muted">מסמך</div><a href={`/api/documents/${m.docId}`} target="_blank" className="font-medium hover:text-brand"><bdi>{m.vendor}</bdi></a><div className="text-xs">{m.docAmount === null ? "בלי סכום" : ils(m.docAmount)}{m.docDate ? ` · ${dateLabel(m.docDate)}` : ""}</div></div>
              <div><div className="text-xs text-muted">חיוב</div><div className="font-medium"><bdi>{m.txName}</bdi></div><div className="text-xs">{ils(m.txAmount)} · {dateLabel(m.txDate)}</div></div>
              <div className="flex flex-wrap gap-1 sm:col-span-2"><Chip tone={m.strong ? "pos" : "warn"}>{m.strong ? "ודאי" : "סביר"}</Chip>{m.reasons.map((r) => <Chip key={r}>{r}</Chip>)}</div>
            </div>
            <div className="flex gap-1.5">
              <form action={confirmMatch}><input type="hidden" name="id" value={m.docId} /><input type="hidden" name="transaction_id" value={m.txId} /><Submit pendingText="מקשר…">נכון, קשר</Submit></form>
              <form action={rejectMatch}><input type="hidden" name="id" value={m.docId} /><input type="hidden" name="transaction_id" value={m.txId} /><Submit className="btn-ghost !py-2">לא זה</Submit></form>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
