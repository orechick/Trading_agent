"use client";

import { useActionState } from "react";

type Action = (prev: string | null, form: FormData) => Promise<string | null>;

/** A form whose server action reports back a one-line status message. */
export function ActionForm({ action, children, className }: { action: Action; children: React.ReactNode; className?: string }) {
  const [message, formAction] = useActionState(action, null);
  return (
    <form action={formAction} className={className}>
      {children}
      {message ? <p className="mt-2 text-sm text-muted" role="status">{message}</p> : null}
    </form>
  );
}
