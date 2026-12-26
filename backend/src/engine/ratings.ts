/**
 * The analyst log fills itself from two free sources. Every night the app reads the rating changes that Yahoo Finance
 * publishes for the US stocks in the tracked portfolios and in the latest picks, and the analyst headlines it has just
 * collected for every stock. Each one is logged with the first close after it came out. Yahoo's list can lag by weeks,
 * so the page shows the date of its latest rating. Nothing is guessed.
 */
import { q, q1, getSetting, setSetting } from "../db.js";
import { addDays, today } from "../data/prices.js";
import { analystRatings, type RawRating } from "../data/yfinance.js";
import { firstClose } from "./ideas.js";
import { trackedSymbols } from "./valuation.js";
import { firmName, firmsIn, ratingOf, readHeadline } from "./headlines.js";

export const FEED_DAYS = 90;
export interface FeedStatus { at: string; ok: boolean; asked: number; covered: number; none: string[]; failed: number; added: number; fromNews: number; newest?: string; error?: string }
type Source = typeof analystRatings;
const ACTION: Record<string, string> = { init: "new", up: "up", down: "down", main: "same", reit: "same" };

/** A rating published after the US close can first be acted on at the next one. */
export const entryFrom = (at: string) => (Number(at.slice(11, 13)) >= 21 ? addDays(at.slice(0, 10), 1) : at.slice(0, 10));

/** A stored headline from the same days that names the firm, so the link leads to the story and not only to the ticker's page. */
export function headlineFor(firm: string, day: string, news: { title: string; url: string | null; day: string }[]): string | null {
  return news.find((n) => n.url && n.day >= addDays(day, -1) && n.day <= addDays(day, 3) && firmsIn(n.title).includes(firm))?.url ?? null;
}
const pageOf = (symbol: string) => `https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}/analysis/`;

/** US-listed stocks in the tracked portfolios and in the picks and backtests of the last week. */
async function watched(): Promise<{ symbols: string[]; noFeed: string[] }> {
  const recent = await q<{ symbol: string }>(`SELECT DISTINCT jsonb_object_keys(weights) AS symbol FROM portfolio_targets WHERE created_at > now() - interval '7 days'`);
  const all = [...new Set([...(await trackedSymbols()), ...recent.map((r) => r.symbol)])];
  const stocks = (await q<{ symbol: string; market: string }>(`SELECT symbol, market FROM assets WHERE symbol = ANY($1) AND kind = 'stock' ORDER BY symbol`, [all]));
  return { symbols: stocks.filter((s) => s.market === "US").map((s) => s.symbol).slice(0, 150), noFeed: stocks.filter((s) => s.market !== "US").map((s) => s.symbol) };
}

interface NewsRow { symbol: string; name: string; title: string; url: string | null; day: string; at: string }
export async function logRatings(source: Source = analystRatings): Promise<FeedStatus> {
  const { symbols, noFeed } = await watched(), since = addDays(today(), -FEED_DAYS);
  const status: FeedStatus = { at: new Date().toISOString(), ok: true, asked: symbols.length, covered: 0, none: noFeed, failed: 0, added: 0, fromNews: 0 };
  const news = await q<NewsRow>(`SELECT s.symbol, a.name, s.title, s.url, (s.published AT TIME ZONE 'UTC')::date::text AS day, to_char(s.published AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS') AS at
    FROM signals s JOIN assets a USING (symbol) WHERE s.source = 'news' AND a.kind = 'stock' AND s.published >= $1::date ORDER BY s.published`, [since]);
  try {
    const got = symbols.length ? await source(symbols, since) : { data: {}, none: [], failed: {} };
    status.none = [...noFeed, ...got.none].sort(); status.failed = Object.keys(got.failed).length; status.covered = Object.keys(got.data).length; status.newest = got.newest?.slice(0, 10);
    if (symbols.length && !status.covered) { status.ok = false; status.error = Object.values(got.failed)[0] ?? "Yahoo returned nothing"; }
    for (const [symbol, rows] of Object.entries(got.data)) for (const x of [...rows].sort((a, b) => a.at.localeCompare(b.at))) {
      const firm = firmName(x.firm), url = headlineFor(firm, x.at.slice(0, 10), news.filter((n) => n.symbol === symbol)) ?? pageOf(symbol);
      if (await store({ symbol, at: x.at, firm, url, rating: ratingOf(x.to), grade: x.to || null, action: ACTION[x.action] ?? "same", target: x.target, before: x.before, note: null })) status.added++;
    }
  } catch (e) { status.ok = false; status.error = (e instanceof Error ? e.message : String(e)).slice(0, 200); }
  // the headlines do not depend on Yahoo, so they are read even when it fails
  for (const n of news) { const h = readHeadline(n.title, n.symbol, n.name); if (h && n.url && await store({ ...h, symbol: n.symbol, at: n.at, url: n.url, note: n.title.slice(0, 300) })) { status.added++; status.fromNews++; } }
  await setSetting("analyst_feed", status);
  return status;
}

interface Entry { symbol: string; at: string; firm: string; url: string; rating: string | null; grade: string | null; action: string; target: number | null; before: number | null; note: string | null }
async function store(x: Entry): Promise<boolean> {
  const day = x.at.slice(0, 10), from = entryFrom(x.at); if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > today()) return false;
  // one opinion per firm and stock within three days, whichever source had it first; one that was removed by hand stays removed
  if (await q1(`SELECT 1 FROM analyst_picks WHERE symbol = $1 AND recommended_on BETWEEN $2::date - 3 AND $2::date + 3 AND lower(coalesce(firm, '')) = lower($3)`, [x.symbol, day, x.firm])) return false;
  const e = await firstClose(x.symbol, from);
  return (await q(`INSERT INTO analyst_picks (symbol, firm, url, recommended_on, entry_from, entry_date, entry_price, auto, rating, grade, action, target, target_before, note) VALUES ($1,$2,$3,$4,$5,$6,$7,TRUE,$8,$9,$10,$11,$12,$13) ON CONFLICT DO NOTHING RETURNING id`,
    [x.symbol, x.firm.slice(0, 80), x.url, day, from, e?.date ?? null, e?.close ?? null, x.rating, x.grade?.slice(0, 40) ?? null, x.action, x.target, x.before, x.note])).length > 0;
}

export const feedStatus = () => getSetting<FeedStatus | null>("analyst_feed", null);
let busy: Promise<FeedStatus> | null = null;
/** One run at a time, whoever asks. */
export const refreshRatings = () => (busy ??= logRatings().finally(() => { busy = null; }));
