import Parser from "rss-parser";

export interface ResearchItem {
  id: string;
  title: string;
  link: string;
  source: string;
  category: "paper" | "reddit" | "news" | "tradingview" | "blog";
  pubDate: string;
  snippet: string;
  relevanceScore: number;
  tags: string[];
}

const parser = new Parser({ timeout: 10000 });

const RESEARCH_FEEDS: { url: string; source: string; category: ResearchItem["category"]; tags: string[] }[] = [
  // Financial news
  { url: "https://feeds.finance.yahoo.com/rss/2.0/headline?s=^GSPC&region=US&lang=en-US", source: "Yahoo Finance", category: "news", tags: ["sp500", "equities"] },
  { url: "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114", source: "CNBC", category: "news", tags: ["markets", "macro"] },
  { url: "https://feeds.marketwatch.com/marketwatch/topstories/", source: "MarketWatch", category: "news", tags: ["markets", "analysis"] },
  { url: "https://feeds.bloomberg.com/markets/news.rss", source: "Bloomberg", category: "news", tags: ["markets", "global"] },
  // Research / academic
  { url: "http://export.arxiv.org/rss/q-fin", source: "arXiv q-fin", category: "paper", tags: ["quant", "research", "academic"] },
  { url: "https://feeds.feedburner.com/naborresearch", source: "NBER", category: "paper", tags: ["economics", "research"] },
  // Reddit finance
  { url: "https://www.reddit.com/r/investing/.rss", source: "r/investing", category: "reddit", tags: ["investing", "community"] },
  { url: "https://www.reddit.com/r/wallstreetbets/.rss", source: "r/wallstreetbets", category: "reddit", tags: ["trading", "sentiment"] },
  { url: "https://www.reddit.com/r/stocks/.rss", source: "r/stocks", category: "reddit", tags: ["stocks", "community"] },
  { url: "https://www.reddit.com/r/algotrading/.rss", source: "r/algotrading", category: "reddit", tags: ["algo", "quant"] },
  // Blogs / analysis
  { url: "https://feeds.feedburner.com/zaborsky", source: "Seeking Alpha", category: "blog", tags: ["analysis", "stocks"] },
  { url: "https://www.ft.com/?format=rss", source: "Financial Times", category: "news", tags: ["global", "macro"] },
];

let cache: { items: ResearchItem[]; ts: number } = { items: [], ts: 0 };
const CACHE_TTL = 20 * 60 * 1000;

async function fetchFeed(feed: typeof RESEARCH_FEEDS[number]): Promise<ResearchItem[]> {
  try {
    const result = await parser.parseURL(feed.url);
    return (result.items ?? []).slice(0, 15).map((item, idx) => ({
      id: `${feed.source.replace(/\s/g, "_").toLowerCase()}_${Date.now()}_${idx}`,
      title: item.title ?? "Untitled",
      link: item.link ?? "",
      source: feed.source,
      category: feed.category,
      pubDate: item.pubDate ?? new Date().toISOString(),
      snippet: (item.contentSnippet ?? item.content ?? "").slice(0, 300),
      relevanceScore: computeRelevance(item.title ?? "", item.contentSnippet ?? "", feed.tags),
      tags: [...feed.tags, ...(extractTags(item.title ?? "", item.contentSnippet ?? ""))],
    }));
  } catch {
    return [];
  }
}

function computeRelevance(title: string, snippet: string, baseTags: string[]): number {
  const text = (title + " " + snippet).toLowerCase();
  const keywords = ["portfolio", "allocation", "risk", "hedge", "momentum", "mean reversion", "etf", "bond", "equity", "volatility", "macro", "fed", "inflation"];
  let score = 0.3;
  for (const kw of keywords) if (text.includes(kw)) score += 0.05;
  if (baseTags.includes("research") || baseTags.includes("quant")) score += 0.1;
  return Math.min(1, score);
}

function extractTags(title: string, snippet: string): string[] {
  const text = (title + " " + snippet).toLowerCase();
  const tags: string[] = [];
  if (text.includes("etf") || text.includes("fund")) tags.push("etf");
  if (text.includes("bond") || text.includes("treasury") || text.includes("yield")) tags.push("fixed-income");
  if (text.includes("crypto") || text.includes("bitcoin")) tags.push("crypto");
  if (text.includes("ai") || text.includes("artificial intelligence") || text.includes("machine learning")) tags.push("ai");
  if (text.includes("fed") || text.includes("inflation") || text.includes("interest rate")) tags.push("macro");
  if (text.includes("portfolio") || text.includes("allocation")) tags.push("portfolio");
  return tags;
}

export async function fetchAllResearch(forceRefresh = false): Promise<ResearchItem[]> {
  if (!forceRefresh && cache.items.length > 0 && Date.now() - cache.ts < CACHE_TTL) return cache.items;
  const results = await Promise.allSettled(RESEARCH_FEEDS.map(fetchFeed));
  const items: ResearchItem[] = [];
  for (const r of results) if (r.status === "fulfilled") items.push(...r.value);
  items.sort((a, b) => b.relevanceScore - a.relevanceScore || new Date(b.pubDate).getTime() - new Date(a.pubDate).getTime());
  cache = { items, ts: Date.now() };
  return items;
}

export async function fetchResearchByCategory(category: ResearchItem["category"]): Promise<ResearchItem[]> {
  const all = await fetchAllResearch();
  return all.filter(i => i.category === category);
}

export async function searchResearch(query: string): Promise<ResearchItem[]> {
  const all = await fetchAllResearch();
  const q = query.toLowerCase();
  return all.filter(i =>
    i.title.toLowerCase().includes(q) ||
    i.snippet.toLowerCase().includes(q) ||
    i.tags.some(t => t.includes(q))
  ).slice(0, 50);
}
