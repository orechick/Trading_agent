import cron from "node-cron";
import { evaluateAllIndicators } from "./services/indicators.js";
import { checkAlerts, sendTelegramAlert } from "./services/alerts.js";
import { fetchAllNews } from "./services/news.js";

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

export function startCronJobs() {
  cron.schedule("*/15 * * * *", runIndicatorCheck);
  cron.schedule("0 * * * *", runNewsFetch);

  console.log("[cron] Scheduled: indicators every 15m, news every 1h");

  setTimeout(runIndicatorCheck, 5000);
  setTimeout(runNewsFetch, 8000);
}
