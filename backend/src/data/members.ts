/**
 * Which stocks belong to the S&P 500 and the Nasdaq-100, and since when. A backtest may only buy a stock on days it
 * was in one of them, so it cannot profit from knowing who would join later. Companies that left are kept for the
 * days they were in, as far as Yahoo still has their prices.
 */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { getSetting, q, setSetting } from "../db.js";
import { python, python3 } from "./yfinance.js";
import { DEFAULT_UNIVERSE, loadSectors, VIEW_FUNDS } from "./universe.js";

type Row = [symbol: string, start: string, end: string | null];
interface IndexReply { rows?: Row[]; names?: Record<string, [string, string | null]>; error?: string }
type Reply = Record<"sp500" | "ndx", IndexReply>;
const SIZE = { sp500: [490, 515], ndx: [95, 110] } as const, DAY = 86400000;
/** Members that left before this day never matter: no strategy decides anything earlier. */
const PAST_FROM = "2016-06-01";
/** Tickers that now belong to another company with a price history reaching back into the old one's membership. */
const REUSED = ["BBBY"];

const fetchMembers = (): Promise<Reply> => python3<Reply>(fileURLToPath(new URL("./index_members.py", import.meta.url)), null);

export interface MemberStatus { at: string; checked: string; current: Record<string, number>; added: string[]; left: string[]; errors: Record<string, string> }
export const memberStatus = () => getSetting<MemberStatus | null>("index_members", null);

/** Read both lists again and store them. A list with an unlikely size is refused, so a broken page cannot empty the universe. */
export async function refreshMembers(load: () => Promise<Reply> = fetchMembers, now = new Date()): Promise<MemberStatus> {
  const reply = await load(), before = await memberStatus(), errors: Record<string, string> = {}, current: Record<string, number> = { ...(before?.current ?? {}) };
  const was = new Set((await q<{ symbol: string }>(`SELECT DISTINCT symbol FROM index_members WHERE end_date IS NULL`)).map((r) => r.symbol)), names: Record<string, [string, string | null]> = {};
  for (const id of ["ndx", "sp500"] as const) {
    const r = reply[id], rows = r?.rows ?? [], n = new Set(rows.filter((x) => !x[2]).map((x) => x[0])).size;
    if (r?.error || n < SIZE[id][0] || n > SIZE[id][1]) { errors[id] = r?.error ?? `unexpected size: ${n} companies`; continue; }
    const list = JSON.stringify(rows.map(([symbol, start_date, end_date]) => ({ symbol, start_date, end_date })));
    await q(`INSERT INTO index_members (index_id, symbol, start_date, end_date) SELECT DISTINCT ON (symbol, start_date) $1, symbol, start_date, end_date FROM jsonb_to_recordset($2::jsonb) AS t(symbol text, start_date date, end_date date) ORDER BY symbol, start_date, end_date DESC NULLS FIRST
             ON CONFLICT (index_id, symbol, start_date) DO UPDATE SET end_date = EXCLUDED.end_date`, [id, list]);
    await q(`DELETE FROM index_members m WHERE index_id = $1 AND NOT EXISTS (SELECT 1 FROM jsonb_to_recordset($2::jsonb) AS t(symbol text, start_date date) WHERE t.symbol = m.symbol AND t.start_date = m.start_date)`, [id, list]);
    current[id] = n; Object.assign(names, r.names);
  }
  const all = await q<{ symbol: string; open: boolean; last: string | null }>(`SELECT symbol, bool_or(end_date IS NULL) AS open, max(end_date)::text AS last FROM index_members GROUP BY symbol`);
  const want = all.filter((r) => names[r.symbol] && !REUSED.includes(r.symbol) && (r.open || (r.last ?? "") >= PAST_FROM));
  await q(`INSERT INTO assets (symbol, name, market, kind, asset_class, currency, sector, role)
           SELECT symbol, name, 'US', 'stock', CASE WHEN sector = 'Real Estate' THEN 'reit' ELSE 'equity' END, 'USD', sector, role FROM jsonb_to_recordset($1::jsonb) AS t(symbol text, name text, sector text, role text)
           ON CONFLICT (symbol) DO UPDATE SET sector = coalesce(EXCLUDED.sector, assets.sector), role = EXCLUDED.role, active = assets.active OR (EXCLUDED.role = 'pick' AND assets.role <> 'pick')`,
    [JSON.stringify(want.map((r) => ({ symbol: r.symbol, name: names[r.symbol][0], sector: names[r.symbol][1], role: r.open ? "pick" : "past" })))]);
  await loadSectors();
  const open = new Set(all.filter((r) => r.open).map((r) => r.symbol)), at = now.toISOString(), ok = Object.keys(errors).length < 2;
  const status: MemberStatus = { at: ok ? at : before?.at ?? at, checked: at, current, errors, added: was.size ? [...open].filter((s) => !was.has(s)) : [], left: was.size ? [...was].filter((s) => !open.has(s)) : [] };
  await setSetting("index_members", status);
  return status;
}

/** Once a month, and sooner after a failed attempt. */
export async function membersDue(now = new Date()): Promise<boolean> {
  if (!existsSync(python())) return false;
  const s = await memberStatus(); if (!s) return true;
  return now.getTime() - Date.parse(s.at) > 30 * DAY && now.getTime() - Date.parse(s.checked) > DAY || (Object.keys(s.errors).length > 0 && now.getTime() - Date.parse(s.checked) > DAY);
}

/**
 * Tidy up after prices were loaded. A former member without any price is switched off. One that still trades under a
 * second ticker (Marsh was MMC and is MRSH) would count twice, so the old ticker goes. Stocks this app once listed
 * that were in neither index stay visible in Market, but are not picked.
 */
export async function tidyMembers(): Promise<{ noPrice: string[]; twins: string[]; viewOnly: string[] }> {
  const off = async (sql: string, p: unknown[] = []) => (await q<{ symbol: string }>(sql, p)).map((r) => r.symbol).sort();
  const noPrice = await off(`UPDATE assets a SET active = FALSE WHERE role = 'past' AND active AND NOT EXISTS (SELECT 1 FROM price_blocks b WHERE b.symbol = a.symbol) AND EXISTS (SELECT 1 FROM price_fetch_log l WHERE l.symbol = a.symbol AND NOT l.ok) RETURNING symbol`);
  const twins = await off(
    `WITH r AS (SELECT p.symbol, p.date, p.close / lag(p.close) OVER (PARTITION BY p.symbol ORDER BY p.date) AS x, a.role FROM prices p JOIN assets a USING (symbol) WHERE a.kind = 'stock' AND a.market = 'US' AND a.active AND p.date > current_date - 60),
     same AS (SELECT o.symbol FROM r o JOIN r n ON n.date = o.date AND n.role = 'pick' AND abs(n.x - o.x) < 1e-5 WHERE o.role = 'past' AND o.x IS NOT NULL AND o.x <> 1 GROUP BY o.symbol, n.symbol HAVING count(*) >= 15)
     UPDATE assets SET active = FALSE WHERE symbol IN (SELECT symbol FROM same) RETURNING symbol`);
  const seeded = DEFAULT_UNIVERSE.filter((a) => a.market === "US" && a.kind === "stock").map((a) => a.symbol);
  const viewOnly = await off(`UPDATE assets a SET active = FALSE, role = 'view' WHERE symbol = ANY($1) AND role = 'pick' AND (SELECT count(DISTINCT index_id) FROM index_members WHERE end_date IS NULL) = 2 AND NOT EXISTS (SELECT 1 FROM index_members m WHERE m.symbol = a.symbol) RETURNING symbol`, [seeded]);
  return { noPrice, twins, viewOnly };
}

/** Membership as [first day, day it left) per symbol. */
export async function memberDays(symbols: string[]): Promise<Record<string, [string, string | null][]>> {
  const out: Record<string, [string, string | null][]> = {};
  for (const r of await q<{ symbol: string; s: string; e: string | null }>(`SELECT symbol, start_date::text AS s, end_date::text AS e FROM index_members WHERE symbol = ANY($1)`, [symbols])) (out[r.symbol] ??= []).push([r.s, r.e]);
  return out;
}
export const isViewFund = (s: string) => VIEW_FUNDS.some((f) => f.symbol === s);
