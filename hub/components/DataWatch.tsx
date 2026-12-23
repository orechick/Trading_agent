"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";

/**
 * Keeps every screen on the same data: a sync that ends after a page was drawn used to leave that page with the old
 * numbers while the next one showed the new ones. Checks on arrival, on returning to the tab, and while a sync runs.
 */
export function DataWatch({ version }: { version: string }) {
  const router = useRouter();
  const path = usePathname();
  const seen = useRef(version);
  useEffect(() => { seen.current = version; }, [version]);
  useEffect(() => {
    if (path === "/login") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const check = async () => {
      clearTimeout(timer);
      if (document.hidden) return;
      try {
        const res = await fetch("/api/version", { cache: "no-store" });
        if (!res.ok || stopped) return;
        const now = (await res.json()) as { version: string; running: boolean };
        if (stopped) return;
        if (now.version !== seen.current) {
          seen.current = now.version;
          router.refresh();
        }
        if (now.running) timer = setTimeout(check, 2000);
      } catch { /* offline: the next visit checks again */ }
    };
    // The page starts its background sync just after it is drawn.
    timer = setTimeout(check, 1500);
    document.addEventListener("visibilitychange", check);
    return () => { stopped = true; clearTimeout(timer); document.removeEventListener("visibilitychange", check); };
  }, [path, router]);
  return null;
}
