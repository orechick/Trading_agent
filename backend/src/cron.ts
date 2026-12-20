import cron from "node-cron";
import { evaluateAllIndicators } from "./services/indicators.js";
import { checkAlerts, sendTelegramAlert } from "./services/alerts.js";
import { fetchAllNews } from "./services/news.js";
import { dbReady } from "./db.js";
import { intradayRefresh, runCycle } from "./engine/cycle.js";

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
  console.log(`[cron] Daily cycle ${r.ok ? "done" : "FAILED: " + r.error}`, JSON.stringify({ prices: r.steps?.prices && { updated: r.steps.prices.updated, failed: r.steps.prices.failed?.length }, proposal: r.steps?.proposal }));
}

async function runIntraday() {
  if (!dbReady()) return;
  try { console.log("[cron] Intraday price refresh", JSON.stringify(await intradayRefresh())); }
  catch (err) { console.error("[cron] Intraday refresh failed:", err); }
}

export function startCronJobs() {
  // full learning cycle once a day after the US close; price refresh through the trading day (UTC)
  cron.schedule("30 22 * * 1-5", runDailyCycle, { timezone: "UTC" });
  cron.schedule("5 8-21/2 * * 0-5", runIntraday, { timezone: "UTC" });
  // first boot with an empty database: load history and produce a first proposal without waiting for tonight
  if (dbReady()) setTimeout(async () => {
    try {
      const { q1 } = await import("./db.js");
      const n = await q1<{ n: number }>("SELECT count(*)::int AS n FROM prices");
      if (!n?.n) { console.log("[boot] empty price store — running the first cycle"); await runDailyCycle(); }
    } catch (err) { console.error("[boot] first cycle failed:", err); }
  }, 5000);

  cron.schedule("*/15 * * * *", runIndicatorCheck);
  cron.schedule("0 * * * *", runNewsFetch);

  console.log("[cron] Scheduled: indicators every 15m, news every 1h");

  setTimeout(runIndicatorCheck, 5000);
  setTimeout(runNewsFetch, 8000);
}
