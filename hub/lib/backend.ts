/** Read-only client for the Trading Agent backend. All stock logic stays there; the Hub only displays it. */

import { today } from "./format";

const base = () => process.env.BACKEND_URL?.replace(/\/$/, "");

async function get<T>(path: string, timeoutMs = 8000): Promise<T | null> {
  const url = base();
  if (!url) return null;
  try {
    const token = process.env.BACKEND_API_TOKEN;
    const res = await fetch(`${url}${path}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
      headers: token ? { "x-api-key": token } : undefined,
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export interface TradingSummary {
  sentiment: "bullish" | "bearish" | "neutral";
  triggeredCount: number;
  buySignals: string[];
  sellSignals: string[];
  recommendation: string;
  ts: number;
}

export interface TradingAllocation {
  ticker: string;
  name: string;
  market: "US" | "IL";
  weight: number;
  rationale: string;
}

export interface TradingOptimization {
  id: string;
  riskLevel: number;
  horizon: string;
  totalCapital: number;
  consensus: TradingAllocation[];
  allocations: TradingAllocation[];
  metrics: { expectedReturn: number; expectedVol?: number; sharpe?: number };
  ts: number;
  error?: string;
}

export interface IbkrPositions {
  live: boolean;
  positions: { ticker?: string; contractDesc?: string; position?: number; mktValue?: number; currency?: string }[];
  ledger: Record<string, { cashbalance?: number; netliquidationvalue?: number; currency?: string }> | null;
}

export const tradingConfigured = () => Boolean(base());
/** Computed on demand over there and often slow, so pages wait for it only briefly. */
export const tradingSummary = () => get<TradingSummary>("/api/summary", 2500);
/** Whether the Trading Agent answers and accepts our key, from an endpoint that is quick. */
export const tradingAlive = async () => (await get<object>("/api/target/active", 5000)) !== null;
interface TargetHolding { symbol: string; name: string; market?: string; weight: number; assetClass?: string; kind?: string }
interface TargetPeriod { cagr?: number; vol?: number; sharpe?: number }
interface TradingTarget {
  empty?: boolean; id: number; status: string; riskLevel: number; horizonDays: number; capitalUsd: number; strategyKey: string;
  explain?: { strategy?: { name?: string } };
  createdAt: string; metrics?: { test?: TargetPeriod; validation?: TargetPeriod; full?: TargetPeriod }; holdings: TargetHolding[];
}

/** The engine's current portfolio target (active one first, else the newest proposal), in the Hub's allocation shape. */
export const tradingOptimization = async (): Promise<TradingOptimization | null> => {
  let t = await get<TradingTarget>("/api/target/active");
  if (!t || t.empty) t = await get<TradingTarget>("/api/target/latest");
  if (!t || t.empty || !Array.isArray(t.holdings)) return null;
  const m = t.metrics?.test ?? t.metrics?.full ?? {};
  const allocations: TradingAllocation[] = t.holdings.map((h) => ({
    ticker: h.symbol,
    name: h.name,
    market: h.market === "IL" || h.market === "TASE" ? "IL" : "US",
    weight: h.weight,
    rationale: [h.assetClass, h.kind].filter(Boolean).join(" · "),
  }));
  return {
    id: String(t.id),
    riskLevel: t.riskLevel,
    horizon: `${t.horizonDays} ימים · ${t.status === "active" ? "פעיל" : "הצעה"} · ${t.explain?.strategy?.name || (t.strategyKey.length > 40 ? t.strategyKey.split("(")[0] : t.strategyKey)}`,
    totalCapital: t.capitalUsd,
    consensus: allocations,
    allocations,
    metrics: { expectedReturn: m.cagr ?? 0, expectedVol: m.vol, sharpe: m.sharpe },
    ts: new Date(t.createdAt).getTime(),
  };
};

export async function ibkrAccount(): Promise<{ live: boolean; accountId: string; netLiquidation: number; currency: string } | null> {
  const accounts = await get<{ live: boolean; accounts: { accountId: string; currency: string }[] }>("/api/ibkr/accounts");
  const account = accounts?.accounts[0];
  if (!accounts || !account) return null;
  const pos = await get<IbkrPositions>(`/api/ibkr/positions?accountId=${encodeURIComponent(account.accountId)}`);
  const ledger = pos?.ledger?.BASE ?? pos?.ledger?.[account.currency] ?? Object.values(pos?.ledger ?? {})[0];
  if (!ledger?.netliquidationvalue) return null;
  return {
    live: accounts.live,
    accountId: account.accountId,
    netLiquidation: Number(ledger.netliquidationvalue),
    currency: ledger.currency ?? account.currency,
  };
}

/** USD→ILS for valuing foreign-currency accounts. Falls back to the last rate the user saved. */
export async function usdIls(): Promise<number | null> {
  const r = await get<{ quotes?: Record<string, { price: number; source: string }> }>(
    "/api/market-data?tickers=USDILS=X",
  );
  const quote = r?.quotes?.["USDILS=X"];
  // The backend substitutes a hard-coded price when its data source is down; never value money with that.
  if (!quote || quote.source === "fallback") return null;
  return quote.price > 1 && quote.price < 10 ? quote.price : null;
}

/** Latest share price in dollars from the Trading Agent, with the day it is from. */
export async function sharePrice(symbol: string): Promise<{ price: number; asOf: string } | null> {
  const r = await get<{ price?: number; asOf?: string }>(`/api/quote/${encodeURIComponent(symbol)}`, 25_000);
  if (!r?.price || !(r.price > 0)) return null;
  // Only a stored close carries its date; a live quote is from now.
  if (!r.asOf) return { price: r.price, asOf: today() };
  const day = r.asOf.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? { price: r.price, asOf: day } : null;
}
