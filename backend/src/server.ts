import "./env.js";
import { loadLongHistory } from "./data/prices.js";
import express from "express";
import cors from "cors";
import { fetchQuotes } from "./services/market.js";
import { evaluateAllIndicators, updateSlowIndicator } from "./services/indicators.js";
import { fetchAllNews, fetchNewsByCategory } from "./services/news.js";
import { checkAlerts, getAlertHistory } from "./services/alerts.js";
import { generateExecutionPlan, approveOrders, rejectOrders, getApprovedOrders, getExecutionPlan, listExecutionPlans, getOrderHistory, generateIBKRCommands, markOrderSent, markOrderFilled, executeApprovedOrder } from "./services/execution.js";
import { authStatus, tickle, getAccounts, getPositions, getLedger, confirmOrderReply, cancelOrder, isLive as ibkrIsLive } from "./services/ibkr.js";
import { fetchAllResearch, fetchResearchByCategory, searchResearch } from "./services/research.js";
import { analyzeWithGemini, analyzeWithComposioGemini, analyzeAuto, generateMarketInsight, getAnalysisHistory } from "./services/llm.js";
import { queryGoogleFinance, getTickerInsight } from "./services/google-finance.js";
import { catchUp, startCronJobs, getLastIndicatorRun, tick } from "./cron.js";
import { holdRoute, inCloud } from "./cloud.js";
import { engine } from "./routes/engine.js";
import { authEnabled, rateLimit, requireApiToken } from "./auth.js";
import { dbConfigured, dbError, dbReady, migrate } from "./db.js";
import { listAssets, seedUniverse } from "./data/universe.js";
import { seedBoard } from "./engine/ideas.js";
import { countPages } from "./engine/courtesy.js";
import { seedBuilds } from "./engine/builds.js";
import { tidyBook } from "./engine/autopilot.js";
import { getProviders } from "./data/providers.js";
import { routeFor } from "./engine/llmRouter.js";

const app = express();
const PORT = parseInt(process.env.PORT || "3001", 10);

const allowedOrigins = (process.env.ALLOWED_ORIGINS || "").split(",").filter(Boolean);
app.use(cors({
  origin: (origin, cb) => {
    if (!origin || allowedOrigins.length === 0 || allowedOrigins.includes(origin)) cb(null, true);
    else cb(null, false);
  },
}));
app.set("trust proxy", 1);
app.use(rateLimit);
app.use(countPages);
app.use(requireApiToken);
const json = express.json();
app.use((req, res, next) => (req.path === "/api/data/ingest" || req.path === "/api/bridge/wealth" ? next() : json(req, res, next)));

// === Health ===
app.get("/api/health", (_req, res) => {
  const last = getLastIndicatorRun();
  res.json({
    status: dbReady() ? "ok" : "degraded",
    uptime: process.uptime(),
    lastIndicatorCheck: last ? new Date(last.ts).toISOString() : null,
    services: {
      database: dbReady(), databaseError: dbConfigured() ? dbError() : "DATABASE_URL not set",
      priceProviders: getProviders().map((p) => p.name),
      llm: routeFor("complex"),
      ibkrLive: ibkrIsLive(),
      apiAuth: authEnabled(),
    },
  });
});

// === Google Cloud: no timers there, so Cloud Scheduler calls /api/tick and long work keeps /api/hold open ===
app.post("/api/hold", (req, res) => void holdRoute(req, res));
app.post("/api/tick", async (_req, res) => { try { res.json(await tick()); } catch (e) { console.error("[tick]", e); res.status(500).json({ error: e instanceof Error ? e.message : String(e) }); } });

app.use(engine);

// === Market Data ===
app.get("/api/market-data", async (req, res) => {
  try {
    const tickers = ((req.query.tickers as string) || "SPY,QQQ,^VIX,GC=F,USDILS=X").split(",");
    const quotes = await fetchQuotes(tickers);
    res.json({ quotes, ts: Date.now() });
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch market data" });
  }
});

// === Indicators ===
app.get("/api/indicators", async (_req, res) => {
  try {
    const cached = getLastIndicatorRun();
    if (cached && Date.now() - cached.ts < 5 * 60 * 1000) {
      return res.json({ indicators: cached.indicators, cached: true, ts: cached.ts });
    }
    const indicators = await evaluateAllIndicators();
    res.json({ indicators, cached: false, ts: Date.now() });
  } catch (err) {
    res.status(500).json({ error: "Failed to evaluate indicators" });
  }
});

app.post("/api/indicators/update", (req, res) => {
  const { key, value, source } = req.body;
  if (!key || value == null) return res.status(400).json({ error: "Missing key or value" });
  updateSlowIndicator(key, value, source || "manual");
  res.json({ ok: true });
});

// === Portfolio Tracking ===
app.get("/api/portfolio/track", async (_req, res) => {
  try {
    const indicators = await evaluateAllIndicators();
    const triggered = indicators.filter(i => i.triggered);
    const ilTickers = dbReady() ? (await listAssets()).filter((x) => x.market === "IL").map((x) => x.symbol) : [];
    const quotes = await fetchQuotes(ilTickers);
    res.json({ indicators, triggered, quotes, ts: Date.now() });
  } catch (err) {
    res.status(500).json({ error: "Failed to track portfolio" });
  }
});

// === News ===
app.get("/api/news", async (req, res) => {
  try {
    const category = req.query.category as string | undefined;
    const items = category ? await fetchNewsByCategory(category as any) : await fetchAllNews();
    res.json({ items, ts: Date.now() });
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch news" });
  }
});

// === Alerts ===
app.get("/api/alerts", (_req, res) => {
  const limit = parseInt(((_req.query.limit as string) || "50"), 10);
  res.json({ alerts: getAlertHistory(limit), ts: Date.now() });
});

// === Summary ===
app.get("/api/summary", async (_req, res) => {
  try {
    const indicators = await evaluateAllIndicators();
    const triggered = indicators.filter(i => i.triggered);
    const news = await fetchAllNews();
    const topNews = news.slice(0, 5);

    const sentiment = triggered.filter(i => i.type === "buy_signal").length > triggered.filter(i => i.type === "sell_signal").length
      ? "bullish" : triggered.filter(i => i.type === "sell_signal").length > 0 ? "bearish" : "neutral";

    const summary = {
      sentiment,
      triggeredCount: triggered.length,
      buySignals: triggered.filter(i => i.type === "buy_signal").map(i => i.name),
      sellSignals: triggered.filter(i => i.type === "sell_signal").map(i => i.name),
      topHeadlines: topNews.map(n => ({ title: n.title, source: n.source })),
      recommendation: sentiment === "bullish"
        ? "Market conditions favor equity accumulation. Consider deploying cash reserves."
        : sentiment === "bearish"
        ? "Defensive positioning recommended. Review hedging allocations."
        : "Hold current allocations. No strong directional signals.",
      ts: Date.now(),
    };
    res.json(summary);
  } catch (err) {
    res.status(500).json({ error: "Failed to generate summary" });
  }
});

// === Execution / Orders ===
app.post("/api/orders/plan", (req, res) => {
  try {
    const { allocations, currentPositions = {}, cashAvailable = 0 } = req.body;
    if (!allocations) return res.status(400).json({ error: "Missing allocations" });
    const plan = generateExecutionPlan(allocations, currentPositions, cashAvailable);
    res.json(plan);
  } catch (err) {
    res.status(500).json({ error: "Failed to generate execution plan" });
  }
});

app.post("/api/orders/approve", (req, res) => {
  const { planId, orderIds } = req.body;
  if (!planId || !orderIds) return res.status(400).json({ error: "Missing planId or orderIds" });
  const result = approveOrders(planId, orderIds);
  if (result.error) return res.status(404).json({ error: result.error });
  res.json(result.plan);
});

app.post("/api/orders/reject", (req, res) => {
  const { planId, orderIds } = req.body;
  if (!planId || !orderIds) return res.status(400).json({ error: "Missing planId or orderIds" });
  const result = rejectOrders(planId, orderIds);
  if (result.error) return res.status(404).json({ error: result.error });
  res.json(result.plan);
});

app.get("/api/orders/approved/:planId", (req, res) => {
  const orders = getApprovedOrders(req.params.planId);
  const commands = generateIBKRCommands(orders);
  res.json({ orders, ibkrCommands: commands });
});

app.post("/api/orders/send", (req, res) => {
  const { planId, orderId, ibkrOrderId } = req.body;
  if (!planId || !orderId || !ibkrOrderId) return res.status(400).json({ error: "Missing fields" });
  const ok = markOrderSent(planId, orderId, ibkrOrderId);
  res.json({ ok });
});

app.post("/api/orders/filled", (req, res) => {
  const { planId, orderId } = req.body;
  if (!planId || !orderId) return res.status(400).json({ error: "Missing fields" });
  const ok = markOrderFilled(planId, orderId);
  res.json({ ok });
});

app.get("/api/orders/plan/:planId", (req, res) => {
  const plan = getExecutionPlan(req.params.planId);
  if (!plan) return res.status(404).json({ error: "Plan not found" });
  res.json(plan);
});

app.get("/api/orders/plans", (_req, res) => {
  const limit = parseInt((_req.query.limit as string) || "20", 10);
  res.json({ plans: listExecutionPlans(limit) });
});

app.get("/api/orders/history", (_req, res) => {
  const limit = parseInt((_req.query.limit as string) || "50", 10);
  res.json({ orders: getOrderHistory(limit) });
});

// === IBKR Direct Execution ===
app.get("/api/ibkr/status", async (_req, res) => {
  try {
    const [auth, tick] = await Promise.all([authStatus(), tickle()]);
    res.json({ live: ibkrIsLive(), auth, tickle: tick });
  } catch (err) {
    res.status(500).json({ error: "Failed to get IBKR status" });
  }
});

app.get("/api/ibkr/accounts", async (_req, res) => {
  try {
    res.json(await getAccounts());
  } catch (err) {
    res.status(500).json({ error: "Failed to get IBKR accounts" });
  }
});

app.get("/api/ibkr/positions", async (req, res) => {
  try {
    const accountId = (req.query.accountId as string) || "SIM123456";
    const [positions, ledger] = await Promise.all([getPositions(accountId), getLedger(accountId)]);
    res.json({ ...positions, ledger: ledger.ledger });
  } catch (err) {
    res.status(500).json({ error: "Failed to get IBKR positions" });
  }
});

app.post("/api/ibkr/execute", async (req, res) => {
  try {
    const { planId, orderId, accountId } = req.body;
    if (!planId || !orderId) return res.status(400).json({ error: "Missing planId or orderId" });
    const result = await executeApprovedOrder(planId, orderId, accountId);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: "Failed to execute order" });
  }
});

app.post("/api/ibkr/confirm", async (req, res) => {
  try {
    const { replyId, confirmed = true } = req.body;
    if (!replyId) return res.status(400).json({ error: "Missing replyId" });
    res.json(await confirmOrderReply(replyId, confirmed));
  } catch (err) {
    res.status(500).json({ error: "Failed to confirm order" });
  }
});

app.delete("/api/ibkr/order", async (req, res) => {
  try {
    const { accountId, orderId } = req.body;
    if (!accountId || !orderId) return res.status(400).json({ error: "Missing accountId or orderId" });
    res.json(await cancelOrder(accountId, orderId));
  } catch (err) {
    res.status(500).json({ error: "Failed to cancel order" });
  }
});

// === Research ===
app.get("/api/research", async (req, res) => {
  try {
    const category = req.query.category as string | undefined;
    const query = req.query.q as string | undefined;
    if (query) {
      const items = await searchResearch(query);
      return res.json({ items, ts: Date.now() });
    }
    const items = category ? await fetchResearchByCategory(category as any) : await fetchAllResearch();
    res.json({ items, ts: Date.now() });
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch research" });
  }
});

// === LLM Analysis ===
app.post("/api/llm/analyze", async (req, res) => {
  try {
    const { prompt, provider = "auto", context } = req.body;
    if (!prompt) return res.status(400).json({ error: "Missing prompt" });
    const result =
      provider === "gemini" ? await analyzeWithGemini(prompt, context)
      : provider === "composio" ? await analyzeWithComposioGemini(prompt, context)
      : await analyzeAuto(prompt, context);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: "LLM analysis failed" });
  }
});

app.post("/api/llm/insight", async (req, res) => {
  try {
    const { portfolioSummary = "", indicators = "", news = "" } = req.body;
    const insight = await generateMarketInsight(portfolioSummary, indicators, news);
    res.json(insight);
  } catch (err) {
    res.status(500).json({ error: "Market insight generation failed" });
  }
});

app.get("/api/llm/history", (_req, res) => {
  const limit = parseInt((_req.query.limit as string) || "20", 10);
  res.json({ analyses: getAnalysisHistory(limit) });
});

// === Google Finance (Gemini + Google Search grounding) ===
app.get("/api/google-finance", async (req, res) => {
  try {
    const q = (req.query.q as string | undefined)?.trim();
    if (!q) return res.status(400).json({ error: "Missing query parameter 'q'" });
    const result = await queryGoogleFinance(q);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: "Google Finance query failed" });
  }
});

app.get("/api/google-finance/ticker/:symbol", async (req, res) => {
  try {
    const result = await getTickerInsight(req.params.symbol);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: "Ticker insight failed" });
  }
});

async function boot() {
  const up = async () => { if (!(await migrate())) return false; await seedUniverse(); await seedBoard(); await seedBuilds(); await tidyBook(); console.log("[db] schema ready, universe seeded"); return true; };
  if (!(await up())) {
    console.warn(`[db] not available: ${dbConfigured() ? dbError() : "DATABASE_URL not set"} — engine routes will return 503`);
    // The database can come up after this service; keep trying instead of needing a redeploy.
    if (dbConfigured()) {
      const retry = () => setTimeout(async () => { if (await up().catch(() => false)) { if (!inCloud()) catchUp(); } else retry(); }, 20000);
      retry();
    }
  }
  if (inCloud()) return;   // the nightly job and the tick do the rest
  startCronJobs();
  setTimeout(() => { loadLongHistory().then((s) => s.length && console.log(`[prices] early years loaded for ${s.length} funds`)).catch((e) => console.error("[prices] early years:", e.message)); }, 90_000);
}
boot();


app.listen(PORT, "0.0.0.0", () => {
  console.log(`Backend running on port ${PORT}`);
});
