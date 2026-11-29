import type { RiskTier } from "./types";
import type { TlvPosition, TlvPortfolioPlan } from "./types";
import { TLV_ALLOCATIONS, getTlvTickerInfo, TASE_COMMISSIONS } from "./tlv-config";

export function buildTlvPortfolioPlan(
  riskTier: RiskTier,
  totalCapitalIls: number,
  prices: Record<string, number>,
): TlvPortfolioPlan {
  const weights = TLV_ALLOCATIONS[riskTier];
  const positions: Record<string, TlvPosition> = {};
  let invested = 0;

  for (const [ticker, weight] of Object.entries(weights)) {
    if (ticker === "CASH_ILS") continue;
    const price = prices[ticker];
    if (!price || price <= 0) continue;
    const targetIls = totalCapitalIls * weight;
    const shares = Math.floor(targetIls / price);
    const marketValue = shares * price;
    invested += marketValue;

    const info = getTlvTickerInfo(ticker);
    let assetType: TlvPosition["assetType"] = "stock";
    if (info.type === "hedged") assetType = "hedged_etf";
    else if (info.type === "index") assetType = "index_etf";
    else if (info.type === "bonds") assetType = "bond_etf";

    positions[ticker] = {
      ticker,
      name: info.name,
      market: "TASE",
      currency: "ILS",
      assetType,
      shares,
      priceIls: price,
      marketValueIls: marketValue,
      targetWeight: weight,
      actualWeight: 0,
    };
  }

  // Distribute remainder to cheapest positions
  const cashTarget = totalCapitalIls * (weights["CASH_ILS"] ?? 0);
  let excess = totalCapitalIls - invested - cashTarget;
  if (excess > 0) {
    const candidates = Object.values(positions).sort((a, b) => a.priceIls - b.priceIls);
    for (const pos of candidates) {
      const extra = Math.floor(excess / pos.priceIls);
      if (extra > 0) {
        pos.shares += extra;
        const added = extra * pos.priceIls;
        pos.marketValueIls += added;
        invested += added;
        excess -= added;
      }
    }
  }

  for (const pos of Object.values(positions)) {
    pos.actualWeight = pos.marketValueIls / totalCapitalIls;
  }

  // Add cash position
  const cashRemaining = totalCapitalIls - invested;
  positions["CASH_ILS"] = {
    ticker: "CASH_ILS",
    name: "ILS Cash",
    market: "TASE",
    currency: "ILS",
    assetType: "bond_etf",
    shares: 0,
    priceIls: 1,
    marketValueIls: cashRemaining,
    targetWeight: weights["CASH_ILS"] ?? 0,
    actualWeight: cashRemaining / totalCapitalIls,
  };

  const hedgedExposure = Object.values(positions)
    .filter(p => p.assetType === "hedged_etf")
    .reduce((s, p) => s + p.actualWeight, 0);
  const localExposure = Object.values(positions)
    .filter(p => p.assetType === "index_etf" || p.assetType === "stock" || p.assetType === "sector_etf")
    .reduce((s, p) => s + p.actualWeight, 0);
  const bondExposure = Object.values(positions)
    .filter(p => p.assetType === "bond_etf" && p.ticker !== "CASH_ILS")
    .reduce((s, p) => s + p.actualWeight, 0);

  return {
    riskTier,
    totalCapitalIls,
    positions,
    hedgedUsExposurePct: Math.round(hedgedExposure * 10000) / 100,
    localExposurePct: Math.round(localExposure * 10000) / 100,
    bondExposurePct: Math.round(bondExposure * 10000) / 100,
  };
}

export function generateTlvTradeOrders(plan: TlvPortfolioPlan): {
  ticker: string;
  name: string;
  action: "BUY" | "SELL";
  shares: number;
  priceIls: number;
  notionalIls: number;
  commissionIls: number;
}[] {
  const orders: { ticker: string; name: string; action: "BUY" | "SELL"; shares: number; priceIls: number; notionalIls: number; commissionIls: number }[] = [];
  for (const [ticker, pos] of Object.entries(plan.positions)) {
    if (ticker === "CASH_ILS" || pos.shares === 0) continue;
    const commission = Math.max(
      pos.marketValueIls * TASE_COMMISSIONS.percentOfValue,
      TASE_COMMISSIONS.minIls,
    );
    orders.push({
      ticker,
      name: pos.name,
      action: "BUY",
      shares: pos.shares,
      priceIls: pos.priceIls,
      notionalIls: pos.marketValueIls,
      commissionIls: Math.round(commission * 100) / 100,
    });
  }
  return orders.sort((a, b) => b.notionalIls - a.notionalIls);
}
