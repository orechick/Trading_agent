export type MarketRegion = "US" | "EU" | "IL";

export interface WatchlistItem {
  ticker: string;
  name: string;
  market: MarketRegion;
  addedAt: string;
  notes?: string;
}

export interface VirtualPosition {
  ticker: string;
  name: string;
  market: MarketRegion;
  shares: number;
  avgCostBasis: number;
  currentPrice: number;
  marketValue: number;
  unrealizedPnl: number;
  unrealizedPnlPct: number;
  addedAt: string;
}

export interface VirtualPortfolio {
  id: string;
  name: string;
  createdAt: string;
  positions: VirtualPosition[];
  totalValue: number;
  totalCost: number;
  totalPnl: number;
  totalPnlPct: number;
  dayChange: number;
  dayChangePct: number;
}

export interface PortfolioSnapshot {
  date: string;
  totalValue: number;
  dayReturn: number;
}

export interface PortfolioMetrics {
  totalValue: number;
  totalCost: number;
  totalPnl: number;
  totalPnlPct: number;
  dayChange: number;
  dayChangePct: number;
  sharpeEstimate: number;
  maxDrawdown: number;
}

export interface AllocationEntry {
  ticker: string;
  weight: number;
  value: number;
}

export interface DriftEntry {
  ticker: string;
  currentWeight: number;
  targetWeight: number;
  drift: number;
}

export interface RebalanceOrder {
  ticker: string;
  action: "BUY" | "SELL";
  shares: number;
  notional: number;
}

function uid(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export function createPortfolio(name: string): VirtualPortfolio {
  return {
    id: uid(),
    name,
    createdAt: new Date().toISOString(),
    positions: [],
    totalValue: 0,
    totalCost: 0,
    totalPnl: 0,
    totalPnlPct: 0,
    dayChange: 0,
    dayChangePct: 0,
  };
}

export function addPosition(
  portfolio: VirtualPortfolio,
  ticker: string,
  shares: number,
  costBasis: number,
  name: string,
  market: MarketRegion,
): VirtualPortfolio {
  const existing = portfolio.positions.find((p) => p.ticker === ticker);
  let positions: VirtualPosition[];

  if (existing) {
    const totalShares = existing.shares + shares;
    const totalCost = existing.shares * existing.avgCostBasis + shares * costBasis;
    const newAvg = totalShares > 0 ? totalCost / totalShares : 0;
    const mv = totalShares * existing.currentPrice;
    const cost = totalShares * newAvg;
    positions = portfolio.positions.map((p) =>
      p.ticker === ticker
        ? {
            ...p,
            shares: totalShares,
            avgCostBasis: newAvg,
            marketValue: mv,
            unrealizedPnl: mv - cost,
            unrealizedPnlPct: cost > 0 ? ((mv - cost) / cost) * 100 : 0,
          }
        : p,
    );
  } else {
    const mv = shares * costBasis;
    positions = [
      ...portfolio.positions,
      {
        ticker,
        name,
        market,
        shares,
        avgCostBasis: costBasis,
        currentPrice: costBasis,
        marketValue: mv,
        unrealizedPnl: 0,
        unrealizedPnlPct: 0,
        addedAt: new Date().toISOString(),
      },
    ];
  }

  return recalcTotals({ ...portfolio, positions });
}

export function removePosition(
  portfolio: VirtualPortfolio,
  ticker: string,
): VirtualPortfolio {
  const positions = portfolio.positions.filter((p) => p.ticker !== ticker);
  return recalcTotals({ ...portfolio, positions });
}

export function updatePrices(
  portfolio: VirtualPortfolio,
  prices: Record<string, number>,
): VirtualPortfolio {
  const prevTotal = portfolio.totalValue;
  const positions = portfolio.positions.map((p) => {
    const price = prices[p.ticker] ?? p.currentPrice;
    const mv = p.shares * price;
    const cost = p.shares * p.avgCostBasis;
    return {
      ...p,
      currentPrice: price,
      marketValue: mv,
      unrealizedPnl: mv - cost,
      unrealizedPnlPct: cost > 0 ? ((mv - cost) / cost) * 100 : 0,
    };
  });

  const totalValue = positions.reduce((s, p) => s + p.marketValue, 0);
  const totalCost = positions.reduce((s, p) => s + p.shares * p.avgCostBasis, 0);
  const totalPnl = totalValue - totalCost;
  const totalPnlPct = totalCost > 0 ? (totalPnl / totalCost) * 100 : 0;
  const dayChange = totalValue - prevTotal;
  const dayChangePct = prevTotal > 0 ? (dayChange / prevTotal) * 100 : 0;

  return {
    ...portfolio,
    positions,
    totalValue,
    totalCost,
    totalPnl,
    totalPnlPct,
    dayChange,
    dayChangePct,
  };
}

export function calculatePortfolioMetrics(
  portfolio: VirtualPortfolio,
  snapshots: PortfolioSnapshot[] = [],
): PortfolioMetrics {
  const { totalValue, totalCost, totalPnl, totalPnlPct, dayChange, dayChangePct } = portfolio;

  let sharpeEstimate = 0;
  let maxDrawdown = 0;

  if (snapshots.length >= 2) {
    const returns = snapshots.map((s) => s.dayReturn);
    const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
    const variance = returns.reduce((a, r) => a + (r - mean) ** 2, 0) / returns.length;
    const std = Math.sqrt(variance);
    sharpeEstimate = std > 0 ? (mean / std) * Math.sqrt(252) : 0;

    let peak = snapshots[0].totalValue;
    for (const snap of snapshots) {
      if (snap.totalValue > peak) peak = snap.totalValue;
      const dd = peak > 0 ? ((peak - snap.totalValue) / peak) * 100 : 0;
      if (dd > maxDrawdown) maxDrawdown = dd;
    }
  }

  return { totalValue, totalCost, totalPnl, totalPnlPct, dayChange, dayChangePct, sharpeEstimate, maxDrawdown };
}

export function portfolioToAllocation(portfolio: VirtualPortfolio): AllocationEntry[] {
  const total = portfolio.totalValue;
  if (total <= 0) return [];
  return portfolio.positions
    .map((p) => ({ ticker: p.ticker, weight: p.marketValue / total, value: p.marketValue }))
    .sort((a, b) => b.weight - a.weight);
}

export function compareToRecommended(
  portfolio: VirtualPortfolio,
  recommendedWeights: Record<string, number>,
): DriftEntry[] {
  const allocation = portfolioToAllocation(portfolio);
  const currentMap = new Map(allocation.map((a) => [a.ticker, a.weight]));
  const allTickers = new Set([...currentMap.keys(), ...Object.keys(recommendedWeights)]);
  const entries: DriftEntry[] = [];

  for (const ticker of allTickers) {
    const currentWeight = currentMap.get(ticker) ?? 0;
    const targetWeight = recommendedWeights[ticker] ?? 0;
    entries.push({ ticker, currentWeight, targetWeight, drift: currentWeight - targetWeight });
  }

  return entries.sort((a, b) => Math.abs(b.drift) - Math.abs(a.drift));
}

export function generateRebalanceOrders(
  portfolio: VirtualPortfolio,
  targetWeights: Record<string, number>,
  prices: Record<string, number>,
): RebalanceOrder[] {
  const total = portfolio.totalValue;
  if (total <= 0) return [];

  const posMap = new Map(portfolio.positions.map((p) => [p.ticker, p]));
  const orders: RebalanceOrder[] = [];

  for (const [ticker, target] of Object.entries(targetWeights)) {
    const price = prices[ticker];
    if (!price || price <= 0) continue;

    const targetValue = total * target;
    const currentValue = posMap.get(ticker)?.marketValue ?? 0;
    const diff = targetValue - currentValue;
    const shares = Math.floor(Math.abs(diff) / price);
    if (shares <= 0) continue;

    orders.push({
      ticker,
      action: diff > 0 ? "BUY" : "SELL",
      shares,
      notional: shares * price,
    });
  }

  return orders.sort((a, b) => b.notional - a.notional);
}

function recalcTotals(portfolio: VirtualPortfolio): VirtualPortfolio {
  const totalValue = portfolio.positions.reduce((s, p) => s + p.marketValue, 0);
  const totalCost = portfolio.positions.reduce((s, p) => s + p.shares * p.avgCostBasis, 0);
  const totalPnl = totalValue - totalCost;
  const totalPnlPct = totalCost > 0 ? (totalPnl / totalCost) * 100 : 0;
  return { ...portfolio, totalValue, totalCost, totalPnl, totalPnlPct };
}

export function serializePortfolio(portfolio: VirtualPortfolio): string {
  return JSON.stringify(portfolio);
}

export function deserializePortfolio(json: string): VirtualPortfolio {
  return JSON.parse(json) as VirtualPortfolio;
}
