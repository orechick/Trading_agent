import { analyzeWithGeminiGrounded, analyzeWithComposioGemini } from "./llm.js";
import { dbReady, q } from "../db.js";
import { callLLM } from "../engine/llmRouter.js";

export interface GoogleFinanceResult {
  query: string;
  answer: string;
  sources: { title: string; uri: string }[];
  searchQueries: string[];
  configured: boolean;
  ts: number;
  /** "search" = live Google Search grounding; "stored" = answered from this system's own prices and collected news. */
  mode?: "search" | "stored" | "none";
  note?: string;
}

const failed = (a: { model: string; response: string }) => a.model === "mock" || /^Gemini grounded API error/.test(a.response);

/** What this system itself knows about a symbol: stored closes and recently collected headlines. Real data only. */
async function storedContext(symbol: string): Promise<{ text: string; sources: { title: string; uri: string }[] } | null> {
  if (!dbReady()) return null;
  const sym = symbol.toUpperCase();
  const px = await q<{ date: string; close: number; source: string }>(`SELECT date, close, source FROM prices WHERE symbol = $1 ORDER BY date DESC LIMIT 260`, [sym]);
  const news = await q<{ title: string; url: string; source: string; score: number; published: string }>(
    `SELECT title, url, source, score, published FROM signals WHERE symbol = $1 AND published > now() - interval '21 days' ORDER BY published DESC LIMIT 12`, [sym]);
  if (!px.length && !news.length) return null;
  const lines: string[] = [];
  if (px.length) {
    const chg = (n: number) => (px[n] ? `${((px[0].close / px[n].close - 1) * 100).toFixed(1)}%` : "n/a");
    lines.push(`Latest stored close for ${sym}: ${px[0].close.toFixed(2)} on ${String(px[0].date).slice(0, 10)} (1 week ${chg(5)}, 1 month ${chg(21)}, 1 year ${chg(252)}; source ${px[0].source}).`);
  }
  if (news.length) lines.push("Recent headlines collected by this system:", ...news.map((n) => `- [${n.source}, sentiment ${Number(n.score).toFixed(2)}] ${n.title}`));
  return { text: lines.join("\n"), sources: news.filter((n) => n.url).slice(0, 8).map((n) => ({ title: n.title, uri: n.url })) };
}

/** Live search is unavailable (quota or outage): answer from stored data, with an LLM summary when one responds. */
async function fromStored(query: string, symbol: string | null, reason: string): Promise<GoogleFinanceResult | null> {
  const ctx = symbol ? await storedContext(symbol) : null;
  if (!ctx) return null;
  const note = `Live Google Search is unavailable right now (${reason}); this answer uses the prices and headlines stored by this system.`;
  try {
    const r = await callLLM("bulk", `Using ONLY the data below, give a short factual briefing answering: "${query}". Do not invent prices or news.\n\n${ctx.text}`, { maxTokens: 500 });
    return { query, answer: r.text, sources: ctx.sources, searchQueries: [], configured: true, ts: Date.now(), mode: "stored", note };
  } catch {
    return { query, answer: ctx.text, sources: ctx.sources, searchQueries: [], configured: true, ts: Date.now(), mode: "stored", note };
  }
}
const reasonOf = (response: string) => (/429/.test(response) ? "search quota exceeded" : "search request failed");
const tickerIn = (query: string) => (query.match(/\b[A-Z]{1,5}(?:\.TA)?\b/) ?? [null])[0];

const cache = new Map<string, GoogleFinanceResult>();
const CACHE_TTL = 5 * 60 * 1000;

function getCached(key: string): GoogleFinanceResult | null {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.ts < CACHE_TTL) return hit;
  if (hit) cache.delete(key);
  return null;
}

export async function queryGoogleFinance(query: string): Promise<GoogleFinanceResult> {
  const key = `q:${query}`;
  const cached = getCached(key);
  if (cached) return cached;

  const prompt = `You are a financial data assistant. Answer with current, factual market data and cite sources where possible. Question: ${query}`;

  // Prefer direct Google key (adds live Google Search grounding + citations).
  // Otherwise use the Composio Gemini connection (answers without live search grounding).
  if (!process.env.GOOGLE_AI_API_KEY) {
    if (!process.env.COMPOSIO_API_KEY) {
      return {
        query,
        answer: "Gemini is not configured. Set COMPOSIO_API_KEY (to use your Composio Gemini connection) or GOOGLE_AI_API_KEY (direct, adds live Google Search grounding) on the backend.",
        sources: [], searchQueries: [], configured: false, ts: Date.now(),
      };
    }
    const viaComposio = await analyzeWithComposioGemini(prompt);
    const r: GoogleFinanceResult = { query, answer: viaComposio.response, sources: [], searchQueries: [], configured: true, ts: Date.now() };
    cache.set(key, r);
    return r;
  }

  const analysis = await analyzeWithGeminiGrounded(`Use Google Search to answer. ${prompt}`);
  if (failed(analysis)) {
    const alt = await fromStored(query, tickerIn(query), reasonOf(analysis.response));
    if (alt) return alt;
    return { query, answer: `Live Google Search is unavailable right now (${reasonOf(analysis.response)}), and nothing is stored for this question. Try again later or ask about a symbol in the universe.`, sources: [], searchQueries: [], configured: true, ts: Date.now(), mode: "none" };
  }
  const result: GoogleFinanceResult = {
    mode: "search",
    query,
    answer: analysis.response,
    sources: analysis.sources ?? [],
    searchQueries: analysis.searchQueries ?? [],
    configured: true,
    ts: Date.now(),
  };
  cache.set(key, result);
  return result;
}

export async function getTickerInsight(ticker: string): Promise<GoogleFinanceResult> {
  const key = `t:${ticker.toUpperCase()}`;
  const cached = getCached(key);
  if (cached) return cached;

  const prompt = `Report on the stock/security "${ticker}". Provide: 1) the latest price and today's change, 2) the most recent relevant news headlines, and 3) current analyst sentiment or rating. Be concise and cite sources where possible.`;

  if (!process.env.GOOGLE_AI_API_KEY) {
    if (!process.env.COMPOSIO_API_KEY) {
      const alt = await fromStored(`Briefing on ${ticker}: latest price, recent news, sentiment`, ticker, "no Gemini key is configured");
      if (alt) return alt;
      return {
        query: ticker,
        answer: `Gemini is not configured. Set COMPOSIO_API_KEY (Composio Gemini) or GOOGLE_AI_API_KEY (direct, adds live grounding) on the backend to get insight for ${ticker}.`,
        sources: [], searchQueries: [], configured: false, ts: Date.now(),
      };
    }
    const viaComposio = await analyzeWithComposioGemini(prompt, "You are a financial data assistant providing concise market data.");
    const r: GoogleFinanceResult = { query: ticker, answer: viaComposio.response, sources: [], searchQueries: [], configured: true, ts: Date.now() };
    cache.set(key, r);
    return r;
  }

  const analysis = await analyzeWithGeminiGrounded(`Use Google Search. ${prompt}`, "You are a financial data assistant providing current, factual market data with citations.");
  if (failed(analysis)) {
    const alt = await fromStored(`Briefing on ${ticker}: latest price, recent news, sentiment`, ticker, reasonOf(analysis.response));
    if (alt) return alt;   // not cached, so live search is retried next time
    return { query: ticker, answer: `Live Google Search is unavailable right now (${reasonOf(analysis.response)}), and ${ticker.toUpperCase()} has no stored prices or headlines.`, sources: [], searchQueries: [], configured: true, ts: Date.now(), mode: "none" };
  }

  const result: GoogleFinanceResult = {
    mode: "search",
    query: ticker,
    answer: analysis.response,
    sources: analysis.sources ?? [],
    searchQueries: analysis.searchQueries ?? [],
    configured: true,
    ts: Date.now(),
  };
  cache.set(key, result);
  return result;
}
