import { ils } from "@/lib/format";

export function PageHeader({ title, subtitle, children }: { title: string; subtitle?: string; children?: React.ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold">{title}</h1>
        {subtitle ? <p className="mt-1 text-sm text-muted">{subtitle}</p> : null}
      </div>
      {children ? <div className="flex flex-wrap items-center gap-2">{children}</div> : null}
    </div>
  );
}

export function Stat({ label, value, hint, tone, updated }: { label: string; value: string; hint?: string; updated?: string; tone?: "pos" | "neg" | "warn" }) {
  const color = tone === "pos" ? "text-pos" : tone === "neg" ? "text-neg" : tone === "warn" ? "text-warn" : "text-ink";
  return (
    <div className="card">
      <div className="text-xs font-medium text-muted">{label}</div>
      <div className={`mt-1 text-xl font-bold tabular-nums sm:text-2xl ${color}`}>{value}</div>
      {hint ? <div className="mt-1 text-xs text-muted">{hint}</div> : null}
      {updated ? <div className="mt-1 text-[11px] text-slate-400">עודכן {updated}</div> : null}
    </div>
  );
}

/** A card that starts closed, for detail most visits don't need. */
export function Fold({ title, children, className = "", open = false }: { title: React.ReactNode; children: React.ReactNode; className?: string; open?: boolean }) {
  return (
    <details open={open} className={`card group ${className}`}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-base font-semibold [&::-webkit-details-marker]:hidden">
        <span>{title}</span>
        <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 text-muted transition group-open:rotate-180" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m6 9 6 6 6-6" /></svg>
      </summary>
      <div className="mt-4">{children}</div>
    </details>
  );
}

export function Money({ value, signed = false, className = "" }: { value: number; signed?: boolean; className?: string }) {
  const tone = signed ? (value > 0 ? "text-pos" : value < 0 ? "text-neg" : "") : "";
  return <span className={`num ${tone} ${className}`}>{ils(value)}</span>;
}

export function Chip({ children, tone = "muted" }: { children: React.ReactNode; tone?: "muted" | "brand" | "pos" | "neg" | "warn" }) {
  const cls = {
    muted: "bg-slate-100 text-slate-600",
    brand: "bg-brand-soft text-brand-dark",
    pos: "bg-green-50 text-pos",
    neg: "bg-red-50 text-neg",
    warn: "bg-amber-50 text-warn",
  }[tone];
  return <span className={`chip ${cls}`}>{children}</span>;
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="rounded-lg border border-dashed border-line px-4 py-8 text-center text-sm text-muted">{children}</div>;
}

export function Bar({ value, max, tone = "brand" }: { value: number; max: number; tone?: "brand" | "neg" | "warn" }) {
  const width = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  const color = tone === "neg" ? "bg-neg" : tone === "warn" ? "bg-warn" : "bg-brand";
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
      <div className={`h-full rounded-full ${color}`} style={{ width: `${width}%` }} />
    </div>
  );
}
