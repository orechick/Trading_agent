import express, { Router, type Request, type Response } from "express";
import { dbConfigured, dbError, dbReady, getPool, q, q1, getSetting, setSetting } from "../db.js";
import { dataHealth, fillGaps, ingestBars, liveQuote, loadMatrix, refreshPrices, refreshSymbol, addDays, today } from "../data/prices.js";
import { generateReport } from "../engine/report.js";
import { FAMILY_LABELS, ML_FEATURES, requiredHistory, ridgeModel, type Family } from "../engine/strategies.js";
import { allProviders } from "../data/providers.js";
import { Pace, type Timeline } from "../engine/pace.js";
import { answer, apply, getControls, pending, preview, saveControls, undo, undoable } from "../engine/autopilot.js";
import { checkMix } from "../engine/check.js";
import { hideNeed, history, inbox } from "../engine/inbox.js";
import { activeRules, applyOwner, extendRule, owner, ruleText } from "../engine/rules.js";
import { closesOf, marketTable, refreshQuotes } from "../data/quotes.js";
import { memberStatus } from "../data/members.js";
import { updateMembers } from "../engine/upkeep.js";
import { search } from "../data/search.js";
import { deactivateAsset, listAssets, normalizeSymbol, sectorOf, upsertAsset } from "../data/universe.js";
import { currentWeights, latestScenarios, loadPool, runScenarios, runSingleBacktest, sameScenarios, SCORE } from "../engine/scenarios.js";
import { collectSignals, currentViews, DEFAULT_SOURCE_WEIGHTS } from "../engine/signals.js";
import { llmStatus } from "../engine/llmRouter.js";
import { DEFAULT_PROFILE, evalDays, getProfile, paperState, proposeStrategies, sweepOptions, type Profile } from "../engine/learning.js";
import { downloadToken, LARGE, own, readTables, seal, type Table } from "../backup.js";
import { inBackground } from "../engine/courtesy.js";
import { buildProposal, cycleRunning, describeTarget, runCycle } from "../engine/cycle.js";
import { BridgeError, deliverReview, reviewPacket, reviewPortfolio, reviewSource } from "../engine/reviews.js";
import { requireBridgeToken, same } from "../auth.js";
import { jsonSchema } from "../wealth/format.js";
import { deliveryStatus, eraseWealth, receive } from "../wealth/store.js";
import { followSecurities } from "../wealth/account.js";
import { accountView, saveWealthSettings, wealthRule, wealthView } from "../wealth/view.js";
import { paperMoney, pricesUpdatedAt, trackedSymbols, race } from "../engine/valuation.js";
import { cleanNews, relevant } from "../data/newsFilter.js";
import { cleanMaxStock, cleanMix } from "../engine/regions.js";
import { comparePortfolios, createPortfolio, deletePortfolio, getBook, hideDraft, listBook, PERIODS, portfolioPerformance, portfolioRow, saveBook, setArchived, trackDraft, undoDelete } from "../engine/portfolios.js";
import { addMix, addPick, adoptMix, listBoard, listPicks, removeMix, removePick } from "../engine/ideas.js";
import { analyzePortfolio, writeOverview } from "../engine/analysis.js";
import { companyDirectory, getFundamentals } from "../services/fundamentals.js";
import { generateExecutionPlan } from "../services/execution.js";

import { buyList } from "../engine/buylist.js";
import { followed } from "../engine/switching.js";
import { getDraft, listBuilds, openBuild, saveBuild, saveDraft, settingsOf, trackBuild, type BuildOption } from "../engine/builds.js";
import { feedStatus, refreshRatings } from "../engine/ratings.js";
import { DEFAULT_FITNESS } from "../engine/metrics.js";
import { addDevice, listAlerts, markSeen, notify, pushKey, removeDevice } from "../engine/watch.js";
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
  const base = { db: { configured: dbConfigured(), ready: dbReady(), error: dbError() }, llm: llmStatus(), providers: allProviders().map((p) => ({ name: p.name, configured: p.configured() })), cycleRunning: dbReady() && (await cycleRunning()) };
  if (!dbReady()) return res.json(base);
  try {
    const [counts, lastCycle, sources] = await Promise.all([
      q1<any>(`SELECT (SELECT count(*) FROM assets WHERE active)::int AS assets, (SELECT count(*) FROM prices)::int AS price_rows, (SELECT max(date) FROM prices) AS last_price_date,
               (SELECT count(*) FROM strategies WHERE status <> 'retired')::int AS strategies, (SELECT count(*) FROM signals WHERE published > now() - interval '14 days')::int AS signals_14d,
               (SELECT count(*) FROM portfolio_targets)::int AS targets, (SELECT count(*) FROM forecasts WHERE evaluated_at IS NOT NULL AND realized_return IS NOT NULL)::int AS forecasts_graded`),
      q1<any>(`SELECT id, status, started_at, finished_at, summary FROM runs WHERE kind = 'cycle' ORDER BY id DESC LIMIT 1`),
      q<any>(`SELECT source, ok, items, error, ts FROM source_health ORDER BY source`),
    ]);
    res.json({ ...base, counts, lastCycle, sources, reviewer: await reviewSource() });
  } catch (e) { res.json({ ...base, error: String(e) }); }
});

// ---------- market data ----------
engine.get("/api/data/health", h(async (_req, res) => res.json(await dataHealth())));
engine.post("/api/data/refresh", h(async (req, res) => {
  const symbols = Array.isArray(req.body?.symbols) ? req.body.symbols.map(String) : undefined;
  const r = await refreshPrices(symbols, { force: !!req.body?.force });
  res.json({ updated: r.filter((x) => x.ok && !x.skipped).length, upToDate: r.filter((x) => x.skipped).length, failed: r.filter((x) => !x.ok), results: r });
}));
/** Fill missing closes of followed symbols now. Takes minutes on a free price plan, so it answers at once. */
engine.post("/api/data/gaps", h(async (_req, res) => {
  const symbols = ["SPY", "BND", ...(await trackedSymbols())];
  fillGaps(symbols).then((r) => console.log("[prices] gaps", JSON.stringify(r)), (e) => console.error("[prices] gaps failed:", e));
  res.status(202).json({ symbols: symbols.length });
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

// ---------- bridge: the daily review written by a Claude session ----------
const bridged = (fn: (req: Request) => Promise<unknown>) => h(async (req, res) => {
  try { res.json(await fn(req)); } catch (e) { if (e instanceof BridgeError) res.status(e.status).json({ error: e.message }); else throw e; }
});
engine.get("/api/bridge/review", requireBridgeToken, bridged(() => reviewPacket()));
engine.post("/api/bridge/review", requireBridgeToken, bridged((req) => deliverReview(req.body)));

// ---------- bridge: the owner's own money, delivered by Muse ----------
const wealthBody = express.json({ limit: "2mb" });
/** Like h, but an error is logged by its kind only: database errors can quote the figures they failed on. */
const priv = (fn: Handler) => async (req: Request, res: Response) => {
  if (!dbReady()) return res.status(503).json({ status: "refused", error: "The database is not reachable. Try again later." });
  try { await fn(req, res); }
  catch (e: any) { console.error(`[wealth] ${req.method} ${req.path} failed: ${e?.code ?? e?.name ?? "error"}`); if (!res.headersSent) res.status(500).json({ status: "failed", error: "Something went wrong on the server. Nothing was changed." }); }
};
engine.get("/api/bridge/wealth", requireBridgeToken, priv(async (_req, res) => { res.json(await deliveryStatus()); }));
engine.get("/api/bridge/wealth/schema", requireBridgeToken, (_req, res) => { res.json(jsonSchema()); });
engine.post("/api/bridge/wealth", requireBridgeToken, (req, res, next) => wealthBody(req, res, (e?: any) => {
  // the parser quotes the text it stumbled over, so its own message is not passed on
  if (e) return void res.status(e.type === "entity.too.large" ? 413 : 400).json({ status: "refused", error: e.type === "entity.too.large" ? "The delivery is larger than 2 MB." : "The body is not valid JSON." });
  next();
}), priv(async (req, res) => { const r = await receive(req.body, ["1", "true"].includes(String(req.query.dryRun))); res.status(r.http).json(r.body);
  // a security the app has never seen gets its prices right away, not with the next refresh
  if (req.body?.dataset === "ibi" && ["saved", "replaced"].includes((r.body as any).status)) for (const s of await followSecurities(req.body.data)) await refreshSymbol(s, 12, true).catch(() => console.warn("[wealth] no prices yet for a new holding"));
}));

// ---------- total wealth ----------
engine.get("/api/wealth", priv(async (_req, res) => { res.set("Cache-Control", "no-store").json(await wealthView(await getProfile())); }));
engine.get("/api/wealth/account", priv(async (_req, res) => { res.set("Cache-Control", "no-store").json({ account: await accountView() }); }));
engine.put("/api/wealth/settings", priv(async (req, res) => { res.json({ settings: await saveWealthSettings(req.body) }); }));
engine.delete("/api/wealth", priv(async (_req, res) => { res.json(await eraseWealth()); }));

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
/** Settings shared by the profile, the search and the backtest. A field that is not sent keeps its value; null means automatic. */
function searchSettings(b: any, cur: Profile): Pick<Profile, "learnUntilYear" | "mix" | "maxStock"> {
  return {
    learnUntilYear: b.learnUntilYear === null ? null : clampInt(b.learnUntilYear, 2010, new Date().getUTCFullYear() - 1, cur.learnUntilYear ?? 0) || null,
    mix: b.mix === undefined ? cur.mix : cleanMix(b.mix), maxStock: b.maxStock === undefined ? cur.maxStock : cleanMaxStock(b.maxStock),
  };
}
/** Years the cut-off can take: enough history before it to learn from, and some time after it to check. */
async function learnYears() {
  const r = await q1<{ d: string }>(`SELECT min(date)::text AS d FROM prices WHERE symbol = 'SPY'`), first = Number(r?.d?.slice(0, 4)) || 2014;
  return { min: Math.max(first + 4, 2018), max: new Date().getUTCFullYear() - 1 };
}
engine.get("/api/profile", h(async (_req, res) => { const p = await getProfile(); res.json({ profile: p, evalDays: evalDays(p.horizonDays), learnYears: await learnYears() }); }));
const profileFrom = (b: any, cur: Profile): Profile => ({
  riskLevel: clampInt(b.riskLevel, 1, 10, cur.riskLevel),
  horizonDays: clampInt(b.horizonDays, 7, 3650, cur.horizonDays),
  backtestYears: clampInt(b.backtestYears, 3, 15, cur.backtestYears),
  capital: { usd: Math.max(0, Number(b.capital?.usd ?? cur.capital.usd)) || 0, ils: Math.max(0, Number(b.capital?.ils ?? cur.capital.ils)) || 0 },
  taxRate: Number.isFinite(Number(b.taxRate)) ? Math.max(0, Math.min(0.6, Number(b.taxRate))) : cur.taxRate,
  ...searchSettings(b, cur),
});
/** The settings of the nightly run. Nothing else changes them. */
engine.put("/api/profile", h(async (req, res) => {
  const profile = profileFrom(req.body ?? {}, await getProfile());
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
  const result = await runScenarios({ ...sweepOptions(p),
    ...(isDate(b.start) ? { start: b.start } : {}),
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
  if (!(await q1(`SELECT 1 FROM portfolio_targets WHERE id = $1 AND deleted_at IS NULL`, [id]))) return res.status(404).json({ error: "Target not found" });
  await q(`UPDATE portfolio_targets SET status = 'superseded' WHERE status = 'active' AND id <> $1`, [id]);
  await q(`UPDATE portfolio_targets SET status = 'active', activated_at = now(), archived_at = NULL, archive_reason = NULL WHERE id = $1`, [id]);
  await q(`INSERT INTO learning_log (kind, detail) VALUES ('target_approved', $1)`, [JSON.stringify({ targetId: id })]);
  res.json(await describeTarget(`WHERE id = $1`, [id]));
}));
/** Turn a target into an order plan for review in the order desk. Nothing is sent to a broker here. */
engine.post("/api/target/:id/plan", h(async (req, res) => {
  const t = await describeTarget(`WHERE id = $1`, [clampInt(req.params.id, 0, 1e9, 0)]);
  if (!t) return res.status(404).json({ error: "Target not found" });
  const plan = t.holdings.map((x) => ({ ...x, shares: x.priceUsd ? (x.weight * t.capitalUsd) / x.priceUsd : null }));   // orders buy the target, not the drifted holding
  const allocations = plan.filter((x) => x.priceUsd != null && Math.floor(x.shares ?? 0) >= 1).map((x) => ({
    ticker: x.symbol, name: x.name, market: x.market, weight: Math.round(x.weight * 1000) / 10, currentPrice: Math.round(x.priceUsd! * 100) / 100,
    shares: Math.floor(x.shares!), dollarAmount: Math.floor(x.shares!) * x.priceUsd!, holdPeriod: `${t.horizonDays}d`, rationale: `Target ${t.id}: ${t.explain?.strategy?.name ?? t.strategyKey}`,
  }));
  const skipped = plan.filter((x) => !(x.priceUsd != null && Math.floor(x.shares ?? 0) >= 1)).map((x) => x.symbol);
  res.json({ plan: generateExecutionPlan(allocations as any, req.body?.currentPositions ?? {}, t.capitalUsd), skipped, note: "Prices are USD-equivalent latest closes. Review every order before approving; whole shares only." });
}));

/** Building a portfolio can take minutes, so it runs as one background job that the page polls. */
interface OptimizeJob { id: number; kind: "optimize" | "forward" | "review"; state: "running" | "done" | "failed"; stage: string; progress: number; startedAt: string; etaSec?: number | null; result?: any; error?: string }
const jobs: Partial<Record<OptimizeJob["kind"], OptimizeJob>> = {};
let jobSeq = 0;
let pace: Pace | null = null;
/** The build job as the page sees it, with the share done and the time left worked out at this moment. */
const buildJob = () => { const j = jobs.optimize; if (!j || j.state !== "running" || !pace) return j ?? null; const v = pace.view(); return { ...j, progress: v.progress || j.progress, etaSec: v.etaSec }; };
/** One heavy job at a time: the server has little memory. */
async function startJob(kind: OptimizeJob["kind"], wait: boolean, res: Response, fn: (j: OptimizeJob) => Promise<any>) {
  const busy = Object.values(jobs).find((x) => x?.state === "running");
  if (busy) return res.status(409).json({ error: "Another calculation is still running. Try again when it finishes.", job: busy.kind === kind ? busy : undefined });
  if (kind !== "review" && (await cycleRunning())) return res.status(409).json({ error: "The daily run is working now. Try again in a few minutes." });
  const j: OptimizeJob = (jobs[kind] = { id: ++jobSeq, kind, state: "running", stage: "Loading prices", progress: 0, startedAt: new Date().toISOString() });
  const run = inBackground(() => fn(j)).then((r) => { j.result = r; j.state = "done"; j.progress = 1; }, (e) => { console.error(`[${kind}] failed:`, e); j.error = e instanceof Error ? e.message : String(e); j.state = "failed"; });
  if (wait) await run;
  res.status(j.state === "running" ? 202 : 200).json({ job: j });
}

async function optimize(b: any, j: OptimizeJob) {
  const cur = await getProfile();
  const profile: Profile = { ...cur, riskLevel: clampInt(b.riskLevel, 1, 10, cur.riskLevel), horizonDays: clampInt(b.horizonDays, 7, 3650, cur.horizonDays),
    capital: { usd: Math.max(0, Number(b.capital?.usd ?? cur.capital.usd)) || 0, ils: Math.max(0, Number(b.capital?.ils ?? cur.capital.ils)) || 0 }, ...searchSettings(b, cur) };
  if (profile.capital.usd + profile.capital.ils <= 0) throw new Error("Enter an amount to invest, in dollars or shekels.");
  // a backtest is an experiment: the nightly settings change only when the investor says so (PUT /api/profile)
  const family = typeof b.family === "string" && b.family in FAMILY_LABELS ? (b.family as Family) : null, key = typeof b.strategyKey === "string" && b.strategyKey ? b.strategyKey : null;
  const sweep = { ...sweepOptions(profile),
    onProgress: (d: number, n: number, name: string) => { j.progress = (d / n) * 0.9; j.stage = `Testing ${name}`; step(name); } };
  const whole = !family && !key, clock = (pace = new Pace(whole ? await getSetting<Timeline | null>("build_pace", null) : null)), step = (s: string) => clock.mark(s);
  let result = null, reused = false;
  if (family || key) result = await runScenarios({ ...sweep, only: key ? (s) => s.key === key : (s) => s.family === family, riskLevels: [profile.riskLevel], persist: false });
  else {
    const last = b.fresh ? null : await sameScenarios({ ...profile, learnUntil: sweep.learnUntil });
    reused = !!last; result = last ?? await runScenarios({ ...sweep, trigger: "optimize" });
  }
  j.stage = "Models are reviewing the portfolio"; j.progress = 0.95; step("review");
  const p = await buildProposal(result, profile, { committee: b.committee !== false, origin: "optimizer", name: family ? `${FAMILY_LABELS[family]} ${today()}` : undefined });
  j.stage = "Preparing the choices"; step("choices");
  // two more to choose from, the best of other methods so the choice is a real one; each keeps its true place in the ranking
  const pool = await loadPool(), full = await loadMatrix(), rule = await wealthRule().catch(() => null), mine = await owner(), seen = new Set([p.level.best.family]), ranking = p.level.ranking ?? [];
  const placeOf = (k: string) => ranking.find((x) => x.key === k)?.place;
  const target = (await describeTarget(`WHERE id = $1`, [p.targetId]))!;
  const options: BuildOption[] = [{ place: p.level.core ? 0 : placeOf(p.level.best.key) ?? 1, key: p.level.best.key, name: p.level.best.name, riskLevel: p.level.riskLevel, score: p.level.best.score, metrics: p.level.best.metrics.test, weights: target.weights, models: target.explain?.committee?.consensusScore ?? null }];
  for (const r of p.level.runnersUp) {
    if (options.length === 3) break;
    if (r.family === "core") continue;
    if (seen.has(r.family) && !(family || key)) continue;
    const spec = pool.find((s) => s.key === r.key), place = placeOf(r.key); if (!spec || !place) continue;
    seen.add(r.family);
    options.push({ place, key: r.key, name: r.name, riskLevel: p.level.riskLevel, score: r.score, metrics: r.metrics.test, weights: applyOwner(currentWeights(full, spec, pool, p.level.riskLevel, profile.mix, profile.maxStock), full, rule, mine).weights });
  }
  const id = await saveBuild(settingsOf(profile, key ? `s:${key}` : family ? `f:${family}` : ""), { options, ranking, tested: result.strategiesTested, learnUntil: result.learnUntil ?? null, segments: result.segments, rank: p.level.unseenRank ?? null, spy: result.benchmark?.unseen ?? null,
    unseen: p.level.unseen ?? null, matched: p.level.matched ?? null, core: p.level.core ?? null, fair: p.level.fair ?? [], forward: p.level.forward ?? [], robustness: p.level.robustness }, p.targetId);
  if (whole && !reused && result.strategiesTested > 20 && clock.done().total > 60_000) await setSetting("build_pace", clock.done());
  await hideDraft(p.targetId);   // out of the portfolio lists until the investor tracks it; the run itself is kept
  return { id, targetId: p.targetId, scenariosReused: reused };
}

engine.post("/api/optimize", h(async (req, res) => startJob("optimize", !!req.body?.wait, res, (j) => optimize(req.body ?? {}, j))));
engine.get("/api/optimize/status", h(async (_req, res) => res.json({ job: buildJob() })));
engine.get("/api/build", h(async (_req, res) => { const p = await getProfile(); res.json({ draft: await getDraft(), nightly: settingsOf(p), learnYears: await learnYears(), runs: await listBuilds(), score: { ...SCORE, marks: DEFAULT_FITNESS } }); }));
engine.put("/api/build/draft", h(async (req, res) => { if (!req.body || typeof req.body !== "object" || JSON.stringify(req.body).length > 4000) return res.status(400).json({ error: "That draft cannot be saved." }); await saveDraft(req.body); res.json({ ok: true }); }));
engine.get("/api/build/:id", h(async (req, res) => { const b = await openBuild(clampInt(req.params.id, 0, 1e9, 0)); return b ? res.json(b) : res.status(404).json({ error: "Backtest not found" }); }));
engine.post("/api/build/:id/track", h(async (req, res) => { const id = await trackBuild(clampInt(req.params.id, 0, 1e9, 0), clampInt(req.body?.place, 0, 1000, 1)); return id ? res.status(201).json({ id }) : res.status(404).json({ error: "Backtest not found" }); }));

/** Choose a strategy on prices up to a year, or take the one given, and report how it did afterwards. Nothing is saved. */
async function forwardTest(b: any, j: OptimizeJob) {
  const cur = await getProfile(), risk = clampInt(b.riskLevel, 1, 10, cur.riskLevel), p: Profile = { ...cur, riskLevel: risk, ...searchSettings(b, cur) };
  if (!p.learnUntilYear) throw new Error("Choose the year to learn until.");
  const o = sweepOptions(p), auto = typeof b.strategyKey !== "string" || !b.strategyKey;
  if (!auto) {
    j.stage = "Trading by the rules, month by month";
    const r = await runSingleBacktest({ strategyKey: b.strategyKey, riskLevel: risk, horizonDays: p.horizonDays, taxRate: p.taxRate, learnUntil: o.learnUntil, mix: p.mix, maxStock: p.maxStock });
    return { auto, strategy: r.strategy, learnUntil: o.learnUntil, riskLevel: risk, forward: r.forward, unseen: r.unseen, matched: r.matched, rank: null, tested: 1 };
  }
  const r = await runScenarios({ ...o, riskLevels: [risk], persist: false, onProgress: (d, n, name) => { j.progress = d / n; j.stage = `Testing ${name}`; } }), l = r.levels[0];
  return { auto, strategy: { key: l.best.key, name: l.best.name, family: l.best.family, origin: l.best.origin }, learnUntil: o.learnUntil, riskLevel: risk, forward: l.forward, unseen: { ...l.unseen, metrics: l.best.metrics.test }, matched: l.matched, rank: l.unseenRank, tested: r.strategiesTested };
}
engine.post("/api/backtest/forward", h(async (req, res) => startJob("forward", !!req.body?.wait, res, (j) => forwardTest(req.body ?? {}, j))));
engine.get("/api/backtest/forward/status", h(async (_req, res) => res.json({ job: jobs.forward ?? null })));

engine.get("/api/methods", h(async (_req, res) => {
  const pool = await loadPool(), n: Record<string, number> = {}; for (const s of pool) if (s.origin !== "ensemble") n[s.family] = (n[s.family] ?? 0) + 1;
  res.json({ methods: Object.entries(n).map(([family, count]) => ({ family, label: FAMILY_LABELS[family as Family] ?? family, count, isNew: ["jump_regime", "rank_boost", "sharpe_net", "ml_adaptive"].includes(family) })) });
}));

// ---------- portfolio book ----------
/** Read today's news and filings for one saved portfolio and keep the changed version beside it. */
engine.post("/api/portfolios/:id/review", h(async (req, res) => startJob("review", !!req.body?.wait, res, async (j) => {
  j.stage = "Reading news and reports";
  const r = await reviewPortfolio(clampInt(req.params.id, 0, 1e9, 0));
  if (!r) throw new Error("Portfolio not found");
  return { ...r, sourceId: Number(req.params.id) };
})));
engine.get("/api/reviews/status", h(async (_req, res) => res.json({ job: jobs.review ?? null })));
const idOf = (req: Request) => clampInt(req.params.id, 0, 1e9, 0);
const yearsOf = (v: unknown, d: number) => (PERIODS.includes(Number(v)) ? Number(v) : d);
engine.get("/api/portfolios", h(async (req, res) => res.json(await listBook(req.query.view === "archive" ? "archive" : "active", req.query.years ? yearsOf(req.query.years, 3) : 0))));   // how the weights did in the past is only worked out when asked for
engine.put("/api/portfolios/settings", h(async (req, res) => res.json({ settings: await saveBook(req.body) })));
engine.get("/api/portfolios/compare", h(async (req, res) => {
  const ids = String(req.query.ids ?? "").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 4);
  res.json(await comparePortfolios(ids, yearsOf(req.query.years, (await getBook()).periodYears)));
}));
engine.get("/api/portfolios/feed", h(async (_req, res) => res.json({ items: await q(`SELECT id, detail, ts FROM learning_log WHERE kind = 'daily_portfolio' ORDER BY id DESC LIMIT 14`),
  lastRun: await q1(`SELECT status, started_at, finished_at, summary->>'error' AS error FROM runs WHERE kind = 'cycle' ORDER BY id DESC LIMIT 1`), running: await cycleRunning() })));
engine.post("/api/portfolios", h(async (req, res) => { const id = await createPortfolio(req.body ?? {}); res.status(201).json(await describeTarget(`WHERE id = $1`, [id])); }));
engine.get("/api/race", h(async (_req, res) => res.json(await race())));
const busyNow = async () => (await cycleRunning()) || Object.values(jobs).some((j) => j?.state === "running");
const free = (fn: (req: Request, res: Response) => Promise<unknown>) => h(async (req, res) => ((await busyNow()) ? res.status(409).json({ error: "A calculation is still running. Try again when it finishes." }) : res.json(await fn(req, res))));
engine.get("/api/autopilot", h(async (_req, res) => {
  const [f, controls, wait, back, rules, plan, log] = await Promise.all([followed(), getControls(), pending(), undoable(), activeRules(), getProfile(), history()]);
  res.json({ following: f && !f.dropped ? { id: f.id, name: f.name, strategy: f.strategyName, since: f.since, own: f.own } : null, ...controls, pending: wait, undo: back, rules: rules.map((r) => ({ ...r, text: ruleText(r) })), plan, planSet: !!(await getSetting("profile", null)), learnYears: await learnYears(), history: log, sectors: [...new Set((await listAssets()).filter((a) => a.kind === "stock").map(sectorOf))].sort() });
}));
engine.put("/api/autopilot", h(async (req, res) => res.json(await saveControls(req.body))));
engine.post("/api/autopilot/preview", free((req) => preview(req.body ?? {}, profileFrom)));
engine.post("/api/autopilot/apply", free((req) => apply(req.body ?? {}, profileFrom)));
engine.post("/api/autopilot/undo", free(async () => (await undo()) ?? { id: null }));
engine.post("/api/autopilot/answer", free(async (req) => (await answer(req.body?.accept === true)) ?? { id: null }));
engine.put("/api/autopilot/rules/:id", h(async (req, res) => ((await extendRule(idOf(req), req.body?.until ? String(req.body.until).slice(0, 10) : null)) ? res.json({ ok: true }) : res.status(404).json({ error: "That rule has already ended." }))));
engine.get("/api/inbox", h(async (_req, res) => res.json({ needs: await inbox() })));
engine.post("/api/inbox/hide", h(async (req, res) => { await hideNeed(String(req.body?.id ?? "")); res.json({ needs: await inbox() }); }));
engine.post("/api/check", h(async (req, res) => res.json(await checkMix(req.body?.weights ?? {}))));
engine.get("/api/following", h(async (_req, res) => { const f = await followed(); res.json({ following: f && !f.dropped ? { id: f.id, name: f.name, strategy: f.strategyName, since: f.since } : null }); }));
const amount = (v: unknown) => (v !== undefined && Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.min(Number(v), 1e9) : undefined);
engine.get("/api/portfolios/:id/buylist", h(async (req, res) => { const r = await portfolioRow(clampInt(req.params.id, 0, 1e9, 0)); return r ? res.json(await buyList(r.weights, { usd: amount(req.query.usd), ils: amount(req.query.ils) })) : gone(res); }));

// ---------- alerts and notifications ----------
engine.get("/api/holdings/alerts", h(async (_req, res) => res.json(await listAlerts())));
engine.post("/api/holdings/alerts/seen", h(async (_req, res) => { await markSeen(); res.json({ ok: true }); }));
engine.get("/api/push/key", h(async (_req, res) => res.json({ key: await pushKey() })));
engine.post("/api/push/devices", h(async (req, res) => { await addDevice(req.body); const sent = await notify("Notifications are on", "You will hear about drops, reports and changes of your portfolio.", "home"); res.status(201).json({ ok: true, sent }); }));
engine.post("/api/push/devices/remove", h(async (req, res) => { await removeDevice(String(req.body?.endpoint ?? "")); res.json({ ok: true }); }));
const gone = (res: Response) => res.status(404).json({ error: "Portfolio not found" });
engine.get("/api/portfolios/:id", h(async (req, res) => { const t = await describeTarget(`WHERE id = $1`, [idOf(req)]); return t ? res.json(t) : gone(res); }));
engine.patch("/api/portfolios/:id", h(async (req, res) => {
  const b = req.body ?? {}, r = await q(`UPDATE portfolio_targets SET name = CASE WHEN $2::text IS NULL THEN name ELSE nullif(left(trim($2), 60), '') END, note = CASE WHEN $3::text IS NULL THEN note ELSE nullif(left($3, 1000), '') END, pinned = coalesce($4, pinned) WHERE id = $1 AND deleted_at IS NULL RETURNING id`,
    [idOf(req), typeof b.name === "string" ? b.name : null, typeof b.note === "string" ? b.note : null, typeof b.pinned === "boolean" ? b.pinned : null]);
  return r.length ? res.json(await describeTarget(`WHERE id = $1`, [idOf(req)])) : gone(res);
}));
engine.post("/api/portfolios/:id/archive", h(async (req, res) => ((await setArchived(idOf(req), true)) ? res.json({ ok: true }) : gone(res))));
engine.post("/api/portfolios/:id/restore", h(async (req, res) => ((await setArchived(idOf(req), false)) ? res.json({ ok: true }) : gone(res))));
engine.post("/api/portfolios/:id/track", h(async (req, res) => {
  const id = idOf(req); if (!(await trackDraft(id))) return gone(res);
  res.json({ id });
}));
engine.delete("/api/portfolios/:id", h(async (req, res) => { const r = await deletePortfolio(idOf(req)); return r ? res.json({ ok: true, ...r }) : gone(res); }));
engine.post("/api/portfolios/:id/undelete", h(async (req, res) => ((await undoDelete(idOf(req), !!req.body?.wasActive)) ? res.json({ ok: true }) : gone(res))));
engine.get("/api/portfolios/:id/performance", h(async (req, res) => { const r = await portfolioRow(idOf(req)); return r ? res.json(await portfolioPerformance(r, yearsOf(req.query.years, (await getBook()).periodYears))) : gone(res); }));
engine.get("/api/portfolios/:id/analysis", h(async (req, res) => { const a = await analyzePortfolio(idOf(req)); return a ? res.json(a) : gone(res); }));
engine.post("/api/portfolios/:id/overview", h(async (req, res) => { const o = await writeOverview(idOf(req), !!req.body?.force); return o ? res.json(o) : gone(res); }));

// ---------- ideas: candidate mixes and analyst picks ----------
engine.get("/api/board", h(async (_req, res) => res.json(await listBoard())));
engine.post("/api/board", h(async (req, res) => res.status(201).json({ id: await addMix(req.body ?? {}) })));
engine.post("/api/board/:id/adopt", h(async (req, res) => { const id = await adoptMix(idOf(req)); return id ? res.json({ portfolioId: id }) : res.status(404).json({ error: "Mix not found" }); }));
engine.delete("/api/board/:id", h(async (req, res) => ((await removeMix(idOf(req))) ? res.json({ ok: true }) : res.status(404).json({ error: "Mix not found" }))));
engine.get("/api/picks", h(async (_req, res) => res.json({ ...(await listPicks()), feed: await feedStatus() })));
engine.post("/api/picks/refresh", h(async (_req, res) => res.json(await refreshRatings())));
engine.post("/api/picks", h(async (req, res) => res.status(201).json({ id: await addPick(req.body ?? {}) })));
engine.delete("/api/picks/:id", h(async (req, res) => ((await removePick(idOf(req))) ? res.json({ ok: true }) : res.status(404).json({ error: "Recommendation not found" }))));

/** Where a security is listed, so links open the right page. */
engine.get("/api/symbol/:symbol", h(async (req, res) => {
  const symbol = normalizeSymbol(req.params.symbol); if (!symbol) return res.status(400).json({ error: "Invalid symbol" });
  const a = (await listAssets(false)).find((x) => x.symbol === symbol);
  const px = await q<any>(`SELECT close, date FROM prices WHERE symbol = $1 ORDER BY date DESC LIMIT 260`, [symbol]);
  let exchange: string | null = symbol.endsWith(".TA") ? "TLV" : null;
  if (!exchange) { try { exchange = (await companyDirectory()).get(symbol)?.exchange || null; } catch { /* the page falls back to search links */ } }
  const chg = (n: number) => (px[n] ? px[0].close / px[n].close - 1 : null);
  res.json({ symbol, name: a?.name ?? symbol, kind: a?.kind ?? null, sector: a ? sectorOf(a) : null, currency: a?.currency ?? null, exchange, price: px[0]?.close ?? null, priceDate: px[0]?.date ?? null, history: symbol.endsWith(".TA") ? px.map((x) => ({ date: x.date, value: x.close })).reverse() : [], change: { day: chg(1), month: chg(21), year: chg(252) },
    news: cleanNews(relevant(await q<any>(`SELECT symbol, title, url, source, score, published FROM signals WHERE symbol = $1 AND title IS NOT NULL ORDER BY (source IN ('stocktwits', 'reddit')), published DESC LIMIT 40`, [symbol]), new Map(a ? [[symbol, a]] : []))).slice(0, 5), fundamentals: a ? await getFundamentals(symbol, a.kind) : null });
}));

// ---------- paper portfolio and learning ----------
engine.get("/api/paper", h(async (_req, res) => {
  const [state, nav, trades] = await Promise.all([paperState(), q(`SELECT date, nav, cash FROM paper_nav ORDER BY date`), q(`SELECT symbol, side, shares, price, cost, target_id, ts FROM paper_trades ORDER BY id DESC LIMIT 60`)]);
  res.json({ state, nav, trades, money: await paperMoney(), updatedAt: await pricesUpdatedAt() });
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
  if (await cycleRunning()) return res.status(409).json({ error: "A cycle is already running." });
  const p = runCycle({ trigger: "manual", propose: req.body?.propose === true ? true : "auto", refresh: req.body?.refresh !== false, signals: req.body?.signals !== false });
  if (req.body?.wait) return res.json(await p);
  p.catch((e) => console.error("[cycle] failed:", e));
  res.status(202).json({ started: true });
}));
engine.get("/api/cycle/status", h(async (_req, res) => {
  res.json({ running: await cycleRunning(), runs: await q(`SELECT id, status, params->>'trigger' AS trigger, started_at, finished_at, summary FROM runs WHERE kind = 'cycle' ORDER BY id DESC LIMIT 10`) });
}));

// ---------- market browse + news ----------
engine.get("/api/market/table", h(async (_req, res) => res.json({ ...(await marketTable()), held: await trackedSymbols(), members: await memberStatus() })));
engine.get("/api/market/history/:symbol", h(async (req, res) => {
  const symbol = req.params.symbol.toUpperCase(); if (!/^[\^A-Z0-9.=-]{1,14}$/.test(symbol)) return res.status(400).json({ error: "Invalid symbol" });
  res.json({ symbol, points: await closesOf(symbol, clampInt(req.query.days, 20, 4000, 1830)) });
}));
/** Read the index lists again now and load prices for whatever is new. Takes minutes, so it answers at once. */
engine.post("/api/data/members", h(async (_req, res) => {
  updateMembers(true).then((r) => console.log("[members]", JSON.stringify(r)), (e) => console.error("[members] failed:", e));
  res.status(202).json({ started: true });
}));
engine.post("/api/data/quotes", h(async (_req, res) => res.json(await refreshQuotes())));
engine.get("/api/market/browse", h(async (req, res) => {
  const page = clampInt(req.query.page, 1, 1000, 1);
  const limit = clampInt(req.query.limit, 1, 100, 50);
  const offset = (page - 1) * limit;
  const qStr = typeof req.query.q === "string" ? req.query.q.trim().toUpperCase() : "";
  const sector = typeof req.query.sector === "string" ? req.query.sector : "";

  const only = typeof req.query.symbols === "string" ? new Set(req.query.symbols.toUpperCase().split(",").slice(0, 200)) : null;
  let filtered = (await listAssets(false)).filter((a) => (only ? only.has(a.symbol) : a.role === "view" ? !!qStr : a.active && a.role !== "past"));
  if (qStr) filtered = search(filtered, qStr);
  if (sector) filtered = filtered.filter((a) => (sector === "Israel" ? a.market === "IL" : sector === "Funds" ? a.kind === "etf" : a.kind !== "etf" && sectorOf(a) === sector));

  const paged = filtered.slice(offset, offset + limit);
  // Try to get latest prices for the page
  const symbols = paged.map((a) => a.symbol);
  const prices = symbols.length ? await q<any>(`SELECT p.symbol, (array_agg(p.close ORDER BY p.date DESC))[1:2] AS c, max(p.date) AS date FROM prices p JOIN (SELECT symbol, max(date) AS last FROM prices WHERE symbol = ANY($1) GROUP BY symbol) l ON l.symbol = p.symbol AND p.date > l.last - 10 GROUP BY p.symbol`, [symbols]) : [];
  const mood = symbols.length ? await q<any>(`SELECT symbol, sum(score * confidence) / nullif(sum(confidence), 0) AS mood, count(*)::int AS n FROM signals WHERE symbol = ANY($1) AND published > now() - interval '14 days' GROUP BY symbol`, [symbols]) : [];
  const priceMap = Object.fromEntries(prices.map((p) => [p.symbol, p])), moodMap = Object.fromEntries(mood.map((x) => [x.symbol, x]));

  res.json({
    stocks: paged.map((a) => ({
      symbol: a.symbol, name: a.name, sector: sectorOf(a), market: a.market, kind: a.kind, currency: a.currency,
      price: priceMap[a.symbol] ? Number(priceMap[a.symbol].c[0]) : null, priceDate: priceMap[a.symbol]?.date ?? null,
      changePct: priceMap[a.symbol]?.c[1] ? (Number(priceMap[a.symbol].c[0]) / Number(priceMap[a.symbol].c[1]) - 1) * 100 : null,
      mood: moodMap[a.symbol]?.n >= 2 ? moodMap[a.symbol].mood : null,
    })),
    total: filtered.length, page, hasMore: offset + limit < filtered.length,
  });
}));

/** News on what the investor follows, without adverts, abuse and repeats. Social posts only on request. */
engine.get("/api/market/news", h(async (req, res) => {
  const limit = clampInt(req.query.limit, 1, 60, 30), social = req.query.social === "1", tracked = await trackedSymbols(), symbols = req.query.scope === "all" ? null : tracked;
  const known = new Map((await listAssets(false)).map((a) => [a.symbol, a]));
  const rows = relevant(await q<any>(
    `SELECT symbol, title, url, source, score, published FROM signals
     WHERE title IS NOT NULL AND published > now() - interval '7 days' AND ($1::text[] IS NULL OR symbol = ANY($1)) AND ($2 OR source NOT IN ('stocktwits', 'reddit'))
     ORDER BY published DESC LIMIT 1500`, [symbols, social]), known);
  const by = new Map<string, any>();
  for (const r of cleanNews(rows)) by.set(r.title, { title: r.title, publisher: r.publisher, kind: r.kind, url: r.url, sentiment: r.score, publishedAt: r.published, tickers: [] });
  for (const r of rows) { const [c] = cleanNews([r]); const x = c && by.get(c.title); if (x && !x.tickers.includes(r.symbol)) x.tickers.push(r.symbol); }
  // one busy company should not fill the page
  const seen: Record<string, number> = {}, articles = [...by.values()].filter((a) => (seen[a.tickers[0]] = (seen[a.tickers[0]] ?? 0) + 1) <= 4).slice(0, limit);
  res.json({ articles, following: tracked.length });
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

// ---------- backup ----------
/** The encrypted backup, for the script that keeps it in Drive. Its own key opens this file and nothing else. ?all=1 adds prices and strategy scores. */
engine.get("/api/backup", h(async (req, res) => {
  const secret = process.env.BACKUP_KEY;
  if (!secret) return res.status(503).json({ error: "Backups are off: BACKUP_KEY is not set." });
  if (!same(req.get("x-backup-token") ?? "", downloadToken(secret))) return res.status(401).json({ error: "Unauthorized." });
  const all: Table[] = []; for await (const t of readTables(own, req.query.all ? [] : LARGE)) all.push(t);
  const file = seal(all, secret);
  res.setHeader("Content-Type", "application/octet-stream");
  for (let i = 0; i < file.length; i += 1 << 20) res.write(file.subarray(i, i + (1 << 20)));   // in parts: Cloud Run refuses a single answer over 32 MB
  res.end();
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
