export interface AssetAllocation {
  ticker: string;
  name: string;
  market: "US" | "IL";
  weight: number;
  currentPrice: number;
  shares: number;
  dollarAmount: number;
  holdPeriod: string;
  rationale: string;
}
import { searchContract, placeOrder, type IBKRPlaceResult } from "./ibkr.js";

export interface OrderProposal {
  id: string;
  ticker: string;
  name: string;
  action: "BUY" | "SELL";
  quantity: number;
  orderType: "MKT" | "LMT" | "STP";
  limitPrice?: number;
  currentPrice: number;
  estimatedCost: number;
  rationale: string;
  status: "pending" | "approved" | "rejected" | "sent" | "filled" | "cancelled";
  createdAt: string;
  updatedAt: string;
  ibkrOrderId?: string;
}

export interface ExecutionPlan {
  id: string;
  proposals: OrderProposal[];
  totalBuyCost: number;
  totalSellProceeds: number;
  netCashFlow: number;
  status: "draft" | "pending_approval" | "partially_approved" | "executing" | "completed";
  createdAt: string;
}

const executionPlans: Map<string, ExecutionPlan> = new Map();
const orderHistory: OrderProposal[] = [];
const MAX_HISTORY = 1000;

export function generateExecutionPlan(
  targetAllocations: AssetAllocation[],
  currentPositions: Record<string, { shares: number; avgCost: number }>,
  cashAvailable: number,
): ExecutionPlan {
  const proposals: OrderProposal[] = [];
  const now = new Date().toISOString();

  for (const alloc of targetAllocations) {
    const current = currentPositions[alloc.ticker];
    const currentShares = current?.shares ?? 0;
    const targetShares = alloc.shares;
    const diff = targetShares - currentShares;

    if (Math.abs(diff) < 1) continue;

    const proposal: OrderProposal = {
      id: `ord_${alloc.ticker}_${Date.now()}`,
      ticker: alloc.ticker,
      name: alloc.name,
      action: diff > 0 ? "BUY" : "SELL",
      quantity: Math.abs(diff),
      orderType: "MKT",
      currentPrice: alloc.currentPrice,
      estimatedCost: Math.abs(diff) * alloc.currentPrice,
      rationale: diff > 0
        ? `Increase ${alloc.name} from ${currentShares} to ${targetShares} shares (target weight: ${alloc.weight}%)`
        : `Reduce ${alloc.name} from ${currentShares} to ${targetShares} shares (target weight: ${alloc.weight}%)`,
      status: "pending",
      createdAt: now,
      updatedAt: now,
    };
    proposals.push(proposal);
  }

  proposals.sort((a, b) => {
    if (a.action === "SELL" && b.action === "BUY") return -1;
    if (a.action === "BUY" && b.action === "SELL") return 1;
    return b.estimatedCost - a.estimatedCost;
  });

  const totalBuyCost = proposals.filter(p => p.action === "BUY").reduce((s, p) => s + p.estimatedCost, 0);
  const totalSellProceeds = proposals.filter(p => p.action === "SELL").reduce((s, p) => s + p.estimatedCost, 0);

  const plan: ExecutionPlan = {
    id: `plan_${Date.now()}`,
    proposals,
    totalBuyCost,
    totalSellProceeds,
    netCashFlow: totalSellProceeds - totalBuyCost,
    status: "pending_approval",
    createdAt: now,
  };

  executionPlans.set(plan.id, plan);
  return plan;
}

export function approveOrders(planId: string, orderIds: string[]): { plan: ExecutionPlan | null; error?: string } {
  const plan = executionPlans.get(planId);
  if (!plan) return { plan: null, error: "Plan not found" };

  const idSet = new Set(orderIds);
  for (const p of plan.proposals) {
    if (idSet.has(p.id)) {
      p.status = "approved";
      p.updatedAt = new Date().toISOString();
    }
  }

  const anyApproved = plan.proposals.some(p => p.status === "approved");
  const allApproved = plan.proposals.every(p => p.status === "approved" || p.status === "rejected");
  plan.status = allApproved ? "executing" : anyApproved ? "partially_approved" : "pending_approval";

  return { plan };
}

export function rejectOrders(planId: string, orderIds: string[]): { plan: ExecutionPlan | null; error?: string } {
  const plan = executionPlans.get(planId);
  if (!plan) return { plan: null, error: "Plan not found" };

  const idSet = new Set(orderIds);
  for (const p of plan.proposals) {
    if (idSet.has(p.id)) {
      p.status = "rejected";
      p.updatedAt = new Date().toISOString();
    }
  }
  return { plan };
}

export function getApprovedOrders(planId: string): OrderProposal[] {
  const plan = executionPlans.get(planId);
  if (!plan) return [];
  return plan.proposals.filter(p => p.status === "approved");
}

export function markOrderSent(planId: string, orderId: string, ibkrOrderId: string): boolean {
  const plan = executionPlans.get(planId);
  if (!plan) return false;
  const order = plan.proposals.find(p => p.id === orderId);
  if (!order) return false;
  order.status = "sent";
  order.ibkrOrderId = ibkrOrderId;
  order.updatedAt = new Date().toISOString();
  orderHistory.unshift(order);
  if (orderHistory.length > MAX_HISTORY) orderHistory.length = MAX_HISTORY;
  return true;
}

export function markOrderFilled(planId: string, orderId: string): boolean {
  const plan = executionPlans.get(planId);
  if (!plan) return false;
  const order = plan.proposals.find(p => p.id === orderId);
  if (!order) return false;
  order.status = "filled";
  order.updatedAt = new Date().toISOString();
  const allDone = plan.proposals.every(p => ["filled", "rejected", "cancelled"].includes(p.status));
  if (allDone) plan.status = "completed";
  return true;
}

export function getExecutionPlan(planId: string): ExecutionPlan | null {
  return executionPlans.get(planId) ?? null;
}

export function listExecutionPlans(limit = 20): ExecutionPlan[] {
  return [...executionPlans.values()].sort((a, b) =>
    new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  ).slice(0, limit);
}

export function getOrderHistory(limit = 50): OrderProposal[] {
  return orderHistory.slice(0, limit);
}

export async function executeApprovedOrder(
  planId: string,
  orderId: string,
  accountId = "SIM123456",
): Promise<{ ok: boolean; result?: IBKRPlaceResult; error?: string }> {
  const plan = executionPlans.get(planId);
  if (!plan) return { ok: false, error: "Plan not found" };
  const order = plan.proposals.find((p) => p.id === orderId);
  if (!order) return { ok: false, error: "Order not found" };
  if (order.status !== "approved") return { ok: false, error: `Order not approved (status: ${order.status})` };

  const contract = await searchContract(order.ticker);
  const conid = contract.conid ?? 0;

  const result = await placeOrder(accountId, {
    conid,
    ticker: order.ticker,
    side: order.action,
    quantity: order.quantity,
    orderType: order.orderType,
    tif: "DAY",
    price: order.limitPrice,
  });

  if (result.status === "placed" || result.status === "simulated") {
    if (result.orderId) markOrderSent(planId, orderId, result.orderId);
    return { ok: true, result };
  }
  // needs_confirmation or error — surface to caller without marking sent.
  return { ok: result.status === "needs_confirmation", result };
}

export function generateIBKRCommands(orders: OrderProposal[]): string[] {
  return orders.map(o => {
    const side = o.action === "BUY" ? "BUY" : "SELL";
    const type = o.orderType === "LMT" ? `LMT ${o.limitPrice}` : o.orderType;
    return `${side} ${o.quantity} ${o.ticker} ${type}`;
  });
}
