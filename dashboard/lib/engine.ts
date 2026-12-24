/** Client helper for the backend engine API (proxied through /api/engine). */
export async function api<T = any>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(`/api/engine/${path.replace(/^\//, "")}`, {
    method: init?.method ?? (init?.body !== undefined ? "POST" : "GET"),
    headers: { "Content-Type": "application/json" },
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
  });
  if (res.status === 401 && typeof window !== "undefined") { window.location.href = "/login"; throw new Error("Your session has ended. Please sign in again."); }
  let data: any = null;
  try { data = await res.json(); } catch { /* handled below */ }
  if (!res.ok) throw new Error(data?.error ? String(data.error) : `Request failed (HTTP ${res.status})`);
  return data as T;
}

const ok = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

export function pct(x: unknown, digits = 1, signed = false): string {
  if (!ok(x)) return "—";
  const v = x * 100;
  return `${signed && v > 0 ? "+" : ""}${v.toFixed(digits)}%`;
}
export function usd(x: unknown, digits = 0): string {
  if (!ok(x)) return "—";
  return x.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits });
}
export function ils(x: unknown): string {
  if (!ok(x)) return "—";
  const v = Math.round(x) || 0;
  return `${v < 0 ? "-" : ""}₪${Math.abs(v).toLocaleString("en-US")}`;
}
/** "20 Aug 2027" */
export const plainDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export function num(x: unknown, digits = 2): string {
  if (!ok(x)) return "—";
  return x.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
export function dateStr(x: unknown): string {
  if (typeof x !== "string" || !x) return "—";
  return x.slice(0, 10);
}
export function dateTime(x: unknown): string {
  if (typeof x !== "string" || !x) return "—";
  const d = new Date(x);
  return isNaN(+d) ? "—" : d.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
}
export const arr = <T = any>(x: unknown): T[] => (Array.isArray(x) ? (x as T[]) : []);
export const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const HORIZONS = [
  { label: "1m", days: 30 }, { label: "3m", days: 91 }, { label: "6m", days: 182 },
  { label: "1y", days: 365 }, { label: "3y", days: 1095 }, { label: "5y", days: 1825 },
];
export const horizonLabel = (days: unknown) => {
  if (!ok(days)) return "—";
  const h = HORIZONS.find((x) => x.days === days);
  return h ? h.label : days >= 365 ? `${(days / 365).toFixed(1)}y` : `${days}d`;
};

/** "4 min ago", for freshness labels. */
export function ago(x: unknown): string {
  const t = typeof x === "string" ? Date.parse(x) : NaN;
  if (isNaN(t)) return "";
  const m = Math.max(0, Math.round((Date.now() - t) / 60_000));
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
}
/** Notices are on when the browser allows them and they were not switched off here. */
export const notifyOn = () => { try { return typeof Notification !== "undefined" && Notification.permission === "granted" && localStorage.getItem("notify") !== "0"; } catch { return false; } };

/** Strategy names in words: "Momentum 252d top 12 · ETFs+stocks" is "12-month Momentum top 12 · funds and stocks". */
export const plainName = (s: string | null | undefined): string => (s ?? "")
  .replace(/Ensemble: /g, "Blend of ").replace(/((?:Dual )?Momentum|Mean-Variance|Inverse Volatility|Risk Parity|Minimum Variance) (63|126|252)d/g, (_, n, d) => `${Number(d) / 21}-month ${n}`)
  .replace(/Trend Filter (\d+)d/g, "$1-day Trend Filter").replace(/ λ(\d+)/g, (_, x) => (Number(x) < 5 ? ", bolder" : ", careful")).replace(/ γ[\d.]+/g, "").replace(/ETFs\+stocks/g, "funds and stocks").replace(/\bETFs\b/g, "funds");
