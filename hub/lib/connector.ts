import { createHash, randomBytes } from "node:crypto";
import { sharePrice } from "./backend";
import { q, q1 } from "./db";
import { ils, today } from "./format";
import { writeSnapshot } from "./investments";

const hash = (code: string) => createHash("sha256").update(code).digest("hex");

export async function createConnectorToken(name: string): Promise<string> {
  const code = `hubc_${randomBytes(32).toString("base64url")}`;
  await q("INSERT INTO connector_tokens (name, hash) VALUES ($1, $2)", [name, hash(code)]);
  return code;
}

/** True when the request carries a live connector code. */
export async function connectorAllowed(req: Request): Promise<boolean> {
  const code = /^Bearer\s+(hubc_[\w-]{43})$/i.exec(req.headers.get("authorization") ?? "")?.[1];
  if (!code) return false;
  return Boolean(await q1("UPDATE connector_tokens SET last_used_at = now() WHERE hash = $1 RETURNING id", [hash(code)]));
}

export interface Reading { accountId: number; field: "value" | "shares"; value: number; currency: string | null; asOf: string | null; site: string }

interface Account { id: number; currency: string; symbol: string | null; shares: string | null; last: string | null; last_on: string | null }

async function store(a: Account, field: string, value: number, asOf: string): Promise<string | null> {
  if (field === "value") return writeSnapshot(a.id, value, a.currency, asOf, "browser");
  const quote = a.symbol ? await sharePrice(a.symbol) : null;
  if (!quote) return `לא התקבל מחיר עבור ${a.symbol ?? "המניה"}`;
  const error = await writeSnapshot(a.id, value * quote.price, a.currency, quote.asOf > today() ? today() : quote.asOf, "market");
  if (!error) await q("UPDATE investment_accounts SET shares = $2, shares_estimated = false WHERE id = $1", [a.id, value]);
  return error;
}

const account = (id: number) =>
  q1<Account>(
    `SELECT a.id, a.currency, a.symbol, a.shares, s.value AS last, to_char(s.as_of, 'YYYY-MM-DD') AS last_on FROM investment_accounts a
     LEFT JOIN LATERAL (SELECT value, as_of FROM investment_snapshots WHERE account_id = a.id ORDER BY as_of DESC LIMIT 1) s ON true
     WHERE a.id = $1 AND a.active`,
    [id],
  );

/** Saves a balance read from a site, or holds it for the user when it is far from the last known one. */
export async function takeReading(r: Reading): Promise<{ status: "saved" | "held" | "failed"; error?: string }> {
  const a = await account(r.accountId);
  if (!a) return { status: "failed", error: "החשבון לא נמצא" };
  if (r.field === "value" && r.currency && r.currency !== a.currency) return { status: "failed", error: "המטבע שונה מהמטבע של החשבון" };
  if (r.field === "value" && a.shares !== null) return { status: "failed", error: "בחשבון מניות צריך לבחור את מספר המניות" };
  if (r.field === "shares" && (a.currency !== "USD" || !a.symbol)) return { status: "failed", error: "מספר מניות אפשר לשמור רק בחשבון עם סימול מניה" };
  const asOf = r.asOf ?? today();
  const previous = r.field === "shares" ? a.shares : a.last;
  const before = Number(previous ?? 0);
  const odd = r.value <= 0 || (before > 0 && (r.value / before < 0.6 || r.value / before > 1.67));
  if (!odd) {
    const error = await store(a, r.field, r.value, asOf);
    if (error) return { status: "failed", error };
  } else {
    await q("UPDATE connector_readings SET status = 'rejected' WHERE account_id = $1 AND status = 'held'", [a.id]);
  }
  const status = odd ? "held" : "saved";
  await q("INSERT INTO connector_readings (account_id, field, value, previous, as_of, site, status) VALUES ($1,$2,$3,$4,$5,$6,$7)", [a.id, r.field, r.value, previous, asOf, r.site, status]);
  return { status };
}

/** The user confirmed a held number. */
export async function applyReading(id: number | null): Promise<string | null> {
  const r = await q1<{ account_id: number; field: string; value: string; as_of: string }>(
    "SELECT account_id, field, value, to_char(as_of, 'YYYY-MM-DD') AS as_of FROM connector_readings WHERE id = $1 AND status = 'held'", [id]);
  const a = r && (await account(r.account_id));
  if (!a) return "הקריאה כבר טופלה";
  const error = await store(a, r.field, Number(r.value), r.as_of);
  if (!error) await q("UPDATE connector_readings SET status = 'saved' WHERE id = $1", [id]);
  return error;
}

export interface StoredReading { id: number; account: string; currency: string; field: string; value: number; previous: number | null; as_of: string; site: string; status: string; read_at: Date }

export async function readings(where: "held" | "all"): Promise<StoredReading[]> {
  const rows = await q<Omit<StoredReading, "value" | "previous"> & { value: string; previous: string | null }>(
    `SELECT r.id, a.name AS account, a.currency, r.field, r.value, r.previous, to_char(r.as_of, 'YYYY-MM-DD') AS as_of, r.site, r.status, r.read_at
     FROM connector_readings r JOIN investment_accounts a ON a.id = r.account_id
     ${where === "held" ? "WHERE r.status = 'held'" : ""} ORDER BY r.id DESC LIMIT 20`,
  );
  return rows.map((r) => ({ ...r, value: Number(r.value), previous: r.previous === null ? null : Number(r.previous) }));
}
export const heldReadings = () => readings("held");

export const readingLabel = (r: Pick<StoredReading, "field" | "currency">, n: number) =>
  r.field === "shares" ? `${n.toLocaleString("he-IL", { maximumFractionDigits: 3 })} מניות` : r.currency === "USD" ? `\u2066$${Math.round(n).toLocaleString("en-US")}\u2069` : ils(n);
