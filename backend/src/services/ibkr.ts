// IBKR Client Portal Web API client.
// Talks to the Client Portal gateway REST API — the programmatic path a deployed
// backend uses for account data and order placement. When IBKR_LIVE !== "true"
// every function returns a realistic simulation so the app runs without a gateway.

const BASE_URL = (process.env.IBKR_GATEWAY_URL || "https://localhost:5000/v1/api").replace(/\/$/, "");
const LIVE = process.env.IBKR_LIVE === "true";

function isLocalhost(url: string): boolean {
  try {
    const h = new URL(url).hostname;
    return h === "localhost" || h === "127.0.0.1" || h === "::1";
  } catch {
    return false;
  }
}

// The gateway ships a self-signed cert. Only relax TLS for a localhost gateway;
// a real remote host keeps verification on.
let cachedDispatcher: unknown;
async function localhostDispatcher(): Promise<unknown> {
  if (!isLocalhost(BASE_URL)) return undefined;
  if (cachedDispatcher !== undefined) return cachedDispatcher;
  try {
    // undici is bundled with Node; non-literal specifier avoids a compile-time
    // module-resolution requirement for its (absent) type declarations.
    const spec = "undici";
    const undici: any = await import(spec);
    cachedDispatcher = new undici.Agent({ connect: { rejectUnauthorized: false } });
  } catch {
    cachedDispatcher = undefined;
  }
  return cachedDispatcher;
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const dispatcher = await localhostDispatcher();
  const res = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", Accept: "application/json", ...(init?.headers || {}) },
    signal: AbortSignal.timeout(20000),
    // undici accepts a per-request dispatcher; typed as any to avoid lib friction.
    ...(dispatcher ? ({ dispatcher } as Record<string, unknown>) : {}),
  } as RequestInit);
  if (!res.ok) throw new Error(`IBKR ${path} -> ${res.status}`);
  const text = await res.text();
  return (text ? JSON.parse(text) : {}) as T;
}

export interface IBKRAccount {
  id: string;
  accountId: string;
  accountTitle?: string;
  currency?: string;
  type?: string;
}

export interface IBKRPosition {
  conid: number;
  ticker: string;
  position: number;
  avgCost: number;
  mktPrice: number;
  mktValue: number;
  unrealizedPnl: number;
  currency: string;
}

export interface IBKROrder {
  conid: number;
  ticker?: string;
  side: "BUY" | "SELL";
  quantity: number;
  orderType: "MKT" | "LMT" | "STP";
  tif?: "DAY" | "GTC";
  price?: number;
}

export interface IBKRPlaceResult {
  status: "placed" | "needs_confirmation" | "simulated" | "error";
  orderId?: string;
  replyId?: string;
  message?: string;
  raw?: unknown;
}

// --- Session / auth ---

export async function tickle(): Promise<{ live: boolean; authenticated: boolean; raw?: unknown }> {
  if (!LIVE) return { live: false, authenticated: false };
  try {
    const raw = await api<Record<string, unknown>>("/tickle", { method: "GET" });
    return { live: true, authenticated: true, raw };
  } catch (err) {
    return { live: true, authenticated: false, raw: String(err) };
  }
}

export async function authStatus(): Promise<{ live: boolean; authenticated: boolean; connected: boolean; raw?: unknown }> {
  if (!LIVE) return { live: false, authenticated: false, connected: false };
  try {
    const raw = await api<Record<string, unknown>>("/iserver/auth/status", { method: "GET" });
    return {
      live: true,
      authenticated: Boolean((raw as any)?.authenticated),
      connected: Boolean((raw as any)?.connected),
      raw,
    };
  } catch (err) {
    return { live: true, authenticated: false, connected: false, raw: String(err) };
  }
}

// --- Accounts ---

export async function getAccounts(): Promise<{ live: boolean; accounts: IBKRAccount[] }> {
  if (!LIVE) {
    return { live: false, accounts: [{ id: "SIM123456", accountId: "SIM123456", accountTitle: "Simulated Account", currency: "USD", type: "INDIVIDUAL" }] };
  }
  try {
    await api("/iserver/accounts", { method: "GET" });
    const portfolio = await api<any[]>("/portfolio/accounts", { method: "GET" });
    const accounts: IBKRAccount[] = (Array.isArray(portfolio) ? portfolio : []).map((a) => ({
      id: a.id ?? a.accountId,
      accountId: a.accountId ?? a.id,
      accountTitle: a.accountTitle ?? a.displayName,
      currency: a.currency,
      type: a.type,
    }));
    return { live: true, accounts };
  } catch {
    return { live: true, accounts: [] };
  }
}

export async function getPositions(accountId: string): Promise<{ live: boolean; positions: IBKRPosition[] }> {
  if (!LIVE) {
    return {
      live: false,
      positions: [
        { conid: 265598, ticker: "AAPL", position: 5, avgCost: 180.2, mktPrice: 192.5, mktValue: 962.5, unrealizedPnl: 61.5, currency: "USD" },
        { conid: 756733, ticker: "SPY", position: 4, avgCost: 500.1, mktPrice: 521.3, mktValue: 2085.2, unrealizedPnl: 84.8, currency: "USD" },
        { conid: 272093, ticker: "MSFT", position: 2, avgCost: 410.0, mktPrice: 420.1, mktValue: 840.2, unrealizedPnl: 20.2, currency: "USD" },
      ],
    };
  }
  try {
    const raw = await api<any[]>(`/portfolio/${encodeURIComponent(accountId)}/positions/0`, { method: "GET" });
    const positions: IBKRPosition[] = (Array.isArray(raw) ? raw : []).map((p) => ({
      conid: p.conid,
      ticker: p.contractDesc ?? p.ticker ?? String(p.conid),
      position: p.position,
      avgCost: p.avgCost,
      mktPrice: p.mktPrice,
      mktValue: p.mktValue,
      unrealizedPnl: p.unrealizedPnl,
      currency: p.currency ?? "USD",
    }));
    return { live: true, positions };
  } catch {
    return { live: true, positions: [] };
  }
}

export async function getLedger(accountId: string): Promise<{ live: boolean; ledger: unknown }> {
  if (!LIVE) {
    return { live: false, ledger: { USD: { cashbalance: 211.4, netliquidationvalue: 4098.57, currency: "USD" } } };
  }
  try {
    const ledger = await api<unknown>(`/portfolio/${encodeURIComponent(accountId)}/ledger`, { method: "GET" });
    return { live: true, ledger };
  } catch {
    return { live: true, ledger: null };
  }
}

// --- Contracts ---

export async function searchContract(symbol: string): Promise<{ live: boolean; conid: number | null; results: unknown[] }> {
  if (!LIVE) {
    // Deterministic fake conid so the simulated flow is stable per symbol.
    let hash = 0;
    for (const ch of symbol) hash = (hash * 31 + ch.charCodeAt(0)) % 1_000_000;
    return { live: false, conid: 100000 + hash, results: [{ symbol, conid: 100000 + hash, description: `${symbol} (simulated)` }] };
  }
  try {
    const raw = await api<any[]>("/iserver/secdef/search", { method: "POST", body: JSON.stringify({ symbol, name: false }) });
    const first = Array.isArray(raw) ? raw[0] : undefined;
    const conid = first?.conid != null ? Number(first.conid) : null;
    return { live: true, conid, results: Array.isArray(raw) ? raw : [] };
  } catch {
    return { live: true, conid: null, results: [] };
  }
}

// --- Orders ---

export async function placeOrder(accountId: string, order: IBKROrder): Promise<IBKRPlaceResult> {
  if (!LIVE) {
    return { status: "simulated", orderId: `sim_${Date.now()}`, message: `Simulated ${order.side} ${order.quantity} ${order.ticker ?? order.conid} ${order.orderType}` };
  }
  try {
    const body = {
      orders: [
        {
          conid: order.conid,
          orderType: order.orderType,
          side: order.side,
          quantity: order.quantity,
          tif: order.tif ?? "DAY",
          ...(order.orderType === "LMT" && order.price != null ? { price: order.price } : {}),
        },
      ],
    };
    const raw = await api<any[]>(`/iserver/account/${encodeURIComponent(accountId)}/orders`, { method: "POST", body: JSON.stringify(body) });
    const first = Array.isArray(raw) ? raw[0] : (raw as any);
    if (first?.id && first?.message) {
      // Gateway is asking for confirmation of a warning message.
      return { status: "needs_confirmation", replyId: first.id, message: Array.isArray(first.message) ? first.message.join(" ") : String(first.message), raw };
    }
    const orderId = first?.order_id ?? first?.orderId;
    return { status: "placed", orderId: orderId ? String(orderId) : undefined, raw };
  } catch (err) {
    return { status: "error", message: err instanceof Error ? err.message : String(err) };
  }
}

export async function confirmOrderReply(replyId: string, confirmed = true): Promise<IBKRPlaceResult> {
  if (!LIVE) {
    return { status: "simulated", orderId: `sim_${Date.now()}`, message: "Simulated confirmation" };
  }
  try {
    const raw = await api<any[]>(`/iserver/reply/${encodeURIComponent(replyId)}`, { method: "POST", body: JSON.stringify({ confirmed }) });
    const first = Array.isArray(raw) ? raw[0] : (raw as any);
    if (first?.id && first?.message) {
      return { status: "needs_confirmation", replyId: first.id, message: Array.isArray(first.message) ? first.message.join(" ") : String(first.message), raw };
    }
    const orderId = first?.order_id ?? first?.orderId;
    return { status: "placed", orderId: orderId ? String(orderId) : undefined, raw };
  } catch (err) {
    return { status: "error", message: err instanceof Error ? err.message : String(err) };
  }
}

export async function getLiveOrders(): Promise<{ live: boolean; orders: unknown[] }> {
  if (!LIVE) return { live: false, orders: [] };
  try {
    const raw = await api<any>("/iserver/account/orders", { method: "GET" });
    return { live: true, orders: raw?.orders ?? [] };
  } catch {
    return { live: true, orders: [] };
  }
}

export async function getOrderStatus(orderId: string): Promise<{ live: boolean; status: unknown }> {
  if (!LIVE) return { live: false, status: { orderId, status: "Simulated", filled: 0 } };
  try {
    const status = await api<unknown>(`/iserver/account/order/status/${encodeURIComponent(orderId)}`, { method: "GET" });
    return { live: true, status };
  } catch (err) {
    return { live: true, status: { error: String(err) } };
  }
}

export async function cancelOrder(accountId: string, orderId: string): Promise<{ live: boolean; ok: boolean; raw?: unknown }> {
  if (!LIVE) return { live: false, ok: true };
  try {
    const raw = await api<unknown>(`/iserver/account/${encodeURIComponent(accountId)}/order/${encodeURIComponent(orderId)}`, { method: "DELETE" });
    return { live: true, ok: true, raw };
  } catch (err) {
    return { live: true, ok: false, raw: String(err) };
  }
}

export function isLive(): boolean {
  return LIVE;
}
