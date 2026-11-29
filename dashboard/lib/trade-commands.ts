import type { TradeOrder, PortfolioPlan, RiskTier } from "./types";
import { COMMISSIONS } from "./config";

export function generateIBKRCommands(orders: TradeOrder[]): string[] {
  return orders.map((o) => {
    const side = o.action === "BUY" ? "BUY" : "SELL";
    return `${side} ${o.shares} ${o.ticker} MKT`;
  });
}

export function formatOrdersForClipboard(orders: TradeOrder[]): string {
  const lines = [
    "# IBKR Trade Orders — Copy/Paste into TWS or Client Portal",
    `# Generated: ${new Date().toISOString().slice(0, 16)}`,
    "#",
    "# Format: ACTION QTY TICKER ORDER_TYPE",
    "# Execute in order (sells first, then buys)",
    "",
  ];

  const sells = orders.filter((o) => o.action === "SELL");
  const buys = orders.filter((o) => o.action === "BUY");

  if (sells.length > 0) {
    lines.push("## --- SELL ORDERS (execute first) ---");
    for (const o of sells) {
      lines.push(`SELL ${o.shares} ${o.ticker} MKT  # ~$${o.notional.toFixed(0)} | comm $${o.commission.toFixed(2)}`);
    }
    lines.push("");
  }

  lines.push("## --- BUY ORDERS ---");
  for (const o of buys) {
    lines.push(`BUY ${o.shares} ${o.ticker} MKT  # ~$${o.notional.toFixed(0)} | comm $${o.commission.toFixed(2)}`);
  }

  const totalComm = orders.reduce((s, o) => s + o.commission, 0);
  const totalNotional = orders.reduce((s, o) => s + o.notional, 0);
  lines.push("");
  lines.push(`# Total notional: $${totalNotional.toFixed(0)}`);
  lines.push(`# Total commission: $${totalComm.toFixed(2)}`);
  lines.push(`# Number of orders: ${orders.length}`);

  return lines.join("\n");
}

export function generateFxCommand(ilsAmount: number, usdIlsRate: number): string {
  const usdAmount = Math.floor(ilsAmount / usdIlsRate);
  return [
    "# IBKR FX Conversion — ILS to USD",
    `# Rate: ${usdIlsRate} | Converting: ${ilsAmount.toLocaleString()} ILS`,
    "",
    `BUY ${usdAmount} USD.ILS IDEALPRO MKT`,
    "",
    `# Expected USD received: ~$${usdAmount.toLocaleString()}`,
    `# FX commission: ~$2.00`,
  ].join("\n");
}

export function generateRebalanceCommands(
  currentShares: Record<string, number>,
  targetPlan: PortfolioPlan,
): TradeOrder[] {
  const orders: TradeOrder[] = [];

  for (const [ticker, pos] of Object.entries(targetPlan.positions)) {
    if (ticker === "CASH") continue;
    const current = currentShares[ticker] ?? 0;
    const delta = pos.shares - current;
    if (delta === 0) continue;

    const action = delta > 0 ? "BUY" : "SELL";
    const absShares = Math.abs(delta);
    const commission = Math.max(absShares * COMMISSIONS.perShare, COMMISSIONS.min);

    orders.push({
      ticker,
      action: action as "BUY" | "SELL",
      shares: absShares,
      price: pos.price,
      notional: absShares * pos.price,
      commission,
      reason: `Rebalance: ${current} → ${pos.shares} shares`,
      ibkrCommand: `${action} ${absShares} ${ticker} MKT`,
    });
  }

  return orders.sort((a, b) => {
    if (a.action === "SELL" && b.action === "BUY") return -1;
    if (a.action === "BUY" && b.action === "SELL") return 1;
    return b.notional - a.notional;
  });
}
