/**
 * The analyst log fills itself. Every night the app reads the rating changes that Yahoo Finance publishes for the stocks
 * in the tracked portfolios and in the latest picks, and logs each one with the first close after it came out.
 * Nothing is guessed: where Yahoo has no analyst data, such as for Tel Aviv listings and funds, the page says so.
 */
import { q, q1, getSetting, setSetting } from "../db.js";
import { addDays, today } from "../data/prices.js";
import { analystRatings, type RawRating } from "../data/yfinance.js";
import { firstClose } from "./ideas.js";
import { trackedSymbols } from "./valuation.js";

export type Rating = "buy" | "hold" | "sell";
export const FEED_DAYS = 30;
export interface FeedStatus { at: string; ok: boolean; asked: number; covered: number; none: string[]; failed: number; added: number; newest?: string; error?: string }
type Source = typeof analystRatings;

const WORDS: [Rating, RegExp][] = [
  ["buy", /\babove average\b/i],
  ["sell", /\b(sell|underperform(er)?|underweight|reduce|negative|below average|trim|avoid)\b/i],
  ["hold", /\b(hold|neutral|equal[- ]?weight|market perform(er)?|sector perform(er)?|peer perform(er)?|in[- ]?line|sector weight|market weight|perform|mixed|fair value|average|core)\b/i],
  ["buy", /\b(buy|outperform(er)?|overweight|positive|accumulate|add|top pick|conviction)\b/i],
];
/** The firm's own word as buy, hold or sell. A word that is not known is not guessed. */
export function ratingOf(grade: string): Rating | null {
  return WORDS.find(([, re]) => re.test(grade))?.[0] ?? null;
}
const ACTION: Record<string, string> = { init: "new", up: "up", down: "down", main: "same", reit: "same" };

/** A rating published after the US close can first be acted on at the next one. */
export const entryFrom = (at: string) => (Number(at.slice(11, 13)) >= 21 ? addDays(at.slice(0, 10), 1) : at.slice(0, 10));

const ALIAS: Record<string, string[]> = { "b of a securities": ["bank of america", "bofa"], citigroup: ["citi"], "jp morgan": ["jpmorgan", "jp morgan"], "wells fargo": ["wells fargo"], "ubs": ["ubs"], "keybanc": ["keybanc"] };
/** A stored headline from the same days that names the firm, so the link leads to the story and not only to the ticker's page. */
export function headlineFor(firm: string, day: string, news: { title: string; url: string | null; day: string }[]): string | null {
  const names = ALIAS[firm.toLowerCase()] ?? [firm.toLowerCase()];
  return news.find((n) => n.url && n.day >= addDays(day, -1) && n.day <= addDays(day, 3) && names.some((x) => n.title.toLowerCase().includes(x)))?.url ?? null;
}
const pageOf = (symbol: string) => `https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}/analysis/`;

/** US-listed stocks in the tracked portfolios and in the picks and backtests of the last week. */
async function watched(): Promise<{ symbols: string[]; noFeed: string[] }> {
  const recent = await q<{ symbol: string }>(`SELECT DISTINCT jsonb_object_keys(weights) AS symbol FROM portfolio_targets WHERE created_at > now() - interval '7 days'`);
  const all = [...new Set([...(await trackedSymbols()), ...recent.map((r) => r.symbol)])];
  const stocks = (await q<{ symbol: string; market: string }>(`SELECT symbol, market FROM assets WHERE symbol = ANY($1) AND kind = 'stock' ORDER BY symbol`, [all]));
  return { symbols: stocks.filter((s) => s.market === "US").map((s) => s.symbol).slice(0, 150), noFeed: stocks.filter((s) => s.market !== "US").map((s) => s.symbol) };
}

export async function logRatings(source: Source = analystRatings): Promise<FeedStatus> {
  const { symbols, noFeed } = await watched(), since = addDays(today(), -FEED_DAYS);
  const status: FeedStatus = { at: new Date().toISOString(), ok: true, asked: symbols.length, covered: 0, none: noFeed, failed: 0, added: 0 };
  try {
    const got = symbols.length ? await source(symbols, since) : { data: {}, none: [], failed: {} };
    status.none = [...noFeed, ...got.none].sort(); status.failed = Object.keys(got.failed).length; status.covered = Object.keys(got.data).length;
    status.newest = got.newest; if (!Object.values(got.data).some((x) => x.length)) console.log("[analysts] nothing recent from Yahoo", JSON.stringify({ newest: got.newest, rows: got.rows, sample: got.sample, failed: Object.entries(got.failed).slice(0, 2) }));
    if (symbols.length && !status.covered) { status.ok = false; status.error = Object.values(got.failed)[0] ?? "Yahoo returned nothing"; }
    const news = await q<{ symbol: string; title: string; url: string | null; day: string }>(`SELECT symbol, title, url, published::date::text AS day FROM signals WHERE source = 'news' AND symbol = ANY($1) AND published >= $2::date`, [symbols, addDays(since, -1)]);
    for (const [symbol, rows] of Object.entries(got.data)) for (const x of rows) if (await store(symbol, x, news.filter((n) => n.symbol === symbol))) status.added++;
  } catch (e) { status.ok = false; status.error = (e instanceof Error ? e.message : String(e)).slice(0, 200); }
  await setSetting("analyst_feed", status);
  return status;
}

async function store(symbol: string, x: RawRating, news: { title: string; url: string | null; day: string }[]): Promise<boolean> {
  const day = x.at.slice(0, 10), from = entryFrom(x.at); if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > today()) return false;
  // once per firm, stock and day; one that was removed by hand stays removed
  if (await q1(`SELECT 1 FROM analyst_picks WHERE symbol = $1 AND recommended_on = $2 AND lower(coalesce(firm, '')) = lower($3)`, [symbol, day, x.firm])) return false;
  const e = await firstClose(symbol, from);
  return (await q(`INSERT INTO analyst_picks (symbol, firm, url, recommended_on, entry_from, entry_date, entry_price, auto, rating, grade, action, target, target_before) VALUES ($1,$2,$3,$4,$5,$6,$7,TRUE,$8,$9,$10,$11,$12) ON CONFLICT DO NOTHING RETURNING id`,
    [symbol, x.firm.slice(0, 80), headlineFor(x.firm, day, news) ?? pageOf(symbol), day, from, e?.date ?? null, e?.close ?? null, ratingOf(x.to), x.to.slice(0, 40) || null, ACTION[x.action] ?? "same", x.target, x.before])).length > 0;
}

export const feedStatus = () => getSetting<FeedStatus | null>("analyst_feed", null);
let busy: Promise<FeedStatus> | null = null;
/** One run at a time, whoever asks. */
export const refreshRatings = () => (busy ??= logRatings().finally(() => { busy = null; }));
