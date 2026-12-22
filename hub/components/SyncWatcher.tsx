"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Shown while a sync runs in the background; refreshes the page's data until it is done. */
export function SyncWatcher() {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => router.refresh(), 2000);
    return () => clearInterval(timer);
  }, [router]);
  return <span className="text-xs text-muted" role="status">מסנכרן ברקע — הנתונים יתעדכנו לבד</span>;
}
