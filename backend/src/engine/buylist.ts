/** Turns a portfolio into whole shares for the money at hand, in the currency each share is bought in. Nothing is ordered here. */
import { q } from "../db.js";
import { latestCloses } from "../data/prices.js";
import { FX_SYMBOL } from "../data/universe.js";
import { getProfile } from "./learning.js";

export interface BuyLine { symbol: string; name: string; currency: "USD" | "ILS"; price: number; shares: number; amount: number; usd: number; target: number; actual: number }
export interface BuyList {
  lines: BuyLine[]; tooExpensive: { symbol: string; price: number; currency: "USD" | "ILS"; slice: number }[]; noPrice: string[];
  /** Currency to exchange first, if one side is short. */
  convert: { from: "ILS" | "USD"; to: "ILS" | "USD"; pay: number; get: number } | null;
  left: { usd: number; ils: number }; invested: number; total: number; fx: number | null;
}
const COSTS = 0.002;   // kept back for commissions and the exchange spread

/** `price` is in dollars for US listings and in shekels (not agorot) for Tel Aviv. */
export function planPurchases(weights: Record<string, number>, info: Record<string, { name: string; currency: "USD" | "ILS"; price: number | null }>, money: { usd: number; ils: number }, fx: number | null): BuyList {
  const total = money.usd + (fx ? money.ils / fx : 0), usable = total * (1 - COSTS), sum = Object.values(weights).reduce((a, b) => a + b, 0) || 1;
  const inUsd = (s: string) => { const x = info[s]; return x?.price == null ? null : x.currency === "USD" ? x.price : fx ? x.price / fx : null; };
  const list = Object.entries(weights).filter(([, w]) => w > 0).map(([symbol, w]) => ({ symbol, px: inUsd(symbol), want: (w / Math.max(1, sum)) * usable, shares: 0 }));
  const buyable = list.filter((x) => x.px != null && x.px > 0) as { symbol: string; px: number; want: number; shares: number }[];
  for (const x of buyable) x.shares = Math.floor(x.want / x.px + 1e-9);
  // what rounding down left over goes to the holdings furthest below their target, as long as one more share brings them closer
  let left = buyable.reduce((a, x) => a + x.want - x.shares * x.px, 0);
  for (;;) {
    const next = buyable.filter((x) => x.px <= left && x.want - x.shares * x.px > x.px / 2).sort((a, b) => b.want - b.shares * b.px - (a.want - a.shares * a.px))[0];
    if (!next) break;
    next.shares++; left -= next.px;
  }
  const lines = buyable.filter((x) => x.shares > 0).map((x): BuyLine => { const i = info[x.symbol]; return { symbol: x.symbol, name: i.name, currency: i.currency, price: i.price!, shares: x.shares, amount: x.shares * i.price!, usd: x.shares * x.px, target: x.want / usable, actual: total > 0 ? (x.shares * x.px) / total : 0 }; }).sort((a, b) => b.usd - a.usd);
  const need = { usd: lines.filter((l) => l.currency === "USD").reduce((a, l) => a + l.amount, 0), ils: lines.filter((l) => l.currency === "ILS").reduce((a, l) => a + l.amount, 0) };
  let convert: BuyList["convert"] = null; const cash = { usd: money.usd - need.usd, ils: money.ils - need.ils };
  if (fx && cash.usd < 0) { const get = -cash.usd; convert = { from: "ILS", to: "USD", pay: get * fx, get }; cash.usd = 0; cash.ils -= get * fx; }
  else if (fx && cash.ils < 0) { const get = -cash.ils; convert = { from: "USD", to: "ILS", pay: get / fx, get }; cash.ils = 0; cash.usd -= get / fx; }
  return { lines, tooExpensive: buyable.filter((x) => !x.shares).map((x) => ({ symbol: x.symbol, price: info[x.symbol].price!, currency: info[x.symbol].currency, slice: info[x.symbol].currency === "USD" ? x.want : x.want * (fx ?? 0) })), noPrice: list.filter((x) => !(x.px != null && x.px > 0)).map((x) => x.symbol),
    convert, left: cash, invested: lines.reduce((a, l) => a + l.usd, 0), total, fx };
}

export async function buyList(weights: Record<string, number>, money?: { usd?: number; ils?: number }): Promise<BuyList & { priceDate: string | null; money: { usd: number; ils: number } }> {
  const symbols = Object.keys(weights), cap = (await getProfile()).capital, have = { usd: money?.usd ?? cap.usd, ils: money?.ils ?? cap.ils };
  const closes = await latestCloses([...symbols, FX_SYMBOL]), assets = await q<{ symbol: string; name: string; currency: string }>(`SELECT symbol, name, currency FROM assets WHERE symbol = ANY($1)`, [symbols]);
  const info = Object.fromEntries(assets.map((a) => { const il = a.currency === "ILA", c = closes[a.symbol]?.close ?? null; return [a.symbol, { name: a.name, currency: il ? "ILS" as const : "USD" as const, price: c == null ? null : il ? c / 100 : c }]; }));
  const dates = symbols.map((s) => closes[s]?.date).filter(Boolean).sort();
  return { ...planPurchases(weights, info, have, closes[FX_SYMBOL]?.close ?? null), priceDate: dates[0] ?? null, money: have };
}
