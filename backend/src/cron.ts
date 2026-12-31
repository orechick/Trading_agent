import cron from "node-cron";
import { evaluateAllIndicators } from "./services/indicators.js";
import { checkAlerts, sendTelegramAlert } from "./services/alerts.js";
import { fetchAllNews } from "./services/news.js";
import { dbReady, getSetting, q1, setSetting } from "./db.js";
import { runFallback } from "./engine/reviews.js";
import { intradayRefresh, runCycle } from "./engine/cycle.js";
import { membersDue } from "./data/members.js";
import { quotesAt, refreshQuotes } from "./data/quotes.js";
import { tidyPending, updateMembers } from "./engine/upkeep.js";
import { pushPending } from "./engine/watch.js";
import { feedStatus, refreshRatings } from "./engine/ratings.js";

let lastIndicatorRun: { indicators: Awaited<ReturnType<typeof evaluateAllIndicators>>; ts: number } | null = null;
let lastNewsRun: { ts: number } | null = null;

export function getLastIndicatorRun() { return lastIndicatorRun; }
export function getLastNewsRun() { return lastNewsRun; }

async function runIndicatorCheck() {
  try {
    console.log(`[cron] Indicator check at ${new Date().toISOString()}`);
    const indicators = await evaluateAllIndicators();
    lastIndicatorRun = { indicators, ts: Date.now() };
    const newAlerts = checkAlerts(indicators);
    if (newAlerts.length > 0) {
      console.log(`[cron] ${newAlerts.length} new alert(s): ${newAlerts.map(a => a.name).join(", ")}`);
      await sendTelegramAlert(newAlerts);
    }
  } catch (err) {
    console.error("[cron] Indicator check failed:", err);
  }
}

async function runNewsFetch() {
  try {
    console.log(`[cron] News fetch at ${new Date().toISOString()}`);
    await fetchAllNews(true);
    lastNewsRun = { ts: Date.now() };
  } catch (err) {
    console.error("[cron] News fetch failed:", err);
  }
}

async function runDailyCycle() {
  if (!dbReady()) return;
  console.log(`[cron] Daily cycle at ${new Date().toISOString()}`);
  const r = await runCycle({ trigger: "cron" });
  console.log(`[cron] Daily cycle ${r.ok ? "done" : "FAILED: " + r.error}`, JSON.stringify({ prices: r.steps?.prices && { updated: r.steps.prices.updated, failed: r.steps.prices.failedCount, waiting: r.steps.prices.waiting, firstError: r.steps.prices.firstError }, archived: r.steps?.book?.archived?.length, proposal: r.steps?.proposal }));
}

async function runIntraday(budgetMs?: number) {
  if (!dbReady()) return;
  try { console.log("[cron] Intraday price refresh", JSON.stringify(await intradayRefresh(budgetMs))); }
  catch (err) { console.error("[cron] Intraday refresh failed:", err); }
}

async function runReviewFallback() {
  if (!dbReady()) return;
  try { const r = await runFallback(); if (r) console.log("[cron] No Claude review in time, Gemini reviewed", JSON.stringify(r)); }
  catch (err) { console.error("[cron] Review fallback failed:", err); }
}

async function runPush() {
  if (!dbReady()) return;
  try { const r = await pushPending(); if (r) console.log("[cron] Notifications", JSON.stringify(r)); }
  catch (err) { console.error("[cron] Notifications failed:", err); }
}

async function runQuotes() {
  if (!dbReady()) return;
  try { const r = await refreshQuotes(); if (r.error || r.got < r.asked * 0.9) console.log("[cron] Quotes", JSON.stringify(r)); }
  catch (err) { console.error("[cron] Quotes failed:", err); }
}

/** The most recent weekday 22:30 UTC in the past. */
export function lastScheduledRun(now = new Date()): Date {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 22, 30));
  while (d > now || d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() - 1);
  return d;
}

/** The timer can fire a moment early, so a run that began just before the hour is that night's run. */
export const nightlyMissing = (last: string | null | undefined, now = new Date()) => !last || Date.parse(last) < lastScheduledRun(now).getTime() - 10 * 60_000;

/** True once per night: the scheduler may start the same job twice. */
export const claimNight = async (night: string) => !!(await q1(`INSERT INTO settings (key, value) VALUES ('nightly_claim', to_jsonb($1::text)) ON CONFLICT (key) DO UPDATE SET value = excluded.value WHERE settings.value IS DISTINCT FROM excluded.value RETURNING key`, [night]));

/** What is due at this tick, given when each was last done. Hours are UTC. */
export function dueNow(last: Record<string, string>, now = new Date()): string[] {
  const h = now.getUTCHours(), d = now.getUTCDay(), old = (k: string, min: number) => !last[k] || now.getTime() - Date.parse(last[k]) >= min * 60_000 - 120_000;
  return [
    ...(d >= 1 && d <= 5 && h >= 7 && h <= 21 && old("quotes", 25) ? ["quotes"] : []),
    ...(d <= 5 && h >= 8 && h <= 21 && old("prices", 120) ? ["prices"] : []),
    ...(old("news", h >= 5 && h <= 22 ? 120 : 360) ? ["news"] : []),
    "review", "push",
  ];
}
let ticking: Promise<unknown> | null = null;
/** Cloud Scheduler calls this every half hour. */
export function tick() {
  return (ticking ??= (async () => {
    if (!dbReady()) throw new Error("The database is not ready.");
    const last = await getSetting<Record<string, string>>("ticks", {}), due = dueNow(last), t0 = Date.now(), took: Record<string, number> = {};
    const DO: Record<string, () => Promise<unknown>> = { quotes: runQuotes, prices: () => runIntraday(5 * 60_000), news: async () => { await runNewsFetch(); await runIndicatorCheck(); }, review: runReviewFallback, push: runPush };
    for (const k of due) { const a = Date.now(); await DO[k](); last[k] = new Date().toISOString(); took[k] = Date.now() - a; }
    await setSetting("ticks", last);
    return { due, ms: Date.now() - t0, took };
  })().finally(() => { ticking = null; }));
}

/**
 * A deploy or crash can cut the nightly run short. On start-up, close what was left open and catch up if the
 * last finished run is older than the last one that should have happened.
 */
export function catchUp() {
  setTimeout(async () => {
    try {
      const { q, q1 } = await import("./db.js");
      await q(`UPDATE runs SET status = 'interrupted', finished_at = now() WHERE status = 'running'`);
      const quoted = await quotesAt(); if (!quoted || Date.now() - Date.parse(quoted) > 3600_000) await runQuotes();
      const last = await q1<{ at: string | null }>(`SELECT max(started_at) AS at FROM runs WHERE kind = 'cycle' AND status = 'done'`);
      if (nightlyMissing(last?.at)) { console.log("[boot] the last daily run is missing, catching up"); await runDailyCycle(); }
      // the analyst log fills itself at night; on a server that never did, start it now
      else if ((await membersDue()) || (await tidyPending())) console.log("[boot] index lists", JSON.stringify(await updateMembers()));
      else if (!(await feedStatus())?.ok) console.log("[boot] analyst log", JSON.stringify(await refreshRatings()));
    } catch (err) { console.error("[boot] first cycle failed:", err); }
  }, 5000);
}

export function startCronJobs() {
  // full learning cycle once a day after the US close; price refresh through the trading day (UTC)
  cron.schedule("30 22 * * 1-5", runDailyCycle, { timezone: "UTC" });
  cron.schedule("5 8-21/2 * * 0-5", () => void runIntraday(), { timezone: "UTC" });
  // Gemini steps in when no Claude review of the daily portfolio was delivered in time
  cron.schedule("*/5 * * * *", runReviewFallback);
  cron.schedule("*/20 * * * *", runPush);
  // quotes for the Market page while either exchange is open
  cron.schedule("10,30,50 7-21 * * 1-5", runQuotes, { timezone: "UTC" });
  if (dbReady()) catchUp();

  cron.schedule("*/15 * * * *", runIndicatorCheck);
  cron.schedule("0 * * * *", runNewsFetch);

  console.log("[cron] Scheduled: indicators every 15m, news every 1h");

  setTimeout(runIndicatorCheck, 5000);
  setTimeout(runNewsFetch, 8000);
}
