import type { RiskTier, PortfolioPlan, Position, TradeOrder } from "./types";
import { RISK_TIERS, COMMISSIONS } from "./config";

export function getTargetAllocation(riskTier: RiskTier): Record<string, number> {
  const tier = RISK_TIERS[riskTier];
  const result: Record<string, number> = {};
  for (const [key, weight] of Object.entries(tier.allocation)) {
    if (weight > 0) {
      result[key] = weight;
    }
  }
  return result;
}

function estimateCommission(shares: number, price: number): number {
  const cost = shares * COMMISSIONS.perShare;
  const maxCost = shares * price * COMMISSIONS.maxPct;
  return Math.min(Math.max(cost, COMMISSIONS.min), maxCost);
}

export function buildPortfolioPlan(
  riskTier: RiskTier,
  totalCapital: number,
  prices: Record<string, number>,
): PortfolioPlan {
  const tier = RISK_TIERS[riskTier];
  const weights = getTargetAllocation(riskTier);
  const positions: Record<string, Position> = {};
  let invested = 0;

  for (const [ticker, weight] of Object.entries(weights)) {
    if (ticker === "CASH") continue;
    const price = prices[ticker];
    if (!price || price <= 0) continue;
    const targetUsd = totalCapital * weight;
    const shares = Math.floor(targetUsd / price);
    const marketValue = shares * price;
    invested += marketValue;
    positions[ticker] = {
      ticker,
      shares,
      price,
      marketValue,
      targetWeight: weight,
      actualWeight: 0,
    };
  }

  const targetCashUsd = totalCapital * (weights["CASH"] ?? 0);
  let excessCash = totalCapital - invested - targetCashUsd;

  if (excessCash > 0) {
    const candidates = Object.values(positions).sort((a, b) => a.price - b.price);
    for (const pos of candidates) {
      const extra = Math.floor(excessCash / pos.price);
      if (extra > 0) {
        pos.shares += extra;
        const added = extra * pos.price;
        pos.marketValue += added;
        invested += added;
        excessCash -= added;
      }
    }
  }

  const cashRemaining = totalCapital - invested;
  for (const pos of Object.values(positions)) {
    pos.actualWeight = pos.marketValue / totalCapital;
  }
  positions["CASH"] = {
    ticker: "CASH",
    shares: 0,
    price: 1,
    marketValue: cashRemaining,
    targetWeight: weights["CASH"] ?? 0,
    actualWeight: cashRemaining / totalCapital,
  };

  const orders = generateTradeOrders({ positions } as PortfolioPlan);
  const totalCommission = orders.reduce((s, o) => s + o.commission, 0);

  return {
    riskTier,
    description: tier.description,
    targetVolPct: tier.targetVol * 100,
    maxLeverage: tier.maxLeverage,
    totalCapitalUsd: totalCapital,
    totalCommissionUsd: totalCommission,
    positions,
    orders,
  };
}

export function generateTradeOrders(plan: PortfolioPlan): TradeOrder[] {
  const orders: TradeOrder[] = [];
  for (const [ticker, pos] of Object.entries(plan.positions)) {
    if (ticker === "CASH" || pos.shares === 0) continue;
    const commission = estimateCommission(pos.shares, pos.price);
    orders.push({
      ticker,
      action: "BUY",
      shares: pos.shares,
      price: pos.price,
      notional: pos.marketValue,
      commission,
      reason: "Initial allocation",
      ibkrCommand: `BUY ${pos.shares} ${ticker} MKT`,
    });
  }
  orders.sort((a, b) => b.notional - a.notional);
  return orders;
}
