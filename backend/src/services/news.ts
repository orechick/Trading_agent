import Parser from "rss-parser";

export interface NewsItem {
  title: string;
  link: string;
  source: string;
  pubDate: string;
  snippet: string;
  category: "us" | "il" | "global" | "macro";
}

const parser = new Parser({ timeout: 8000 });

const FEEDS: { url: string; source: string; category: NewsItem["category"] }[] = [
  { url: "https://feeds.finance.yahoo.com/rss/2.0/headline?s=^GSPC&region=US&lang=en-US", source: "Yahoo Finance", category: "us" },
  { url: "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114", source: "CNBC", category: "us" },
  { url: "https://feeds.marketwatch.com/marketwatch/topstories/", source: "MarketWatch", category: "global" },
  { url: "https://feeds.finance.yahoo.com/rss/2.0/headline?s=^TA125.TA&region=US&lang=en-US", source: "Yahoo IL", category: "il" },
];

let cache: { items: NewsItem[]; ts: number } = { items: [], ts: 0 };
const CACHE_TTL = 15 * 60 * 1000;

async function fetchFeed(feed: typeof FEEDS[number]): Promise<NewsItem[]> {
  try {
    const result = await parser.parseURL(feed.url);
    return (result.items ?? []).slice(0, 10).map((item) => ({
      title: item.title ?? "Untitled",
      link: item.link ?? "",
      source: feed.source,
      pubDate: item.pubDate ?? new Date().toISOString(),
      snippet: (item.contentSnippet ?? item.content ?? "").slice(0, 200),
      category: feed.category,
    }));
  } catch {
    return [];
  }
}

export async function fetchAllNews(forceRefresh = false): Promise<NewsItem[]> {
  if (!forceRefresh && cache.items.length > 0 && Date.now() - cache.ts < CACHE_TTL)
    return cache.items;

  const results = await Promise.allSettled(FEEDS.map(fetchFeed));
  const items: NewsItem[] = [];
  for (const r of results) {
    if (r.status === "fulfilled") items.push(...r.value);
  }

  items.sort((a, b) => new Date(b.pubDate).getTime() - new Date(a.pubDate).getTime());
  cache = { items, ts: Date.now() };
  return items;
}

export async function fetchNewsByCategory(category: NewsItem["category"]): Promise<NewsItem[]> {
  const all = await fetchAllNews();
  return all.filter((n) => n.category === category);
}
