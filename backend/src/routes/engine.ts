import express, { Router, type Request, type Response } from "express";
import { dbConfigured, dbError, dbReady, getPool, q, q1, getSetting, setSetting } from "../db.js";
import { dataHealth, ingestBars, liveQuote, loadMatrix, refreshPrices, refreshSymbol, addDays, today } from "../data/prices.js";
import { generateReport } from "../engine/report.js";
import { ML_FEATURES, requiredHistory, ridgeModel } from "../engine/strategies.js";
import { allProviders } from "../data/providers.js";
import { deactivateAsset, listAssets, normalizeSymbol, upsertAsset } from "../data/universe.js";
import { latestScenarios, loadPool, runScenarios, runSingleBacktest } from "../engine/scenarios.js";
import { collectSignals, currentViews, DEFAULT_SOURCE_WEIGHTS } from "../engine/signals.js";
import { llmStatus } from "../engine/llmRouter.js";
import { DEFAULT_PROFILE, evalDays, getProfile, paperState, proposeStrategies, type Profile } from "../engine/learning.js";
import { buildProposal, cycleRunning, describeTarget, runCycle } from "../engine/cycle.js";
import { generateExecutionPlan } from "../services/execution.js";

export const engine = Router();

type Handler = (req: Request, res: Response) => Promise<unknown>;
/** Every engine route needs the database; fail loudly and clearly when it is not there. */
const h = (fn: Handler) => async (req: Request, res: Response) => {
  if (!dbReady())
    return res.status(503).json({ error: dbConfigured() ? `Database is not reachable: ${dbError() ?? "connecting"}` : "No database configured (DATABASE_URL is not set)." });
  try { await fn(req, res); }
  catch (e) { console.error(`[api] ${req.method} ${req.path}:`, e); if (!res.headersSent) res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
};
const clampInt = (v: unknown, lo: number, hi: number, d: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

// ---------- system ----------
engine.get("/api/system/status", async (_req, res) => {
  const base = { db: { configured: dbConfigured(), ready: dbReady(), error: dbError() }, llm: llmStatus(), providers: allProviders().map((p) => ({ name: p.name, configured: p.configured() })), cycleRunning: cycleRunning() };
  if (!dbReady()) return res.json(base);
  try {
    const [counts, lastCycle, sources] = await Promise.all([
      q1<any>(`SELECT (SELECT count(*) FROM assets WHERE active)::int AS assets, (SELECT count(*) FROM prices)::int AS price_rows, (SELECT max(date) FROM prices) AS last_price_date,
               (SELECT count(*) FROM strategies WHERE status <> 'retired')::int AS strategies, (SELECT count(*) FROM signals WHERE published > now() - interval '14 days')::int AS signals_14d,
               (SELECT count(*) FROM portfolio_targets)::int AS targets, (SELECT count(*) FROM forecasts WHERE evaluated_at IS NOT NULL AND realized_return IS NOT NULL)::int AS forecasts_graded`),
      q1<any>(`SELECT id, status, started_at, finished_at, summary FROM runs WHERE kind = 'cycle' ORDER BY id DESC LIMIT 1`),
      q<any>(`SELECT source, ok, items, error, ts FROM source_health ORDER BY source`),
    ]);
    res.json({ ...base, counts, lastCycle, sources });
  } catch (e) { res.json({ ...base, error: String(e) }); }
});

// ---------- market data ----------
engine.get("/api/data/health", h(async (_req, res) => res.json(await dataHealth())));
engine.post("/api/data/refresh", h(async (req, res) => {
  const symbols = Array.isArray(req.body?.symbols) ? req.body.symbols.map(String) : undefined;
  const r = await refreshPrices(symbols, { force: !!req.body?.force });
  res.json({ updated: r.filter((x) => x.ok && !x.skipped).length, upToDate: r.filter((x) => x.skipped).length, failed: r.filter((x) => !x.ok), results: r });
}));
engine.get("/api/quote/:symbol", h(async (req, res) => {
  const quote = await liveQuote(req.params.symbol);
  if (!quote) return res.status(404).json({ error: `No provider returned a price for ${req.params.symbol} and none is stored.` });
  res.json(quote);
}));

/** Operator-only history load, enabled only when INGEST_TOKEN is set. Symbols must already be in the universe. */
engine.post("/api/data/ingest", express.json({ limit: "4mb" }), h(async (req, res) => {
  const token = process.env.INGEST_TOKEN;
  if (!token || req.get("x-ingest-token") !== token) return res.status(403).json({ error: "Ingest is disabled or the token is wrong." });
  const symbol = String(req.body?.symbol ?? "");
  const known = new Set([...(await listAssets(false)).map((a) => a.symbol), "USDILS=X"]);
  if (!known.has(symbol)) return res.status(400).json({ error: `Unknown symbol ${symbol}` });
  res.json(await ingestBars(symbol, Array.isArray(req.body?.bars) ? req.body.bars : [], `${String(req.body?.source ?? "manual").slice(0, 20)}-ingest`));
}));

// ---------- universe ----------
engine.get("/api/universe", h(async (_req, res) => {
  const assets = await listAssets(false);
  const cov = await q<any>(`SELECT symbol, count(*)::int AS rows, min(date) AS first, max(date) AS last FROM prices GROUP BY symbol`);
  const by = Object.fromEntries(cov.map((c) => [c.symbol, c]));
  res.json({ assets: assets.map((a) => ({ ...a, history: by[a.symbol] ?? null })) });
}));
engine.post("/api/universe", h(async (req, res) => {
  const symbol = normalizeSymbol(String(req.body?.symbol ?? ""));
  if (!symbol) return res.status(400).json({ error: "Invalid symbol. Use a ticker such as NVDA or LUMI.TA." });
  const il = symbol.endsWith(".TA");
  const kind = req.body?.kind === "etf" ? "etf" : "stock";
  const cls = ["equity", "bond", "gold", "commodity", "reit"].includes(req.body?.asset_class) ? req.body.asset_class : "equity";
  const asset = await upsertAsset({ symbol, name: String(req.body?.name || symbol).slice(0, 80), kind, asset_class: cls, market: il ? "IL" : "US", currency: il ? "ILA" : "USD", active: true });
  const r = await refreshSymbol(symbol, 12, true);
  if (!r.ok) { await deactivateAsset(symbol); return res.status(422).json({ error: `No price provider has data for ${symbol} (${r.error ?? "no data"}). It was not added.` }); }
  res.json({ asset, prices: r });
}));
engine.delete("/api/universe/:symbol", h(async (req, res) => { await deactivateAsset(req.params.symbol); res.json({ ok: true }); }));

// ---------- investor profile ----------
engine.get("/api/profile", h(async (_req, res) => res.json({ profile: await getProfile(), evalDays: evalDays((await getProfile()).horizonDays) })));
engine.put("/api/profile", h(async (req, res) => {
  const cur = await getProfile(), b = req.body ?? {};
  const profile: Profile = {
    riskLevel: clampInt(b.riskLevel, 1, 10, cur.riskLevel),
    horizonDays: clampInt(b.horizonDays, 7, 3650, cur.horizonDays),
    backtestYears: clampInt(b.backtestYears, 3, 15, cur.backtestYears),
    capital: { usd: Math.max(0, Number(b.capital?.usd ?? cur.capital.usd)) || 0, ils: Math.max(0, Number(b.capital?.ils ?? cur.capital.ils)) || 0 },
    taxRate: Number.isFinite(Number(b.taxRate)) ? Math.max(0, Math.min(0.6, Number(b.taxRate))) : cur.taxRate,
  };
  await setSetting("profile", profile);
  res.json({ profile, evalDays: evalDays(profile.horizonDays) });
}));

// ---------- strategies, scenarios, backtests ----------
engine.get("/api/strategies", h(async (_req, res) => {
  await loadPool();
  const rows = await q<any>(
    `SELECT s.key, s.name, s.family, s.params, s.origin, s.status, s.meta_weight, s.rationale, s.source_ref, s.created_at,
            f.validation_fitness, f.test_cagr
     FROM strategies s LEFT JOIN (
       SELECT strategy_key, avg(fitness) FILTER (WHERE segment = 'validation')::float AS validation_fitness,
              avg((metrics->>'cagr')::float) FILTER (WHERE segment = 'test') AS test_cagr
       FROM backtests WHERE run_id = (SELECT max(id) FROM runs WHERE kind = 'scenarios' AND status = 'done') GROUP BY 1
     ) f ON f.strategy_key = s.key
     ORDER BY f.validation_fitness DESC NULLS LAST, s.id`);
  res.json({ strategies: rows });
}));
engine.post("/api/strategies/propose", h(async (_req, res) => res.json(await proposeStrategies())));

engine.post("/api/scenarios/run", h(async (req, res) => {
  const b = req.body ?? {}, p = await getProfile();
  const result = await runScenarios({
    start: isDate(b.start) ? b.start : addDays(today(), -Math.round(365.25 * p.backtestYears)),
    end: isDate(b.end) ? b.end : undefined,
    horizonDays: clampInt(b.horizonDays, 7, 3650, p.horizonDays),
    costBps: clampInt(b.costBps, 0, 100, 10),
    taxRate: p.taxRate,
    trigger: "manual",
  });
  res.json(result);
}));
engine.get("/api/scenarios/latest", h(async (_req, res) => res.json((await latestScenarios()) ?? { empty: true })));

engine.post("/api/backtest/run", h(async (req, res) => {
  const b = req.body ?? {};
  if (typeof b.strategyKey !== "string") return res.status(400).json({ error: "strategyKey is required" });
  res.json(await runSingleBacktest({
    strategyKey: b.strategyKey, riskLevel: clampInt(b.riskLevel, 1, 10, 5),
    start: isDate(b.start) ? b.start : undefined, end: isDate(b.end) ? b.end : undefined,
    horizonDays: clampInt(b.horizonDays, 7, 3650, 365), costBps: clampInt(b.costBps, 0, 100, 10), taxRate: (await getProfile()).taxRate,
  }));
}));

// ---------- signals ----------
engine.get("/api/signals", h(async (_req, res) => {
  const [views, sources, weights, strength] = await Promise.all([
    currentViews(), q<any>(`SELECT source, ok, items, error, ts FROM source_health ORDER BY source`),
    getSetting("signal_source_weights", DEFAULT_SOURCE_WEIGHTS), getSetting("tilt_strength", 0.5),
  ]);
  res.json({ views, sources, sourceWeights: weights, tiltStrength: strength });
}));
engine.get("/api/signals/:symbol", h(async (req, res) => {
  res.json({ items: await q(`SELECT source, score, confidence, title, url, model, published FROM signals WHERE symbol = $1 ORDER BY published DESC LIMIT 60`, [req.params.symbol.toUpperCase()]) });
}));
engine.post("/api/signals/collect", h(async (_req, res) => res.json(await collectSignals())));

// ---------- targets ----------
engine.get("/api/target/latest", h(async (_req, res) => res.json((await describeTarget()) ?? { empty: true })));
engine.get("/api/target/active", h(async (_req, res) => res.json((await describeTarget(`WHERE status = 'active' ORDER BY id DESC LIMIT 1`)) ?? { empty: true })));
engine.get("/api/target/history", h(async (_req, res) => {
  res.json({ targets: await q(`SELECT id, status, risk_level, horizon_days, capital_usd, strategy_key, explain->'strategy'->>'name' AS strategy_name, (metrics->'test'->>'cagr')::float AS test_cagr, explain->'committee'->>'consensusScore' AS committee_score, created_at, activated_at FROM portfolio_targets ORDER BY id DESC LIMIT 40`) });
}));
engine.get("/api/target/:id", h(async (req, res) => res.json((await describeTarget(`WHERE id = $1`, [clampInt(req.params.id, 0, 1e9, 0)])) ?? { empty: true })));
/** Approving only records the investor's decision; real orders still go through the manual order desk. */
engine.post("/api/target/:id/approve", h(async (req, res) => {
  const id = clampInt(req.params.id, 0, 1e9, 0);
  if (!(await q1(`SELECT 1 FROM portfolio_targets WHERE id = $1`, [id]))) return res.status(404).json({ error: "Target not found" });
  await q(`UPDATE portfolio_targets SET status = 'superseded' WHERE status = 'active' AND id <> $1`, [id]);
  await q(`UPDATE portfolio_targets SET status = 'active', activated_at = now() WHERE id = $1`, [id]);
  await q(`INSERT INTO learning_log (kind, detail) VALUES ('target_approved', $1)`, [JSON.stringify({ targetId: id })]);
  res.json(await describeTarget(`WHERE id = $1`, [id]));
}));
/** Turn a target into an order plan for review in the order desk. Nothing is sent to a broker here. */
engine.post("/api/target/:id/plan", h(async (req, res) => {
  const t = await describeTarget(`WHERE id = $1`, [clampInt(req.params.id, 0, 1e9, 0)]);
  if (!t) return res.status(404).json({ error: "Target not found" });
  const allocations = t.holdings.filter((x) => x.priceUsd != null && Math.floor(x.shares ?? 0) >= 1).map((x) => ({
    ticker: x.symbol, name: x.name, market: x.market, weight: Math.round(x.weight * 1000) / 10, currentPrice: Math.round(x.priceUsd! * 100) / 100,
    shares: Math.floor(x.shares!), dollarAmount: Math.floor(x.shares!) * x.priceUsd!, holdPeriod: `${t.horizonDays}d`, rationale: `Target ${t.id}: ${t.explain?.strategy?.name ?? t.strategyKey}`,
  }));
  const skipped = t.holdings.filter((x) => !(x.priceUsd != null && Math.floor(x.shares ?? 0) >= 1)).map((x) => x.symbol);
  res.json({ plan: generateExecutionPlan(allocations as any, req.body?.currentPositions ?? {}, t.capitalUsd), skipped, note: "Prices are USD-equivalent latest closes. Review every order before approving; whole shares only." });
}));

/** "Find my optimal portfolio": save the profile, sweep if needed, then build a reviewed proposal. */
engine.post("/api/optimize", h(async (req, res) => {
  const cur = await getProfile(), b = req.body ?? {};
  const profile: Profile = { ...cur, riskLevel: clampInt(b.riskLevel, 1, 10, cur.riskLevel), horizonDays: clampInt(b.horizonDays, 7, 3650, cur.horizonDays),
    capital: { usd: Number(b.capital?.usd ?? cur.capital.usd) || 0, ils: Number(b.capital?.ils ?? cur.capital.ils) || 0 } };
  await setSetting("profile", profile);
  let result = await latestScenarios();
  const stale = !result || result.horizonDays !== profile.horizonDays || Date.now() - Date.parse(result.finishedAt) > 20 * 3600 * 1000 || !!b.fresh;
  if (stale) result = { ...(await runScenarios({ start: addDays(today(), -Math.round(365.25 * profile.backtestYears)), horizonDays: profile.horizonDays, taxRate: profile.taxRate, trigger: "optimize" })), finishedAt: new Date().toISOString() };
  const p = await buildProposal(result!, profile, { committee: b.committee !== false });
  res.json({ target: await describeTarget(`WHERE id = $1`, [p.targetId]), scenariosReused: !stale });
}));

// ---------- paper portfolio and learning ----------
engine.get("/api/paper", h(async (_req, res) => {
  const [state, nav, trades] = await Promise.all([paperState(), q(`SELECT date, nav, cash FROM paper_nav ORDER BY date`), q(`SELECT symbol, side, shares, price, cost, target_id, ts FROM paper_trades ORDER BY id DESC LIMIT 60`)]);
  res.json({ state, nav, trades });
}));
engine.get("/api/learning", h(async (_req, res) => {
  const [log, weights, graded, pending, tilt, bias] = await Promise.all([
    q(`SELECT id, kind, detail, ts FROM learning_log ORDER BY id DESC LIMIT 60`),
    q(`SELECT key, name, origin, status, meta_weight FROM strategies WHERE status <> 'retired' ORDER BY meta_weight DESC, id LIMIT 80`),
    q(`SELECT strategy_key, made_on, due_on, horizon_days, predicted_return, realized_return FROM forecasts WHERE realized_return IS NOT NULL ORDER BY due_on DESC, id DESC LIMIT 80`),
    q1<any>(`SELECT count(*)::int AS n, min(due_on) AS next_due FROM forecasts WHERE evaluated_at IS NULL`),
    getSetting("tilt_strength", 0.5), getSetting("forecast_bias", 0),
  ]);
  res.json({ log, weights, graded, pending, tiltStrength: tilt, forecastBias: bias });
}));

// ---------- reports ----------
engine.get("/api/reports", h(async (_req, res) => res.json({ reports: await q(`SELECT id, kind, title, body, created_at FROM reports ORDER BY id DESC LIMIT 30`) })));
engine.post("/api/reports/generate", h(async (_req, res) => res.json(await generateReport("manual"))));

// ---------- machine-learned model ----------
/** What the ridge model currently believes: coefficients per feature and the predicted ranking, fitted on stored history only. */
engine.get("/api/ml/explain", h(async (req, res) => {
  const pool = await loadPool();
  const spec = pool.find((s) => s.key === req.query.key) ?? pool.find((s) => s.family === "ml_ridge");
  if (!spec || spec.family !== "ml_ridge") return res.status(404).json({ error: "No machine-learned strategy in the pool." });
  const m = await loadMatrix({ start: addDays(today(), -Math.round(requiredHistory(spec) * 1.6)) });
  const need = requiredHistory(spec), T = m.dates.length - 1;
  if (T < need) return res.status(400).json({ error: "Not enough stored history to fit the model." });
  const symbols = Object.keys(m.prices).filter((s) => m.prices[s][T - need] != null && m.prices[s][T] != null
    && m.assets[s].asset_class !== "bond" && (spec.params.scope === "all" || m.assets[s].kind === "etf"));
  const prices: number[][] = [];
  for (let i = T - need; i <= T; i++) prices.push(symbols.map((s) => m.prices[s][i] as number));
  const model = ridgeModel({ symbols, assets: symbols.map((s) => m.assets[s]), prices }, symbols.map((_, i) => i), spec.params);
  res.json({
    strategy: { key: spec.key, name: spec.name, params: spec.params }, asOf: m.dates[T], samples: model.samples,
    coefficients: ML_FEATURES.map((f, i) => ({ feature: f, beta: model.beta[i] })),
    ranking: symbols.map((s, i) => ({ symbol: s, name: m.assets[s].name, score: model.scores[i] })).sort((a, b) => b.score - a.score),
  });
}));

// ---------- cycle ----------
engine.post("/api/cycle/run", h(async (req, res) => {
  if (cycleRunning()) return res.status(409).json({ error: "A cycle is already running." });
  const p = runCycle({ trigger: "manual", propose: req.body?.propose === true ? true : "auto", refresh: req.body?.refresh !== false, signals: req.body?.signals !== false });
  if (req.body?.wait) return res.json(await p);
  p.catch((e) => console.error("[cycle] failed:", e));
  res.status(202).json({ started: true });
}));
engine.get("/api/cycle/status", h(async (_req, res) => {
  res.json({ running: cycleRunning(), runs: await q(`SELECT id, status, params->>'trigger' AS trigger, started_at, finished_at, summary FROM runs WHERE kind = 'cycle' ORDER BY id DESC LIMIT 10`) });
}));

// ---------- market browse + news ----------
engine.get("/api/market/browse", h(async (req, res) => {
  const page = clampInt(req.query.page, 1, 1000, 1);
  const limit = clampInt(req.query.limit, 1, 100, 50);
  const offset = (page - 1) * limit;
  const qStr = typeof req.query.q === "string" ? req.query.q.trim().toUpperCase() : "";
  const sector = typeof req.query.sector === "string" ? req.query.sector : "";

  const assets = await listAssets(false);
  let filtered = assets;
  if (qStr) filtered = filtered.filter((a) => a.symbol.includes(qStr) || (a.name ?? "").toUpperCase().includes(qStr));
  if (sector) filtered = filtered.filter((a) => (a.sector ?? a.asset_class ?? "").toLowerCase() === sector.toLowerCase());

  const paged = filtered.slice(offset, offset + limit);
  // Try to get latest prices for the page
  const symbols = paged.map((a) => a.symbol);
  const prices = symbols.length ? await q<any>(`SELECT DISTINCT ON (symbol) symbol, close, source, date FROM prices WHERE symbol = ANY($1) ORDER BY symbol, date DESC`, [symbols]) : [];
  const priceMap = Object.fromEntries(prices.map((p) => [p.symbol, p]));

  res.json({
    stocks: paged.map((a) => ({
      symbol: a.symbol, name: a.name, sector: a.sector ?? a.asset_class, market: a.market, kind: a.kind,
      price: priceMap[a.symbol]?.close ?? null, changePct: null, // changePct requires 2 days; skip for speed
    })),
    total: filtered.length, page, hasMore: offset + limit < filtered.length,
  });
}));

engine.get("/api/market/news", h(async (req, res) => {
  const limit = clampInt(req.query.limit, 1, 30, 10);
  // Pull from signals table (news-type signals) or reports
  const articles = await q<any>(
    `SELECT symbol AS ticker, title, url, source, score AS sentiment, published AS "publishedAt"
     FROM signals WHERE title IS NOT NULL AND published > now() - interval '7 days'
     ORDER BY published DESC LIMIT $1`, [limit]
  );
  // Group tickers per article title
  const byTitle = new Map<string, any>();
  for (const a of articles) {
    if (!byTitle.has(a.title)) byTitle.set(a.title, { ...a, tickers: [a.ticker].filter(Boolean) });
    else byTitle.get(a.title)!.tickers.push(a.ticker);
  }
  res.json({ articles: [...byTitle.values()].slice(0, limit) });
}));

// ---------- calibration compare (daily auto-calibration) ----------
engine.get("/api/calibration/compare", h(async (req, res) => {
  // Current active portfolio vs latest optimal proposal
  const [active, latest] = await Promise.all([
    describeTarget(`WHERE status = 'active' ORDER BY id DESC LIMIT 1`),
    describeTarget(`ORDER BY id DESC LIMIT 1`),
  ]);
  if (!active && !latest) return res.json({ empty: true });
  const activeW = active?.weights ?? {};
  const latestW = latest?.weights ?? {};
  const allSymbols = [...new Set([...Object.keys(activeW), ...Object.keys(latestW)])];
  const delta = allSymbols.map((s) => ({
    symbol: s,
    current: activeW[s] ?? 0,
    optimal: latestW[s] ?? 0,
    diff: (latestW[s] ?? 0) - (activeW[s] ?? 0),
  })).filter((d) => Math.abs(d.diff) > 0.005).sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));

  res.json({
    activeId: active?.id, latestId: latest?.id,
    activeStrategy: active?.explain?.strategy?.name ?? active?.strategyKey,
    latestStrategy: latest?.explain?.strategy?.name ?? latest?.strategyKey,
    activeMetrics: active?.metrics ?? {},
    latestMetrics: latest?.metrics ?? {},
    delta, rebalanceNeeded: delta.length > 0,
    lastCalibration: latest?.createdAt ?? null,
  });
}));

// ---------- research console ----------
/** Read-only SQL over the research database: one SELECT/WITH statement, read-only transaction, 8s timeout, 500 rows. */
engine.post("/api/sql", h(async (req, res) => {
  const sql = String(req.body?.query ?? "").trim().replace(/;\s*$/, "");
  if (!/^(select|with)\b/i.test(sql) || sql.includes(";")) return res.status(400).json({ error: "Only a single SELECT (or WITH ... SELECT) statement is allowed." });
  const client = await getPool().connect();
  try {
    await client.query("BEGIN TRANSACTION READ ONLY");
    await client.query("SET LOCAL statement_timeout = 8000");
    const r = await client.query(`SELECT * FROM (${sql}) AS _q LIMIT 500`);
    res.json({ columns: r.fields.map((f) => f.name), rows: r.rows, rowCount: r.rowCount, truncated: r.rowCount === 500 });
  } finally { await client.query("ROLLBACK").catch(() => {}); client.release(); }
}));
engine.get("/api/sql/schema", h(async (_req, res) => {
  const cols = await q<any>(`SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`);
  const tables: Record<string, { column: string; type: string }[]> = {};
  for (const c of cols) (tables[c.table_name] ??= []).push({ column: c.column_name, type: c.data_type });
  res.json({ tables, examples: [
    { title: "Best strategies on the held-out test window (latest sweep)", query: "SELECT strategy_key, risk_level, round((metrics->>'cagr')::numeric*100,1) AS cagr_pct, round((metrics->>'maxDrawdown')::numeric*100,1) AS max_dd_pct, round((metrics->>'sharpe')::numeric,2) AS sharpe FROM backtests WHERE run_id = (SELECT max(id) FROM runs WHERE kind='scenarios' AND status='done') AND segment='test' ORDER BY (metrics->>'sharpe')::numeric DESC LIMIT 25" },
    { title: "Most-discussed assets and their sentiment (7 days)", query: "SELECT symbol, source, count(*) AS items, round(avg(score),2) AS avg_score FROM signals WHERE published > now() - interval '7 days' GROUP BY 1,2 ORDER BY items DESC LIMIT 40" },
    { title: "Forecast accuracy: predicted vs realised", query: "SELECT strategy_key, made_on, due_on, round(predicted_return*100,2) AS predicted_pct, round(realized_return*100,2) AS realized_pct FROM forecasts WHERE realized_return IS NOT NULL ORDER BY due_on DESC LIMIT 50" },
    { title: "Strategy trust weights learned so far", query: "SELECT name, origin, status, round(meta_weight,3) AS trust FROM strategies ORDER BY meta_weight DESC LIMIT 40" },
    { title: "Price coverage per asset", query: "SELECT symbol, count(*) AS days, min(date) AS first, max(date) AS last, min(source) AS source FROM prices GROUP BY 1 ORDER BY 1" },
  ] });
}));
