import { analyzeWithGeminiGrounded, analyzeWithComposioGemini } from "./llm.js";

export interface GoogleFinanceResult {
  query: string;
  answer: string;
  sources: { title: string; uri: string }[];
  searchQueries: string[];
  configured: boolean;
  ts: number;
}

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
  const result: GoogleFinanceResult = {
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

  const result: GoogleFinanceResult = {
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
