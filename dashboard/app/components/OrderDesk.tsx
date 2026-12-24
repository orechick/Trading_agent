"use client";

import { useState, useEffect, useCallback } from "react";

interface OrderDeskProps {
  tier: string;
  onTierChange: (t: string) => void;
}

interface OrderProposal {
  id: string;
  ticker: string;
  name: string;
  action: "BUY" | "SELL";
  quantity: number;
  orderType: string;
  limitPrice?: number;
  currentPrice: number;
  estimatedCost: number;
  rationale: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  ibkrOrderId?: string;
}

interface ExecutionPlan {
  id: string;
  proposals: OrderProposal[];
  totalBuyCost: number;
  totalSellProceeds: number;
  netCashFlow: number;
  status: string;
  createdAt: string;
}

function formatCurrency(n: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(n);
}

function formatDate(d: string): string {
  return new Date(d).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function statusBadgeClass(status: string): string {
  switch (status) {
    case "approved":
    case "filled":
      return "badge-green";
    case "rejected":
    case "cancelled":
      return "badge-red";
    case "sent":
      return "badge-yellow";
    default:
      return "badge-neutral";
  }
}

export default function OrderDesk(_props: Partial<OrderDeskProps> = {}) {
  const [plans, setPlans] = useState<ExecutionPlan[]>([]);
  const [activePlan, setActivePlan] = useState<ExecutionPlan | null>(null);
  const [history, setHistory] = useState<OrderProposal[]>([]);
  const [ibkrCommands, setIbkrCommands] = useState<
    { orders: OrderProposal[]; commands: string[] } | null
  >(null);
  const [loading, setLoading] = useState({ plans: true, generate: false });
  const [error, setError] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [ibkrOpen, setIbkrOpen] = useState(false);
  const [copied, setCopied] = useState<number | null>(null);

  const fetchPlans = useCallback(async () => {
    setLoading((p) => ({ ...p, plans: true }));
    try {
      const res = await fetch("/api/orders?type=plans");
      const data = await res.json();
      const list: ExecutionPlan[] = data.plans || [];
      setPlans(list);
      const pending = list.find(
        (p) =>
          p.status === "pending_approval" || p.status === "partially_approved"
      );
      setActivePlan(pending || list[0] || null);
    } catch {
      setError("Failed to load execution plans");
    }
    setLoading((p) => ({ ...p, plans: false }));
  }, []);

  const fetchHistory = useCallback(async () => {
    try {
      const res = await fetch("/api/orders?type=history");
      const data = await res.json();
      setHistory(data.orders || []);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    fetchPlans();
    fetchHistory();
  }, [fetchPlans, fetchHistory]);

  const generateOrders = async () => {
    setLoading((p) => ({ ...p, generate: true }));
    setError(null);
    try {
      // Orders are built from the latest portfolio proposal; nothing is sent to a broker here.
      const tRes = await fetch("/api/engine/target/latest", { cache: "no-store" });
      const target = await tRes.json();
      if (!tRes.ok || target?.error) {
        setError(target?.error || "Could not load the current proposal.");
        setLoading((p) => ({ ...p, generate: false }));
        return;
      }
      if (!target?.id) {
        setError("There is no portfolio proposal yet. Open the Portfolio tab and press \"Find optimal portfolio\" first.");
        setLoading((p) => ({ ...p, generate: false }));
        return;
      }
      const planRes = await fetch(`/api/engine/target/${target.id}/plan`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPositions: {} }),
      });
      const planData = await planRes.json();
      if (!planRes.ok || planData?.error || !planData?.plan) {
        setError(planData?.error || "Failed to build the order plan.");
      } else {
        setActivePlan(planData.plan);
        await fetchPlans();
      }
    } catch {
      setError("Failed to generate orders. Backend may not be available.");
    }
    setLoading((p) => ({ ...p, generate: false }));
  };

  const handleApprove = async (orderId: string) => {
    if (!activePlan) return;
    try {
      const res = await fetch("/api/orders?action=approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          planId: activePlan.id,
          orderIds: [orderId],
        }),
      });
      const data = await res.json();
      if (data.error) {
        setError(data.error);
      } else {
        setActivePlan(data);
        fetchApprovedCommands(activePlan.id);
      }
    } catch {
      setError("Approve failed");
    }
  };

  const handleReject = async (orderId: string) => {
    if (!activePlan) return;
    try {
      const res = await fetch("/api/orders?action=reject", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          planId: activePlan.id,
          orderIds: [orderId],
        }),
      });
      const data = await res.json();
      if (data.error) {
        setError(data.error);
      } else {
        setActivePlan(data);
      }
    } catch {
      setError("Reject failed");
    }
  };

  const handleApproveAll = async () => {
    if (!activePlan) return;
    const pendingIds = activePlan.proposals
      .filter((p) => p.status === "pending")
      .map((p) => p.id);
    if (pendingIds.length === 0) return;
    try {
      const res = await fetch("/api/orders?action=approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          planId: activePlan.id,
          orderIds: pendingIds,
        }),
      });
      const data = await res.json();
      if (!data.error) {
        setActivePlan(data);
        fetchApprovedCommands(activePlan.id);
      }
    } catch {
      /* ignore */
    }
  };

  const fetchApprovedCommands = async (planId: string) => {
    try {
      const res = await fetch(`/api/orders?type=approved&id=${planId}`);
      const data = await res.json();
      setIbkrCommands(data);
    } catch {
      /* ignore */
    }
  };

  const copyCommand = (idx: number, cmd: string) => {
    navigator.clipboard.writeText(cmd);
    setCopied(idx);
    setTimeout(() => setCopied(null), 1500);
  };

  const pendingOrders =
    activePlan?.proposals.filter((p) => p.status === "pending") || [];
  const processedOrders =
    activePlan?.proposals.filter((p) => p.status !== "pending") || [];

  return (
    <div className="fade-in space-y-6">
      {/* Generate Orders */}
      <div className="card">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2
              className="text-sm font-semibold"
              style={{ color: "var(--text)" }}
            >
              Generate Execution Plan
            </h2>
            <p className="text-xs mt-0.5" style={{ color: "var(--text-muted)" }}>
              Build an order plan from the latest portfolio proposal (Portfolio tab). Every order
              waits here for your approval; nothing is sent to a broker automatically.
            </p>
          </div>
          <button
            onClick={generateOrders}
            disabled={loading.generate}
            className="btn-primary text-xs flex items-center gap-2"
          >
            {loading.generate && (
              <span className="spinner" style={{ width: 14, height: 14 }} />
            )}
            {loading.generate ? "Building..." : "Build from latest proposal"}
          </button>
        </div>
        {error && (
          <div
            className="rounded-lg px-3 py-2 text-xs"
            style={{
              background: "var(--red-glow)",
              color: "var(--red)",
              border: "1px solid rgba(244,63,94,0.2)",
            }}
          >
            {error}
          </div>
        )}
      </div>

      {/* Plan Summary */}
      {activePlan && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="card text-center">
            <div className="stat-label">Total Buy</div>
            <div className="stat-value text-lg" style={{ color: "var(--red)" }}>
              {formatCurrency(activePlan.totalBuyCost)}
            </div>
          </div>
          <div className="card text-center">
            <div className="stat-label">Total Sell</div>
            <div
              className="stat-value text-lg"
              style={{ color: "var(--green)" }}
            >
              {formatCurrency(activePlan.totalSellProceeds)}
            </div>
          </div>
          <div className="card text-center">
            <div className="stat-label">Net Cash Flow</div>
            <div
              className="stat-value text-lg"
              style={{
                color:
                  activePlan.netCashFlow >= 0 ? "var(--green)" : "var(--red)",
              }}
            >
              {formatCurrency(activePlan.netCashFlow)}
            </div>
          </div>
          <div className="card text-center">
            <div className="stat-label">Plan Status</div>
            <div className={`stat-value text-lg`}>
              <span className={statusBadgeClass(activePlan.status)}>
                {activePlan.status.replace(/_/g, " ")}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Pending Orders */}
      {loading.plans ? (
        <div className="card animate-pulse" style={{ height: 200 }} />
      ) : pendingOrders.length > 0 ? (
        <div className="card">
          <div className="flex items-center justify-between mb-4">
            <h2
              className="text-sm font-semibold"
              style={{ color: "var(--text)" }}
            >
              Pending Orders ({pendingOrders.length})
            </h2>
            <button
              onClick={handleApproveAll}
              className="text-xs font-semibold px-3 py-1.5 rounded-lg transition-all"
              style={{
                background: "var(--green-glow)",
                color: "var(--green)",
                border: "1px solid rgba(16,185,129,0.2)",
              }}
            >
              Approve All
            </button>
          </div>
          <div className="space-y-2.5">
            {pendingOrders.map((order) => (
              <div
                key={order.id}
                className="rounded-xl p-4 flex flex-col sm:flex-row sm:items-center gap-3"
                style={{
                  background: "var(--bg-subtle)",
                  border: "1px solid var(--border)",
                }}
              >
                <div className="flex items-center gap-3 flex-1 min-w-0">
                  <span
                    className="badge text-xs font-bold"
                    style={{
                      background:
                        order.action === "BUY"
                          ? "var(--green-glow)"
                          : "var(--red-glow)",
                      color:
                        order.action === "BUY" ? "var(--green)" : "var(--red)",
                    }}
                  >
                    {order.action}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className="mono text-sm font-semibold"
                        style={{ color: "var(--text)" }}
                      >
                        {order.ticker}
                      </span>
                      <span
                        className="text-xs"
                        style={{ color: "var(--text-muted)" }}
                      >
                        {order.name}
                      </span>
                    </div>
                    <p
                      className="text-[12px] mt-0.5 truncate"
                      style={{ color: "var(--text-secondary)" }}
                    >
                      {order.rationale}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-4 shrink-0">
                  <div className="text-right">
                    <div
                      className="mono text-xs"
                      style={{ color: "var(--text-muted)" }}
                    >
                      {order.quantity} shares @ ${order.currentPrice.toFixed(2)}
                    </div>
                    <div
                      className="mono text-sm font-semibold"
                      style={{ color: "var(--text)" }}
                    >
                      {formatCurrency(order.estimatedCost)}
                    </div>
                  </div>
                  <div className="flex gap-1.5">
                    <button
                      onClick={() => handleApprove(order.id)}
                      className="rounded-lg px-3 py-1.5 text-xs font-semibold transition-all"
                      style={{
                        background: "var(--green-glow)",
                        color: "var(--green)",
                        border: "1px solid rgba(16,185,129,0.2)",
                      }}
                    >
                      Approve
                    </button>
                    <button
                      onClick={() => handleReject(order.id)}
                      className="rounded-lg px-3 py-1.5 text-xs font-semibold transition-all"
                      style={{
                        background: "var(--red-glow)",
                        color: "var(--red)",
                        border: "1px solid rgba(244,63,94,0.2)",
                      }}
                    >
                      Reject
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : activePlan && processedOrders.length > 0 ? (
        <div className="card text-center py-6">
          <p className="text-sm" style={{ color: "var(--text-muted)" }}>
            All orders in this plan have been processed.
          </p>
        </div>
      ) : !activePlan ? (
        <div className="card text-center py-10">
          <p style={{ color: "var(--text-muted)" }}>
            No execution plans yet. Generate orders from the optimizer to get
            started.
          </p>
        </div>
      ) : null}

      {/* Processed Orders for Active Plan */}
      {processedOrders.length > 0 && (
        <div className="card">
          <h2
            className="text-sm font-semibold mb-3"
            style={{ color: "var(--text)" }}
          >
            Processed Orders
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr
                  style={{
                    color: "var(--text-muted)",
                    borderBottom: "1px solid var(--border)",
                  }}
                >
                  <th className="text-left pb-2 font-medium">Ticker</th>
                  <th className="text-left pb-2 font-medium">Action</th>
                  <th className="text-right pb-2 font-medium">Qty</th>
                  <th className="text-right pb-2 font-medium">Cost</th>
                  <th className="text-right pb-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {processedOrders.map((o) => (
                  <tr
                    key={o.id}
                    style={{ borderBottom: "1px solid var(--border)" }}
                  >
                    <td
                      className="py-2 mono font-semibold"
                      style={{ color: "var(--text)" }}
                    >
                      {o.ticker}
                    </td>
                    <td className="py-2">
                      <span
                        style={{
                          color:
                            o.action === "BUY" ? "var(--green)" : "var(--red)",
                        }}
                      >
                        {o.action}
                      </span>
                    </td>
                    <td className="py-2 text-right mono">{o.quantity}</td>
                    <td className="py-2 text-right mono">
                      {formatCurrency(o.estimatedCost)}
                    </td>
                    <td className="py-2 text-right">
                      <span className={statusBadgeClass(o.status)}>
                        {o.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* IBKR Commands */}
      {ibkrCommands && ibkrCommands.commands.length > 0 && (
        <div className="card">
          <button
            onClick={() => setIbkrOpen(!ibkrOpen)}
            className="w-full flex items-center justify-between text-left"
          >
            <span
              className="text-xs font-semibold uppercase tracking-widest"
              style={{ color: "var(--text-muted)" }}
            >
              IBKR Commands ({ibkrCommands.commands.length})
            </span>
            <span
              className="text-xs"
              style={{
                color: "var(--text-muted)",
                transform: ibkrOpen ? "rotate(180deg)" : "rotate(0deg)",
                transition: "transform 0.2s",
                display: "inline-block",
              }}
            >
              &#9660;
            </span>
          </button>
          {ibkrOpen && (
            <div className="mt-3 space-y-2 fade-in">
              {ibkrCommands.commands.map((cmd, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between gap-2 rounded-lg px-3 py-2"
                  style={{
                    background: "rgba(0,0,0,0.3)",
                    border: "1px solid var(--border)",
                  }}
                >
                  <code
                    className="text-xs mono flex-1"
                    style={{ color: "var(--cyan)" }}
                  >
                    {cmd}
                  </code>
                  <button
                    onClick={() => copyCommand(idx, cmd)}
                    className="text-[11px] font-semibold px-2 py-1 rounded transition-all"
                    style={{
                      background:
                        copied === idx
                          ? "var(--green-glow)"
                          : "var(--bg-card)",
                      color:
                        copied === idx ? "var(--green)" : "var(--text-muted)",
                      border: "1px solid var(--border)",
                    }}
                  >
                    {copied === idx ? "Copied" : "Copy"}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Order History */}
      <div className="card">
        <button
          onClick={() => {
            setHistoryOpen(!historyOpen);
            if (!historyOpen && history.length === 0) fetchHistory();
          }}
          className="w-full flex items-center justify-between text-left"
        >
          <span
            className="text-xs font-semibold uppercase tracking-widest"
            style={{ color: "var(--text-muted)" }}
          >
            Order History
          </span>
          <span
            className="text-xs"
            style={{
              color: "var(--text-muted)",
              transform: historyOpen ? "rotate(180deg)" : "rotate(0deg)",
              transition: "transform 0.2s",
              display: "inline-block",
            }}
          >
            &#9660;
          </span>
        </button>
        {historyOpen && (
          <div className="mt-3 fade-in">
            {history.length === 0 ? (
              <p
                className="text-xs text-center py-4"
                style={{ color: "var(--text-muted)" }}
              >
                No order history yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr
                      style={{
                        color: "var(--text-muted)",
                        borderBottom: "1px solid var(--border)",
                      }}
                    >
                      <th className="text-left pb-2 font-medium">Date</th>
                      <th className="text-left pb-2 font-medium">Ticker</th>
                      <th className="text-left pb-2 font-medium">Action</th>
                      <th className="text-right pb-2 font-medium">Qty</th>
                      <th className="text-right pb-2 font-medium">Status</th>
                      <th className="text-right pb-2 font-medium">Cost</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((o, idx) => (
                      <tr
                        key={idx}
                        style={{ borderBottom: "1px solid var(--border)" }}
                      >
                        <td
                          className="py-2"
                          style={{ color: "var(--text-muted)" }}
                        >
                          {formatDate(o.createdAt)}
                        </td>
                        <td className="py-2 mono font-semibold">{o.ticker}</td>
                        <td className="py-2">
                          <span
                            style={{
                              color:
                                o.action === "BUY"
                                  ? "var(--green)"
                                  : "var(--red)",
                            }}
                          >
                            {o.action}
                          </span>
                        </td>
                        <td className="py-2 text-right mono">{o.quantity}</td>
                        <td className="py-2 text-right">
                          <span className={statusBadgeClass(o.status)}>
                            {o.status}
                          </span>
                        </td>
                        <td className="py-2 text-right mono">
                          {formatCurrency(o.estimatedCost)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
