"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

/**
 * A thin bar while the next view loads. It replaces a loading skeleton, which emptied the page for a moment and so
 * threw the scroll position back to the top on every filter click.
 */
export function Progress() {
  const path = usePathname();
  const params = useSearchParams().toString();
  const [busy, setBusy] = useState(false);
  useEffect(() => setBusy(false), [path, params]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const start = () => {
      setBusy(true);
      clearTimeout(timer);
      timer = setTimeout(() => setBusy(false), 15000);
    };
    const click = (e: MouseEvent) => {
      const a = (e.target as Element).closest?.("a");
      if (!a || a.target || a.origin !== location.origin || a.pathname.startsWith("/api/") || e.metaKey || e.ctrlKey || e.shiftKey) return;
      if (a.pathname + a.search !== location.pathname + location.search) start();
    };
    const submit = (e: SubmitEvent) => {
      const f = e.target as HTMLFormElement;
      if (f.getAttribute("action")?.startsWith("/")) start();
    };
    document.addEventListener("click", click, true);
    document.addEventListener("submit", submit, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("click", click, true);
      document.removeEventListener("submit", submit, true);
    };
  }, []);
  return busy ? <div role="status" aria-label="טוען" className="fixed inset-x-0 top-0 z-50 h-1 animate-pulse bg-brand" /> : null;
}
