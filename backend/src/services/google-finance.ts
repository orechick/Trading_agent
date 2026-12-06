import { analyzeWithGeminiGrounded } from "./llm.js";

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

  if (!process.env.GOOGLE_AI_API_KEY) {
    return {
      query,
      answer: "Google Finance grounding is not configured. Set the GOOGLE_AI_API_KEY environment variable on the backend to enable live, search-grounded market answers.",
      sources: [],
      searchQueries: [],
      configured: false,
      ts: Date.now(),
    };
  }

  const prompt = `You are a financial data assistant. Use Google Search to answer with current, factual market data. Always cite your sources. Question: ${query}`;
  const analysis = await analyzeWithGeminiGrounded(prompt);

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

  if (!process.env.GOOGLE_AI_API_KEY) {
    return {
      query: ticker,
      answer: `Google Finance grounding is not configured. Set GOOGLE_AI_API_KEY on the backend to get live price, news, and analyst sentiment for ${ticker}.`,
      sources: [],
      searchQueries: [],
      configured: false,
      ts: Date.now(),
    };
  }

  const prompt = `Use Google Search to report on the stock/security "${ticker}". Provide: 1) the latest price and today's change, 2) the most recent relevant news headlines, and 3) current analyst sentiment or rating. Be concise and cite sources.`;
  const analysis = await analyzeWithGeminiGrounded(prompt, "You are a financial data assistant providing current, factual market data with citations.");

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
