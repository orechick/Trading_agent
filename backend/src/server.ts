import express from "express";
import cors from "cors";
import { fetchQuotes, fetchHistorical, generateSignals } from "./services/market.js";
import { evaluateAllIndicators, updateSlowIndicator } from "./services/indicators.js";
import { fetchAllNews, fetchNewsByCategory } from "./services/news.js";
import { checkAlerts, getAlertHistory } from "./services/alerts.js";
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

app.get("/api/health", (_req, res) => {
  const last = getLastIndicatorRun();
  res.json({
    status: "ok",
    uptime: process.uptime(),
    lastIndicatorCheck: last ? new Date(last.ts).toISOString() : null,
  });
});

app.get("/api/market-data", async (req, res) => {
  try {
    const tickers = ((req.query.tickers as string) || "SPY,QQQ,^VIX,GC=F,USDILS=X").split(",");
    const quotes = await fetchQuotes(tickers);
    res.json({ quotes, ts: Date.now() });
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch market data" });
  }
});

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

app.get("/api/news", async (req, res) => {
  try {
    const category = req.query.category as string | undefined;
    const items = category ? await fetchNewsByCategory(category as any) : await fetchAllNews();
    res.json({ items, ts: Date.now() });
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch news" });
  }
});

app.get("/api/alerts", (_req, res) => {
  const limit = parseInt(((_req.query.limit as string) || "50"), 10);
  res.json({ alerts: getAlertHistory(limit), ts: Date.now() });
});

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
    const s = signals[t]!;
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
