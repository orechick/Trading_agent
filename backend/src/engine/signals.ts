/**
 * Research → signals. Collects what the internet says about each asset (news, Reddit,
 * StockTwits, optional Alpha Vantage sentiment), scores every item on [-1, +1] with a
 * confidence, stores it, and aggregates into one bounded "view" per asset that tilts the
 * optimiser's weights.
 */
import { createHash } from "node:crypto";
import Parser from "rss-parser";
import { q, getSetting } from "../db.js";
import { listAssets, type Asset } from "../data/universe.js";
import { isAbout, isQuotePage } from "../data/newsFilter.js";
import { callLLM, parseJson, routeFor } from "./llmRouter.js";
import { MAX_STOCK } from "./strategies.js";

const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const parser = new Parser({ timeout: 12000, headers: { "User-Agent": UA, Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, */*" } });

export interface RawItem { symbol: string; source: string; title: string; url: string; published: Date; score?: number; confidence?: number; model?: string }
export const DEFAULT_SOURCE_WEIGHTS: Record<string, number> = { news: 1, alphavantage: 1, stocktwits: 0.5, reddit: 0.4 };

const ENTITY: Record<string, string> = { quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " ", amp: "&" };
export const decodeEntities = (s: string) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Math.min(Number(n), 0x10ffff))).replace(/&(quot|apos|lt|gt|nbsp|amp);/g, (_, n) => ENTITY[n]);
/** Cut text for storage. Cutting can split an emoji in half, and Postgres refuses a whole batch over one such half or a NUL. */
export const clip = (s: string, n: number) => Buffer.from(s.slice(0, n)).toString().replace(/\u0000/g, "");
const hash = (i: RawItem) => createHash("sha1").update(`${i.source}|${i.symbol}|${i.url || i.title}`).digest("hex");
const baseTicker = (s: string) => s.replace(/\.TA$/, "");

async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = []; let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

// ---------- sources ----------
async function googleNews(a: Asset): Promise<RawItem[]> {
  const il = a.market === "IL";
  const query = a.kind === "stock" ? `"${a.name}" stock` : `${a.symbol} ETF`;
  const feed = await parser.parseURL(`https://news.google.com/rss/search?q=${encodeURIComponent(query + " when:7d")}&hl=en-US&gl=${il ? "IL" : "US"}&ceid=${il ? "IL" : "US"}:en`);
  return (feed.items ?? []).filter((it) => !isQuotePage(it.title ?? "") && isAbout(it.title ?? "", a)).slice(0, 8).map((it) => ({ symbol: a.symbol, source: "news", title: (it.title ?? "").trim(), url: it.link ?? "", published: new Date(it.isoDate ?? it.pubDate ?? Date.now()) }));
}

async function stocktwits(a: Asset): Promise<RawItem[]> {
  const res = await fetch(`https://api.stocktwits.com/api/2/streams/symbol/${encodeURIComponent(baseTicker(a.symbol).replace("-", "."))}.json`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body: any = await res.json();
  return (body?.messages ?? []).slice(0, 30).map((mes: any) => {
    const tag = mes?.entities?.sentiment?.basic;
    return {
      symbol: a.symbol, source: "stocktwits", title: String(mes.body ?? "").replace(/\s+/g, " ").slice(0, 280),
      url: `https://stocktwits.com/message/${mes.id}`, published: new Date(mes.created_at ?? Date.now()),
      ...(tag ? { score: tag === "Bullish" ? 0.6 : -0.6, confidence: 0.5, model: "native" } : {}),
    } as RawItem;
  });
}

/** Tickers that are also common words/abbreviations must appear as a cashtag ($V) to count. */
const AMBIGUOUS = new Set(["V", "MA", "KO", "HD", "PG", "BAC", "CRM", "COST", "AMD", "PEP", "LLY", "UNH", "MRK", "CVX", "XOM", "JNJ", "JPM", "WMT", "VT", "EFA", "EEM", "TIP", "SHY", "DBC", "BND", "IEF", "VNQ", "EIS", "ICL", "NICE", "TEVA", "META", "ORCL", "XLK", "XLF", "XLE", "XLV", "GLD", "IWM", "TLT"]);
export function matchSymbols(text: string, assets: Asset[]): string[] {
  const out: string[] = [];
  for (const a of assets) {
    const t = baseTicker(a.symbol);
    const esc = t.replace(/[-.]/g, "[-.]");
    const cash = new RegExp(`\\$${esc}\\b`, "i").test(text);
    const bare = !AMBIGUOUS.has(t) && new RegExp(`(^|[^A-Za-z$])${esc}([^A-Za-z]|$)`).test(text);
    const firstWord = a.name.split(/[\s,]/)[0];
    const byName = a.kind === "stock" && firstWord.length >= 5 && new RegExp(`\\b${firstWord.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(text);
    if (cash || bare || byName) out.push(a.symbol);
  }
  return out;
}

const SUBS = ["wallstreetbets", "stocks", "investing", "StockMarket", "ValueInvesting"];
let redditToken: { token: string; exp: number } | null = null;
async function redditListing(sub: string): Promise<{ title: string; url: string; published: Date }[]> {
  const id = process.env.REDDIT_CLIENT_ID, secret = process.env.REDDIT_CLIENT_SECRET;
  if (id && secret) {
    if (!redditToken || redditToken.exp < Date.now()) {
      const r = await fetch("https://www.reddit.com/api/v1/access_token", {
        method: "POST", body: "grant_type=client_credentials", signal: AbortSignal.timeout(12000),
        headers: { Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`, "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "autotrader-research/1.0" },
      });
      if (!r.ok) throw new Error(`Reddit OAuth HTTP ${r.status}`);
      const b: any = await r.json();
      redditToken = { token: b.access_token, exp: Date.now() + (b.expires_in - 60) * 1000 };
    }
    const r = await fetch(`https://oauth.reddit.com/r/${sub}/hot?limit=50`, { headers: { Authorization: `Bearer ${redditToken.token}`, "User-Agent": "autotrader-research/1.0" }, signal: AbortSignal.timeout(12000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const b: any = await r.json();
    return (b?.data?.children ?? []).map((c: any) => ({ title: `${c.data.title} ${String(c.data.selftext ?? "").slice(0, 200)}`.trim(), url: `https://www.reddit.com${c.data.permalink}`, published: new Date(c.data.created_utc * 1000) }));
  }
  const feed = await parser.parseURL(`https://www.reddit.com/r/${sub}/.rss?limit=50`);
  return (feed.items ?? []).map((it) => ({ title: `${it.title ?? ""} ${(it.contentSnippet ?? "").slice(0, 200)}`.trim(), url: it.link ?? "", published: new Date(it.isoDate ?? it.pubDate ?? Date.now()) }));
}

async function alphaVantageNews(assets: Asset[]): Promise<RawItem[]> {
  const res = await fetch(`https://www.alphavantage.co/query?function=NEWS_SENTIMENT&limit=200&sort=LATEST&apikey=${process.env.ALPHAVANTAGE_API_KEY}`, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body: any = await res.json();
  if (!Array.isArray(body?.feed)) throw new Error(String(body?.Note ?? body?.Information ?? "no feed").slice(0, 160));
  const known = new Map(assets.map((a) => [baseTicker(a.symbol), a.symbol]));
  const out: RawItem[] = [];
  for (const art of body.feed) {
    const t = String(art.time_published ?? "");
    const published = new Date(`${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}T${t.slice(9, 11)}:${t.slice(11, 13)}:00Z`);
    for (const ts of art.ticker_sentiment ?? []) {
      const symbol = known.get(ts.ticker);
      if (!symbol) continue;
      out.push({ symbol, source: "alphavantage", title: art.title, url: art.url, published: isNaN(+published) ? new Date() : published,
        score: Math.max(-1, Math.min(1, Number(ts.ticker_sentiment_score) * 2)), confidence: Math.max(0.1, Math.min(1, Number(ts.relevance_score))), model: "native" });
    }
  }
  return out;
}

// ---------- scoring ----------
const POS = ["beat", "beats", "surge", "surges", "soar", "soars", "rally", "rallies", "upgrade", "upgraded", "record high", "outperform", "raises guidance", "raised guidance", "strong", "growth", "profit", "bullish", "buy", "jumps", "gains", "tops", "boost", "wins", "approval", "breakout", "moon", "calls"];
const NEG = ["miss", "misses", "plunge", "plunges", "slump", "falls", "drop", "drops", "downgrade", "downgraded", "lawsuit", "probe", "investigation", "cuts guidance", "cut guidance", "weak", "loss", "bearish", "sell", "selloff", "sell-off", "recall", "layoffs", "fraud", "crash", "warning", "tumbles", "sinks", "puts", "bankruptcy"];
export function lexiconScore(text: string): { score: number; confidence: number } {
  const t = ` ${text.toLowerCase()} `;
  const count = (list: string[]) => list.reduce((n, w) => n + (new RegExp(`[^a-z]${w.replace(/[-\s]/g, "[-\\s]")}[^a-z]`).test(t) ? 1 : 0), 0);
  const p = count(POS), n = count(NEG);
  if (p + n === 0) return { score: 0, confidence: 0.1 };
  return { score: Math.max(-1, Math.min(1, (p - n) / (p + n) * 0.6)), confidence: 0.3 };
}

async function scoreWithLLM(items: RawItem[]): Promise<{ scored: number; model: string } | null> {
  if (!routeFor("bulk").length || !items.length) return null;
  let scored = 0, model = "";
  let failures = 0;
  // Slow free-tier answers must not hold up the daily run: a few batches at once, and what is left when time is up uses the lexicon.
  const deadline = Date.now() + LLM_BUDGET_MS, batches: RawItem[][] = [];
  for (let i = 0; i < items.length; i += 25) batches.push(items.slice(i, i + 25));
  await pool(batches, 3, async (batch) => {
    if (failures >= 2 || Date.now() > deadline) return;
    const prompt = `You are a financial sentiment classifier. For each numbered item decide what it implies for the NAMED ticker's stock price over the next few weeks.
Return a JSON array, one object per item: {"i": <number>, "score": <-1..1, negative=bearish, positive=bullish, 0=neutral or irrelevant>, "confidence": <0..1, low for jokes, memes, vague or off-topic text>}.

${batch.map((it, k) => `${k}. [${it.symbol}] (${it.source}) ${it.title.slice(0, 260)}`).join("\n")}`;
    try {
      const r = await callLLM("bulk", prompt, { json: true, maxTokens: 4096 });
      const arr = parseJson<any[]>(r.text);
      if (!Array.isArray(arr)) { failures++; return; }
      model = r.model; failures = 0;
      for (const o of arr) {
        const it = batch[Number(o?.i)];
        if (!it || typeof o.score !== "number") continue;
        it.score = Math.max(-1, Math.min(1, o.score));
        it.confidence = Math.max(0, Math.min(1, typeof o.confidence === "number" ? o.confidence : 0.5));
        it.model = r.model; scored++;
      }
    } catch { failures++; /* this batch falls back to the lexicon; stop after two failed batches in a row */ }
  });
  return { scored, model };
}

async function setHealth(source: string, ok: boolean, items: number, error?: string) {
  await q(`INSERT INTO source_health (source, ok, items, error, ts) VALUES ($1,$2,$3,$4, now())
           ON CONFLICT (source) DO UPDATE SET ok = EXCLUDED.ok, items = EXCLUDED.items, error = EXCLUDED.error, ts = now()`, [source, ok, items, error ?? null]);
}

/** How many symbols and items one collection run looks at: enough for everything held plus the strongest movers, small enough to finish. */
const FOCUS_STOCKS = 60, MAX_SCORED = 900, LLM_BUDGET_MS = 5 * 60_000;

/** Funds, everything held in a live portfolio, and the stocks that moved most over the last month. */
async function focusAssets(all: Asset[]): Promise<Asset[]> {
  if (all.length <= 90) return all;
  const held = new Set((await q<{ symbol: string }>(
    `SELECT DISTINCT jsonb_object_keys(weights) AS symbol FROM portfolio_targets WHERE archived_at IS NULL AND deleted_at IS NULL UNION SELECT symbol FROM paper_positions`)).map((r) => r.symbol));
  const movers = await q<{ symbol: string }>(
    `SELECT symbol FROM (SELECT symbol, (array_agg(close ORDER BY date DESC))[1] / nullif((array_agg(close ORDER BY date))[1], 0) - 1 AS chg
       FROM prices WHERE date > current_date - 35 GROUP BY symbol HAVING count(*) > 5) t WHERE chg IS NOT NULL ORDER BY abs(chg) DESC LIMIT $1`, [FOCUS_STOCKS]);
  const pick = new Set([...held, ...movers.map((m) => m.symbol)]);
  return all.filter((a) => a.kind === "etf" || (pick.has(a.symbol) && (a.role !== "past" || held.has(a.symbol))));
}

/** Fetch every source, score the new items, store them. Sources that fail are reported, never faked. */
export async function collectSignals(): Promise<{ fetched: number; stored: number; llmScored: number; sources: Record<string, { ok: boolean; items: number; error?: string }> }> {
  const assets = await focusAssets(await listAssets());
  const sources: Record<string, { ok: boolean; items: number; error?: string }> = {};
  const all: RawItem[] = [];
  const gather = async (name: string, targets: Asset[], fn: (a: Asset) => Promise<RawItem[]>, conc: number) => {
    let okCount = 0, lastErr = "";
    const res = await pool(targets, conc, async (a) => { try { const r = await fn(a); okCount++; return r; } catch (e) { lastErr = e instanceof Error ? e.message : String(e); return []; } });
    const items = res.flat().filter((i) => i.title).map((i) => ({ ...i, title: decodeEntities(i.title) }));
    all.push(...items);
    sources[name] = { ok: okCount > 0, items: items.length, ...(okCount < targets.length && lastErr ? { error: `${targets.length - okCount}/${targets.length} requests failed: ${lastErr.slice(0, 140)}` } : {}) };
  };
  await gather("news", assets, googleNews, 4);
  await gather("stocktwits", assets.filter((a) => a.market === "US" && (a.kind === "stock" || ["SPY", "QQQ", "IWM", "GLD", "TLT"].includes(a.symbol))), stocktwits, 2);

  try {
    const posts = (await pool(SUBS, 2, async (s) => { try { return await redditListing(s); } catch (e) { sources.reddit = { ok: false, items: 0, error: e instanceof Error ? e.message.slice(0, 160) : String(e) }; return []; } })).flat();
    const items: RawItem[] = [];
    for (const p of posts) for (const symbol of matchSymbols(p.title, assets)) items.push({ symbol, source: "reddit", title: p.title.slice(0, 280), url: p.url, published: p.published });
    all.push(...items);
    if (posts.length) sources.reddit = { ok: true, items: items.length };
    else sources.reddit ??= { ok: false, items: 0, error: "no posts returned" };
  } catch (e) { sources.reddit = { ok: false, items: 0, error: String(e).slice(0, 160) }; }

  if (process.env.ALPHAVANTAGE_API_KEY) {
    try { const items = await alphaVantageNews(assets); all.push(...items); sources.alphavantage = { ok: true, items: items.length }; }
    catch (e) { sources.alphavantage = { ok: false, items: 0, error: e instanceof Error ? e.message.slice(0, 160) : String(e) }; }
  }

  // only score what we have not stored before
  const cutoff = Date.now() - 21 * 86400000;
  const fresh = all.filter((i) => !isNaN(+i.published) && +i.published > cutoff);
  const hashes = fresh.map(hash);
  const existing = new Set((await q<{ item_hash: string }>(`SELECT item_hash FROM signals WHERE item_hash = ANY($1)`, [hashes])).map((r) => r.item_hash));
  const seen = new Set<string>();
  const novel = fresh.filter((it, k) => { const h = hashes[k]; if (existing.has(h) || seen.has(h)) return false; seen.add(h); return true; });

  const llm = await scoreWithLLM(novel.filter((i) => i.score == null).slice(0, MAX_SCORED));
  for (const it of novel) if (it.score == null) { const l = lexiconScore(it.title); it.score = l.score; it.confidence = l.confidence; it.model = "lexicon"; }

  for (let i = 0; i < novel.length; i += 300) {
    const rows = novel.slice(i, i + 300).map((it) => ({ symbol: it.symbol, source: it.source, score: it.score, confidence: it.confidence, title: clip(it.title, 400), url: clip(it.url, 600), model: it.model, item_hash: hash(it), published: it.published.toISOString() }));
    await q(`INSERT INTO signals (symbol, source, score, confidence, title, url, model, item_hash, published)
             SELECT symbol, source, score, confidence, title, url, model, item_hash, published
             FROM jsonb_to_recordset($1::jsonb) AS t(symbol text, source text, score numeric, confidence numeric, title text, url text, model text, item_hash text, published timestamptz)
             ON CONFLICT (item_hash) DO NOTHING`, [JSON.stringify(rows)]);
  }
  // items that could only be scored by the keyword lexicon earlier get a proper LLM score once a model is reachable
  let rescored = 0;
  if (routeFor("bulk").length) {
    const weak = await q<any>(`SELECT id, symbol, source, title FROM signals WHERE model = 'lexicon' AND published > now() - interval '10 days' ORDER BY published DESC LIMIT 300`);
    const items: (RawItem & { id: number })[] = weak.map((w) => ({ id: w.id, symbol: w.symbol, source: w.source, title: w.title, url: "", published: new Date() }));
    await scoreWithLLM(items);
    for (const it of items) if (it.model && it.score != null) { await q(`UPDATE signals SET score = $2, confidence = $3, model = $4 WHERE id = $1`, [it.id, it.score, it.confidence, it.model]); rescored++; }
  }
  for (const [name, s] of Object.entries(sources)) await setHealth(name, s.ok, s.items, s.error);
  await setHealth("llm-scoring", !!llm?.scored || rescored > 0 || !novel.some((i) => i.model === "lexicon"), (llm?.scored ?? 0) + rescored, routeFor("bulk").length ? undefined : "no LLM key configured");
  return { fetched: all.length, stored: novel.length, llmScored: (llm?.scored ?? 0) + rescored, sources };
}

// ---------- aggregation ----------
export interface View { symbol: string; view: number; items: number; bySource: Record<string, { items: number; avg: number }>; top: { title: string; url: string; source: string; score: number; confidence: number; published: string }[] }

/**
 * One number per asset in [-1, 1]:
 *   view = Σ score·confidence·sourceWeight·decay / (Σ confidence·sourceWeight·decay + k)
 * decay halves every `halfLifeDays`; k shrinks assets with only a few mentions toward zero.
 */
export function aggregate(rows: { symbol: string; source: string; score: number; confidence: number; title: string; url: string; published: string }[], sourceWeights: Record<string, number>, now = Date.now(), halfLifeDays = 3, k = 2): View[] {
  const by = new Map<string, typeof rows>();
  for (const r of rows) (by.get(r.symbol) ?? by.set(r.symbol, []).get(r.symbol)!).push(r);
  const out: View[] = [];
  for (const [symbol, list] of by) {
    let num = 0, den = 0;
    const bySource: View["bySource"] = {};
    for (const r of list) {
      const w = r.confidence * (sourceWeights[r.source] ?? 0.3) * Math.pow(0.5, Math.max(0, now - Date.parse(r.published)) / 86400000 / halfLifeDays);
      num += r.score * w; den += w;
      const s = (bySource[r.source] ??= { items: 0, avg: 0 }); s.avg = (s.avg * s.items + r.score) / (s.items + 1); s.items++;
    }
    const top = [...list].sort((a, b) => Math.abs(b.score) * b.confidence - Math.abs(a.score) * a.confidence).slice(0, 4)
      .map((r) => ({ title: r.title, url: r.url, source: r.source, score: r.score, confidence: r.confidence, published: r.published }));
    out.push({ symbol, view: num / (den + k), items: list.length, bySource, top });
  }
  return out.sort((a, b) => Math.abs(b.view) - Math.abs(a.view));
}

export async function currentViews(windowDays = 14): Promise<View[]> {
  const rows = await q<any>(`SELECT symbol, source, score, confidence, title, url, published FROM signals WHERE published > now() - ($1 || ' days')::interval`, [String(windowDays)]);
  const weights = await getSetting("signal_source_weights", DEFAULT_SOURCE_WEIGHTS);
  return aggregate(rows.map((r) => ({ ...r, published: new Date(r.published).toISOString() })), weights);
}

/**
 * Tilt the non-bond part of a portfolio by the sentiment views. The risky share is kept
 * unchanged, so the user's risk level is preserved; each asset moves by at most ±maxShift.
 */
export function applyTilt(weights: Record<string, number>, views: Record<string, number>, assets: Record<string, Asset>, strength = 0.5, maxShift = 0.05): { weights: Record<string, number>; shifts: Record<string, number> } {
  const risky = Object.keys(weights).filter((s) => assets[s] && assets[s].asset_class !== "bond");
  const total = risky.reduce((a, s) => a + weights[s], 0);
  if (!risky.length || total <= 0 || strength <= 0) return { weights: { ...weights }, shifts: {} };
  const tilted: Record<string, number> = {};
  for (const s of risky) {
    const raw = weights[s] * (1 + strength * Math.max(-1, Math.min(1, views[s] ?? 0)));
    tilted[s] = Math.max(0, Math.min(weights[s] + maxShift, Math.max(weights[s] - maxShift, raw)));
    if (assets[s].kind === "stock") tilted[s] = Math.min(tilted[s], Math.max(MAX_STOCK, weights[s]));
  }
  const sumT = risky.reduce((a, s) => a + tilted[s], 0);
  const out = { ...weights }, shifts: Record<string, number> = {};
  for (const s of risky) {
    out[s] = sumT > 0 ? (tilted[s] / sumT) * total : weights[s];
    if (Math.abs(out[s] - weights[s]) > 0.0005) shifts[s] = out[s] - weights[s];
  }
  return { weights: out, shifts };
}
