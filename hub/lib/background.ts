import { syncIfStale } from "./sync";

export function startBackgroundSync() {
  if (!process.env.DATABASE_URL) return;
  const tick = () => syncIfStale(6).catch((e) => console.error("[hub] background sync failed:", e));
  setTimeout(tick, 5_000);
  setInterval(tick, 60 * 60 * 1000);
}
