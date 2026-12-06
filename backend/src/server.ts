import express from "express";
import cors from "cors";
import { fetchQuotes, fetchHistorical, generateSignals } from "./services/market.js";
import { evaluateAllIndicators, updateSlowIndicator } from "./services/indicators.js";
import { fetchAllNews, fetchNewsByCategory } from "./services/news.js";
import { checkAlerts, getAlertHistory } from "./services/alerts.js";
import { optimizePortfolio, getLastOptimization, setLastOptimization, type OptimizationRequest } from "./services/optimizer.js";
import { generateExecutionPlan, approveOrders, rejectOrders, getApprovedOrders, getExecutionPlan, listExecutionPlans, getOrderHistory, generateIBKRCommands, markOrderSent, markOrderFilled, executeApprovedOrder } from "./services/execution.js";
import { authStatus, tickle, getAccounts, getPositions, getLedger, confirmOrderReply, cancelOrder, isLive as ibkrIsLive } from "./services/ibkr.js";
import { fetchAllResearch, fetchResearchByCategory, searchResearch } from "./services/research.js";
import { analyzeWithClaude, analyzeWithGemini, analyzeWithComposioGemini, analyzeAuto, generateMarketInsight, getAnalysisHistory } from "./services/llm.js";
import { queryGoogleFinance, getTickerInsight } from "./services/google-finance.js";
import { startCronJobs, getLastIndicatorRun } from "./cron.js";

const app = express();
const PORT = parseInt(process.env.PORT || "3001", 10);

const allowedOrigins = (process.env.ALLOWED_ORIGINS || "").split(",").filter(Boolean);
app.use(cors({
  origin: (origin, cb) => {
    if (!origin || allowedOrigins.length === 0 || allowedOrigins.includes(origin)) cb(null, true);
    else cb(null, false);
  },
}));
app.use(express.json());

// === Health ===
app.get("/api/health", (_req, res) => {
  const last = getLastIndicatorRun();
  res.json({
    status: "ok",
    uptime: process.uptime(),
    lastIndicatorCheck: last ? new Date(last.ts).toISOString() : null,
    services: { market: true, indicators: true, news: true, optimizer: true, execution: true, research: true, llm: true },
  });
});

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
    const ilTickers = [
      "1159250.TA", "5121481.TA", "1159169.TA", "5118435.TA",
      "5113345.TA", "1115864.TA", "1146547.TA", "1159235.TA",
      "1159094.TA", "5131529.TA",
    ];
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

// === US & IL Algo Strategies ===
app.get("/api/algo/us", async (_req, res) => {
  try {
    const tickers = ["SPY", "VT", "XLK", "XLF", "XLE", "XLV", "EFA", "EEM", "IWM", "BND", "TLT", "TIP", "GLD", "VNQ", "DBC"];
    const historicalData = await Promise.all(tickers.map(t => fetchHistorical(t)));
    const signals: Record<string, ReturnType<typeof generateSignals>> = {};
    for (const h of historicalData) {
      signals[h.ticker] = generateSignals(h.prices);
    }
    const strategies = buildUSStrategies(signals, historicalData);
    res.json({ strategies, signals, ts: Date.now() });
  } catch (err) {
    res.status(500).json({ error: "Failed to run US algo" });
  }
});

app.get("/api/algo/il", async (_req, res) => {
  try {
    const tickers = [
      "1159250.TA", "5121481.TA", "1159169.TA", "5118435.TA",
      "5113345.TA", "1115864.TA", "1146547.TA", "1159235.TA",
      "1159094.TA", "5131529.TA",
    ];
    const historicalData = await Promise.all(tickers.map(t => fetchHistorical(t)));
    const signals: Record<string, ReturnType<typeof generateSignals>> = {};
    for (const h of historicalData) {
      signals[h.ticker] = generateSignals(h.prices);
    }
    const strategies = buildILStrategies(signals);
    res.json({ strategies, signals, ts: Date.now() });
  } catch (err) {
    res.status(500).json({ error: "Failed to run IL algo" });
  }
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

// === Portfolio Optimizer ===
app.post("/api/optimize", async (req, res) => {
  try {
    const { riskLevel = 5, horizon = "1y", capitalUS = 4000, capitalIL = 23000, algorithms = [] } = req.body as Partial<OptimizationRequest>;
    const result = await optimizePortfolio({ riskLevel, horizon: horizon as OptimizationRequest["horizon"], capitalUS, capitalIL, algorithms });
    setLastOptimization(result);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: "Optimization failed" });
  }
});

app.get("/api/optimize/last", (_req, res) => {
  const last = getLastOptimization();
  if (!last) return res.json({ error: "No optimization run yet" });
  res.json(last);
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
      : provider === "claude" ? await analyzeWithClaude(prompt, context)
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

// === Strategy Builders ===
function buildUSStrategies(signals: Record<string, ReturnType<typeof generateSignals>>, _historical: any[]) {
  const momentum: Record<string, number> = {};
  const erc: Record<string, number> = {};
  const minVar: Record<string, number> = {};
  const sentMR: Record<string, number> = {};

  const tickers = Object.keys(signals);
  const validTickers = tickers.filter(t => signals[t] != null);
  const equal = validTickers.length > 0 ? 1 / validTickers.length : 0;

  for (const t of validTickers) {
    const s = signals[t]!;
    momentum[t] = s.trend === "up" ? equal * 1.5 : s.trend === "down" ? equal * 0.5 : equal;
    erc[t] = equal;
    minVar[t] = s.momentum < 0 ? equal * 0.7 : equal;
    sentMR[t] = s.rsi < 30 ? equal * 1.8 : s.rsi > 70 ? equal * 0.3 : equal;
  }

  const normalize = (w: Record<string, number>) => {
    const sum = Object.values(w).reduce((a, b) => a + b, 0);
    if (sum === 0) return w;
    for (const k of Object.keys(w)) w[k] /= sum;
    return w;
  };

  return [
    { name: "Regime-Aware Momentum", id: "momentum", allocations: normalize(momentum), description: "Overweights uptrending assets, underweights downtrending" },
    { name: "Equal Risk Contribution", id: "erc", allocations: normalize(erc), description: "Equal allocation across all assets" },
    { name: "Sentiment + Mean Reversion", id: "sent_mr", allocations: normalize(sentMR), description: "Buys oversold, sells overbought based on RSI" },
    { name: "Minimum Variance", id: "min_var", allocations: normalize(minVar), description: "Reduces exposure to negative momentum assets" },
  ];
}

function buildILStrategies(signals: Record<string, ReturnType<typeof generateSignals>>) {
  const tickers = Object.keys(signals);
  const validTickers = tickers.filter(t => signals[t] != null);
  const equal = validTickers.length > 0 ? 1 / validTickers.length : 0;

  const defensive: Record<string, number> = {};
  const growth: Record<string, number> = {};
  const balanced: Record<string, number> = {};

  const bondLike = ["5131529.TA", "1159094.TA"];
  const growthLike = ["1159250.TA", "1159169.TA", "5113345.TA"];

  for (const t of validTickers) {
    defensive[t] = bondLike.includes(t) ? equal * 1.5 : equal * 0.7;
    growth[t] = growthLike.includes(t) ? equal * 1.5 : equal * 0.7;
    balanced[t] = equal;
  }

  const normalize = (w: Record<string, number>) => {
    const sum = Object.values(w).reduce((a, b) => a + b, 0);
    if (sum === 0) return w;
    for (const k of Object.keys(w)) w[k] /= sum;
    return w;
  };

  return [
    { name: "Defensive Income", id: "defensive", allocations: normalize(defensive), description: "Overweights bonds and gold" },
    { name: "Growth Tilt", id: "growth", allocations: normalize(growth), description: "Overweights S&P, NASDAQ, TA-125" },
    { name: "Balanced TASE", id: "balanced", allocations: normalize(balanced), description: "Equal weight across all IL holdings" },
  ];
}

startCronJobs();

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Backend running on port ${PORT}`);
});
