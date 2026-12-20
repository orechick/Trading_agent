import { syncIfStale } from "./sync";

export function startBackgroundSync() {
  // Serverless hosts have no long-lived process; there the cron route and page loads trigger sync.
  if (!process.env.DATABASE_URL || process.env.VERCEL) return;
  const tick = () => syncIfStale(6).catch((e) => console.error("[hub] background sync failed:", e));
  setTimeout(tick, 5_000);
  setInterval(tick, 60 * 60 * 1000);
}
