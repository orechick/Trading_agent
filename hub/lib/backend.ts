/** Read-only client for the Trading Agent backend. All stock logic stays there; the Hub only displays it. */

const base = () => process.env.BACKEND_URL?.replace(/\/$/, "");

async function get<T>(path: string): Promise<T | null> {
  const url = base();
  if (!url) return null;
  try {
    const token = process.env.BACKEND_API_TOKEN;
    const res = await fetch(`${url}${path}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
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
export const tradingSummary = () => get<TradingSummary>("/api/summary");
export const tradingOptimization = async () => {
  const r = await get<TradingOptimization>("/api/optimize/last");
  return r && !r.error ? r : null;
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
