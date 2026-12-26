import { createHash, randomBytes } from "node:crypto";
import { safeEqual } from "./auth";
import { sharePrice } from "./backend";
import { q, q1 } from "./db";
import { ils, today } from "./format";
import { shareDrift, writeSnapshot } from "./investments";

const hash = (code: string) => createHash("sha256").update(code).digest("hex");

export const SCOPES = {
  ingest: "Muse: שליחת נתונים ומסמכים",
  household: "סוכן ההשקעות: קריאת התמונה הכוללת",
} as const;
export type Scope = keyof typeof SCOPES;

export async function createConnectorToken(name: string, scope: Scope): Promise<string> {
  const code = `hubc_${randomBytes(32).toString("base64url")}`;
  await q("INSERT INTO connector_tokens (name, hash, scope) VALUES ($1, $2, $3)", [name, hash(code), scope]);
  return code;
}

/** The name of the live code the request carries, when that code has this scope. */
async function codeName(req: Request, scope: Scope): Promise<string | null> {
  const code = /^Bearer\s+(hubc_[\w-]{43})$/i.exec(req.headers.get("authorization") ?? "")?.[1];
  if (!code) return null;
  return (await q1<{ name: string }>("UPDATE connector_tokens SET last_used_at = now() WHERE hash = $1 AND scope = $2 RETURNING name", [hash(code), scope]))?.name ?? null;
}

/** Who is calling an agent endpoint: a code with this scope, or the Hub's own bridge token. */
export async function agentCaller(req: Request, scope: Scope): Promise<string | null> {
  const name = await codeName(req, scope);
  if (name) return `code:${name}`;
  const token = process.env.BRIDGE_TOKEN;
  const given = [req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "", req.headers.get("x-hub-token") ?? ""];
  return token && given.some((g) => safeEqual(g, token)) ? "bridge" : null;
}

interface Account { id: number; currency: string; symbol: string | null; shares: string | null; last: string | null; last_on: string | null }

async function store(a: Account, field: string, value: number, asOf: string, source: string, details: object | null = null): Promise<string | null> {
  if (field === "value") return writeSnapshot(a.id, value, a.currency, asOf, source, { details });
  const quote = a.symbol ? await sharePrice(a.symbol) : null;
  if (!quote) return `לא התקבל מחיר עבור ${a.symbol ?? "המניה"}`;
  const shares = Math.max(0, value + (await shareDrift(a.id, asOf)).net);
  const error = await writeSnapshot(a.id, shares * quote.price, a.currency, quote.asOf > today() ? today() : quote.asOf, "market");
  if (!error) await q("UPDATE investment_accounts SET shares = $2, shares_estimated = false, verified_on = $3 WHERE id = $1", [a.id, shares, asOf]);
  return error;
}

const account = (id: number) =>
  q1<Account>(
    `SELECT a.id, a.currency, a.symbol, a.shares, s.value AS last, to_char(s.as_of, 'YYYY-MM-DD') AS last_on FROM investment_accounts a
     LEFT JOIN LATERAL (SELECT value, as_of FROM investment_snapshots WHERE account_id = a.id ORDER BY as_of DESC LIMIT 1) s ON true
     WHERE a.id = $1 AND a.active`,
    [id],
  );

/** The user confirmed a held number. */
export async function applyReading(id: number | null): Promise<string | null> {
  const r = await q1<{ account_id: number; field: string; value: string; as_of: string; source: string; details: object | null }>(
    "SELECT account_id, field, value, source, details, to_char(as_of, 'YYYY-MM-DD') AS as_of FROM connector_readings WHERE id = $1 AND status = 'held'", [id]);
  const a = r && (await account(r.account_id));
  if (!a) return "הקריאה כבר טופלה";
  const error = await store(a, r.field, Number(r.value), r.as_of, r.source, r.details);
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
