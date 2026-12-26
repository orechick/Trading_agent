"use server";

import { DOC_TYPES, insertDocument, isBusinessTx, matchTransaction } from "./documents";
import { createHash } from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { getSetting, q, q1, setSetting, transaction } from "./db";
import { homeData, refreshHome } from "./home";
import { LOAN_KINDS } from "./loans";
import { SESSION_COOKIE, SESSION_DAYS, authConfigured, newSession, safeEqual, validSession } from "./auth";
import { applyBusinessRules, syncRiseup, syncRunning } from "./sync";
import { currentMonth, isMonth, today } from "./format";
import { INCOME_KINDS } from "./income";
import { COMMON } from "./rules";
import { extractDocument } from "./ocr";
import { findMatches } from "./matches";
import { SCOPES, applyReading, createConnectorToken, type Scope } from "./connector";
import { audit } from "./vault";
import { ibkrAccount, sharePrice } from "./backend";
import { KINDS, LIQUID_KINDS, flexConfigured, isSymbol, syncFlex, writeSnapshot } from "./investments";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const numOf = (f: FormData, k: string) => {
  const n = Number(str(f, k).replace(/,/g, ""));
  return Number.isFinite(n) ? n : NaN;
};
const intOrNull = (f: FormData, k: string) => {
  const n = parseInt(str(f, k), 10);
  return Number.isInteger(n) ? n : null;
};
/** A 0–100 percentage; an empty or invalid field means fully recognised. */
const percent = (f: FormData, k: string) => {
  const n = str(f, k) === "" ? 100 : numOf(f, k);
  return n >= 0 && n <= 100 ? n : 100;
};
const done = () => revalidatePath("/", "layout");

async function guard() {
  if (!authConfigured()) {
    if (process.env.NODE_ENV !== "production") return;
    throw new Error("unauthorized");
  }
  if (!(await validSession((await cookies()).get(SESSION_COOKIE)?.value))) throw new Error("unauthorized");
}

// ---------- auth ----------
const LOGIN_TRIES = 6;

/** Six wrong passwords from one address lock it for 15 minutes; a hundred from anywhere within an hour lock everyone. */
export async function login(_prev: string | null, f: FormData): Promise<string | null> {
  const head = await headers();
  const address = head.get("x-vercel-forwarded-for") ?? head.get("x-real-ip") ?? head.get("x-forwarded-for")?.split(",")[0] ?? "unknown";
  const who = createHash("sha256").update(`${address}:${process.env.SESSION_SECRET ?? ""}`).digest("hex").slice(0, 24);
  const [fails] = await q<{ mine: string; everyone: string }>(
    `SELECT count(*) FILTER (WHERE who = $1 AND at > now() - interval '15 minutes') AS mine, count(*) FILTER (WHERE at > now() - interval '1 hour') AS everyone FROM login_failures`, [who]);
  if (Number(fails.mine) >= LOGIN_TRIES || Number(fails.everyone) >= 100) return "יותר מדי ניסיונות. נסו שוב בעוד רבע שעה";
  const expected = process.env.HUB_PASSWORD;
  if (!expected || !safeEqual(str(f, "password"), expected)) {
    await q("INSERT INTO login_failures (who) VALUES ($1)", [who]);
    await audit("כניסה", "login-failed", null, `מקור ${who.slice(0, 6)}`);
    await new Promise((r) => setTimeout(r, 600));
    return "סיסמה שגויה";
  }
  await q("DELETE FROM login_failures WHERE who = $1 OR at < now() - interval '1 day'", [who]);
  await audit("משתמש", "login");
  (await cookies()).set(SESSION_COOKIE, (await newSession())!, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * SESSION_DAYS,
    path: "/",
  });
  redirect("/");
}

export async function logout() {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}

// ---------- sync / settings ----------
export async function syncNow(f: FormData) {
  await guard();
  const months = Math.min(36, Math.max(1, intOrNull(f, "months") ?? 3));
  if (!(await syncRunning())) {
    // The log row is what the page watches, so wait only until it exists and let the sync finish in the background.
    const sync = syncRiseup(months);
    after(() => sync);
    await Promise.race([sync, new Promise((r) => setTimeout(r, 300))]);
  }
  done();
}

export async function saveSettings(f: FormData) {
  await guard();
  const emergency = numOf(f, "emergency_months");
  if (emergency >= 0 && emergency <= 36) await setSetting("emergency_months", emergency);
  const rate = numOf(f, "usd_ils");
  if (rate > 1 && rate < 10) await setSetting("usd_ils", rate);
  done();
}

// ---------- transactions ----------
export async function setBusiness(f: FormData) {
  await guard();
  const id = str(f, "transaction_id");
  const value = str(f, "value");
  if (!id) return;
  await q(
    `INSERT INTO tx_meta (transaction_id, is_business, business_source) VALUES ($1, $2, 'manual')
     ON CONFLICT (transaction_id) DO UPDATE SET is_business = EXCLUDED.is_business, business_source = 'manual', updated_at = now()`,
    [id, value === "1"],
  );
  done();
}

/** Counts a transaction in the cashflow (or leaves it out) regardless of RiseUp; empty goes back to RiseUp's choice. */
export async function setExcluded(f: FormData) {
  await guard();
  const id = str(f, "transaction_id");
  const value = str(f, "value");
  if (!id) return;
  const override = value === "" ? null : value === "1";
  await q(
    `INSERT INTO tx_meta (transaction_id, excluded_override, override_source) VALUES ($1, $2, 'manual')
     ON CONFLICT (transaction_id) DO UPDATE SET excluded_override = EXCLUDED.excluded_override, override_source = 'manual', updated_at = now()`,
    [id, override],
  );
  done();
}

export async function setIncomeKind(f: FormData) {
  await guard();
  const id = str(f, "transaction_id");
  const kind = str(f, "kind");
  if (!id || !(kind in INCOME_KINDS)) return;
  await q(
    `INSERT INTO tx_meta (transaction_id, income_kind, income_kind_source) VALUES ($1, $2, 'manual')
     ON CONFLICT (transaction_id) DO UPDATE SET income_kind = EXCLUDED.income_kind, income_kind_source = 'manual', updated_at = now()`,
    [id, kind],
  );
  done();
}

export async function setTxProject(f: FormData) {
  await guard();
  const id = str(f, "transaction_id");
  if (!id) return;
  await q(
    `INSERT INTO tx_meta (transaction_id, project_id) VALUES ($1, $2)
     ON CONFLICT (transaction_id) DO UPDATE SET project_id = EXCLUDED.project_id, updated_at = now()`,
    [id, intOrNull(f, "project_id")],
  );
  done();
}

export async function setTxNote(f: FormData) {
  await guard();
  const id = str(f, "transaction_id");
  if (!id) return;
  await q(
    `INSERT INTO tx_meta (transaction_id, note) VALUES ($1, $2)
     ON CONFLICT (transaction_id) DO UPDATE SET note = EXCLUDED.note, updated_at = now()`,
    [id, str(f, "note") || null],
  );
  done();
}

export async function setTxAccount(f: FormData) {
  await guard();
  const id = str(f, "transaction_id");
  if (!id) return;
  await q(
    `INSERT INTO tx_meta (transaction_id, invest_account_id) VALUES ($1, $2)
     ON CONFLICT (transaction_id) DO UPDATE SET invest_account_id = EXCLUDED.invest_account_id, updated_at = now()`,
    [id, intOrNull(f, "account_id")],
  );
  done();
}

// ---------- business rules ----------
export async function addRule(f: FormData) {
  await guard();
  const field = ["category", "business_prefix"].includes(str(f, "field")) ? str(f, "field") : "business_name";
  const pattern = str(f, "pattern");
  if (pattern.length < 2) return;
  await q("INSERT INTO business_rules (field, pattern, label, income_pct, vat_pct) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING", [
    field, pattern, str(f, "label") || null, percent(f, "income_pct"), percent(f, "vat_pct"),
  ]);
  await applyBusinessRules();
  done();
}

export async function addCommonRules(f: FormData) {
  await guard();
  const group = COMMON.find((g) => g.label === str(f, "group"));
  if (!group) return;
  for (const p of group.prefixes) {
    await q("INSERT INTO business_rules (field, pattern, label, income_pct, vat_pct) VALUES ('business_prefix', $1, $2, $3, $4) ON CONFLICT DO NOTHING", [p, group.label, group.income, group.vat]);
  }
  await applyBusinessRules();
  done();
}

export async function updateRule(f: FormData) {
  await guard();
  await q("UPDATE business_rules SET label = $2, income_pct = $3, vat_pct = $4 WHERE id = $1", [
    intOrNull(f, "id"), str(f, "label") || null, percent(f, "income_pct"), percent(f, "vat_pct"),
  ]);
  done();
}

export async function deleteRule(f: FormData) {
  await guard();
  await q("DELETE FROM business_rules WHERE id = $1", [intOrNull(f, "id")]);
  await applyBusinessRules();
  done();
}

// ---------- planning ----------
export async function addSpread(f: FormData) {
  await guard();
  const total = numOf(f, "total");
  const months = intOrNull(f, "months");
  const start = str(f, "start_month");
  const source = str(f, "source_month");
  if (!(total > 0) || !months || months < 1 || months > 120 || !isMonth(start)) return;
  await q(
    "INSERT INTO spreads (title, total, source_month, start_month, months, transaction_id) VALUES ($1,$2,$3,$4,$5,$6)",
    [str(f, "title") || "הכנסה פרוסה", total, isMonth(source) ? source : null, start, months, str(f, "transaction_id") || null],
  );
  done();
}

export async function deleteSpread(f: FormData) {
  await guard();
  await q("DELETE FROM spreads WHERE id = $1", [intOrNull(f, "id")]);
  done();
}

export async function addPlanItem(f: FormData) {
  await guard();
  const amount = numOf(f, "amount");
  const month = str(f, "month");
  const title = str(f, "title");
  if (!(amount > 0) || !isMonth(month) || !title) return;
  const repeat = Math.min(120, Math.max(1, intOrNull(f, "repeat_months") ?? 1));
  await q(
    "INSERT INTO plan_items (title, kind, amount, month, repeat_months, project_id, scenario_id) VALUES ($1,$2,$3,$4,$5,$6,$7)",
    [title, str(f, "kind") === "income" ? "income" : "expense", amount, month, repeat, intOrNull(f, "project_id"), intOrNull(f, "scenario_id")],
  );
  done();
}

export async function deletePlanItem(f: FormData) {
  await guard();
  await q("DELETE FROM plan_items WHERE id = $1", [intOrNull(f, "id")]);
  done();
}

export async function togglePlanItem(f: FormData) {
  await guard();
  await q("UPDATE plan_items SET done = NOT done WHERE id = $1", [intOrNull(f, "id")]);
  done();
}

interface PlanDraft { title: string; kind: "income" | "expense"; amount: number; month: string; repeat: number }

/** Plan items built in the browser. Anything malformed rejects the whole list, so a plan is never saved in part. */
function planDrafts(json: string): PlanDraft[] | null {
  let raw: unknown;
  try {
    raw = JSON.parse(json || "[]");
  } catch {
    return null;
  }
  if (!Array.isArray(raw) || raw.length > 60) return null;
  const out: PlanDraft[] = [];
  for (const r of raw as Record<string, unknown>[]) {
    const amount = Number(r?.amount);
    const repeat = Number(r?.repeat ?? 1);
    const title = String(r?.title ?? "").trim().slice(0, 120);
    if (!title || !(amount > 0 && amount < 1e8) || !isMonth(r?.month) || !Number.isInteger(repeat) || repeat < 1 || repeat > 120) return null;
    out.push({ title, kind: r.kind === "income" ? "income" : "expense", amount: Math.round(amount * 100) / 100, month: r.month, repeat });
  }
  return out;
}

const insertDrafts = (items: PlanDraft[], projectId: number | null, scenarioId: number | null) =>
  q(
    `INSERT INTO plan_items (title, kind, amount, month, repeat_months, project_id, scenario_id)
     SELECT r.title, r.kind, r.amount, r.month, r.repeat, $2, $3
     FROM jsonb_to_recordset($1::jsonb) AS r(title text, kind text, amount numeric, month text, repeat int)`,
    [JSON.stringify(items), projectId, scenarioId],
  );

/** Saves what the "what if" panel shows as a scenario that can be compared and opened later. */
export async function saveWhatIf(_prev: string | null, f: FormData): Promise<string | null> {
  await guard();
  const name = str(f, "name");
  const items = planDrafts(str(f, "items"));
  const inc = numOf(f, "income_pct");
  const exp = numOf(f, "expense_pct");
  if (!name) return "צריך לתת שם לתרחיש";
  if (!items || !(Math.abs(inc) <= 100) || !(Math.abs(exp) <= 100)) return "אחד הערכים לא תקין";
  const row = await q1<{ id: number }>("INSERT INTO scenarios (name, income_pct, expense_pct) VALUES ($1,$2,$3) RETURNING id", [name, inc, exp]);
  await insertDrafts(items, null, row!.id);
  done();
  return `התרחיש ״${name}״ נשמר ונוסף לטבלת ההשוואה`;
}

/** Adds suggested items to the plan in one go. */
export async function addPlanItems(f: FormData) {
  await guard();
  const items = planDrafts(str(f, "items"));
  if (!items?.length) return;
  await insertDrafts(items, null, null);
  done();
}

/** Saves the funding option chosen in the project planner, for a new project or for an existing one without a plan. */
export async function saveProjectPlan(_prev: string | null, f: FormData): Promise<string | null> {
  await guard();
  const items = planDrafts(str(f, "items"));
  if (!items?.length) return "אין תכנית לשמירה";
  let id = intOrNull(f, "project_id");
  const name = str(f, "name");
  const budget = numOf(f, "budget");
  const start = str(f, "start_month");
  const end = str(f, "end_month");
  if (!(budget > 0) || !isMonth(start) || !isMonth(end)) return "חסרים תקציב או חודש";
  if (id) {
    const found = await q1("UPDATE projects SET budget = $2, start_month = $3, end_month = $4 WHERE id = $1 RETURNING id", [id, budget, start, end]);
    if (!found) return "הפרויקט לא נמצא";
    await q("DELETE FROM plan_items WHERE project_id = $1 AND NOT done", [id]);
  } else {
    if (!name) return "צריך לתת שם לפרויקט";
    id = (await q1<{ id: number }>("INSERT INTO projects (name, budget, start_month, end_month) VALUES ($1,$2,$3,$4) RETURNING id", [name, budget, start, end]))!.id;
  }
  await insertDrafts(items, id, null);
  done();
  return "התכנית נשמרה ונכנסה לתזרים השנתי";
}

export async function deleteScenario(f: FormData) {
  await guard();
  await q("DELETE FROM scenarios WHERE id = $1", [intOrNull(f, "id")]);
  done();
}

export async function setProjectStatus(f: FormData) {
  await guard();
  const status = str(f, "status");
  if (!["planned", "active", "done"].includes(status)) return;
  await q("UPDATE projects SET status = $2 WHERE id = $1", [intOrNull(f, "id"), status]);
  done();
}

export async function deleteProject(f: FormData) {
  await guard();
  const id = intOrNull(f, "id");
  await q("UPDATE tx_meta SET project_id = NULL WHERE project_id = $1", [id]);
  await q("UPDATE documents SET project_id = NULL WHERE project_id = $1", [id]);
  await q("DELETE FROM projects WHERE id = $1", [id]);
  done();
}

// ---------- investments ----------
export async function addAccount(f: FormData) {
  await guard();
  const name = str(f, "name");
  if (!name) return;
  const kind = KINDS.includes(str(f, "kind")) ? str(f, "kind") : "other";
  const currency = str(f, "currency") === "USD" ? "USD" : "ILS";
  const liquid = LIQUID_KINDS.includes(kind);
  const deposit = numOf(f, "monthly_deposit");
  const cap = numOf(f, "yearly_cap");
  const row = await q1<{ id: number }>(
    `INSERT INTO investment_accounts (name, provider, kind, owner, currency, liquid, monthly_deposit, yearly_cap, notes, opened_on)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [name, str(f, "provider"), kind, str(f, "owner"), currency, liquid, deposit > 0 ? deposit : 0, cap > 0 ? cap : null, str(f, "notes") || null,
      /^\d{4}-\d{2}-\d{2}$/.test(str(f, "opened_on")) ? str(f, "opened_on") : null],
  );
  const value = numOf(f, "value");
  if (row && value >= 0 && str(f, "value") !== "") await writeSnapshot(row.id, value, currency, today(), "manual");
  done();
}

export async function addSnapshot(f: FormData) {
  await guard();
  const id = intOrNull(f, "account_id");
  const value = numOf(f, "value");
  const asOf = /^\d{4}-\d{2}-\d{2}$/.test(str(f, "as_of")) ? str(f, "as_of") : today();
  if (!id || !(value >= 0)) return;
  const account = await q1<{ currency: string }>("SELECT currency FROM investment_accounts WHERE id = $1", [id]);
  if (!account) return;
  await writeSnapshot(id, value, account.currency, asOf, "manual");
  done();
}

/** Updates many accounts from one report: fields named value_<account id>; empty ones are left alone. */
export async function bulkSnapshots(_prev: string | null, f: FormData): Promise<string | null> {
  await guard();
  const asOf = str(f, "as_of");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf) || asOf > today()) return "תאריך הדוח לא תקין";
  const accounts = await q<{ id: number; currency: string }>("SELECT id, currency FROM investment_accounts WHERE active");
  let saved = 0;
  for (const a of accounts) {
    const value = numOf(f, `value_${a.id}`);
    if (str(f, `value_${a.id}`) === "" || !(value >= 0)) continue;
    const error = await writeSnapshot(a.id, value, a.currency, asOf, "manual");
    if (error) return error;
    saved++;
  }
  done();
  return saved ? `עודכנו ${saved} חשבונות` : "לא הוזן אף שווי";
}

export async function updateAccount(f: FormData) {
  await guard();
  const id = intOrNull(f, "id");
  const deposit = numOf(f, "monthly_deposit");
  const cap = numOf(f, "yearly_cap");
  const opened = /^\d{4}-\d{2}-\d{2}$/.test(str(f, "opened_on")) ? str(f, "opened_on") : null;
  await q("UPDATE investment_accounts SET monthly_deposit = $2, yearly_cap = $3, opened_on = coalesce($4::date, opened_on) WHERE id = $1", [
    id,
    deposit > 0 ? deposit : 0,
    cap > 0 ? cap : null,
    opened,
  ]);
  done();
}

/** Sets how many shares an account holds; from then on its value follows the live price. */
export async function setShares(_prev: string | null, f: FormData): Promise<string | null> {
  await guard();
  const id = intOrNull(f, "id");
  const symbol = str(f, "symbol").toUpperCase();
  const shares = numOf(f, "shares");
  if (!isSymbol(symbol)) return "סימול המניה לא תקין";
  if (!(shares > 0) || shares > 1e8) return "יש להזין מספר מניות";
  const quote = await sharePrice(symbol);
  if (!quote) return `לא התקבל מחיר עבור ${symbol}`;
  const row = await q1<{ id: number }>("UPDATE investment_accounts SET symbol = $2, shares = $3, shares_estimated = false, verified_on = NULL WHERE id = $1 AND currency = 'USD' RETURNING id", [id, symbol, shares]);
  if (!row) return "אפשר רק בחשבון דולרי";
  const error = await writeSnapshot(row.id, shares * quote.price, "USD", quote.asOf > today() ? today() : quote.asOf, "market");
  if (error) return error;
  done();
  return `נשמר: ${shares.toLocaleString()} × $${quote.price.toFixed(2)}`;
}

/** The home's estimated value: one real-estate account, created the first time. */
export async function setHomeValue(_prev: string | null, f: FormData): Promise<string | null> {
  await guard();
  const value = numOf(f, "value");
  if (!(value >= 50_000 && value < 1e9)) return "יש להזין שווי בשקלים, למשל 3,200,000";
  const row =
    (await q1<{ id: number; currency: string }>("SELECT id, currency FROM investment_accounts WHERE active AND kind = 'real_estate' ORDER BY id LIMIT 1")) ??
    (await q1<{ id: number; currency: string }>("INSERT INTO investment_accounts (name, kind, currency, liquid) VALUES ('הדירה', 'real_estate', 'ILS', false) RETURNING id, currency"));
  const error = await writeSnapshot(row!.id, value, row!.currency, today(), "manual");
  if (error) return error;
  done();
  return "נשמר";
}

/** Adds vest dates: one, or a series of equal parts every few months. A date entered again replaces its amount. */
export async function addVests(_prev: string | null, f: FormData): Promise<string | null> {
  await guard();
  const id = intOrNull(f, "account_id");
  const first = str(f, "vest_on");
  const shares = numOf(f, "shares");
  const times = str(f, "times") === "" ? 1 : intOrNull(f, "times");
  const every = str(f, "every") === "" ? 3 : intOrNull(f, "every");
  if (!id || !/^\d{4}-\d{2}-\d{2}$/.test(first) || Number.isNaN(Date.parse(first))) return "חסר תאריך הבשלה";
  if (!(shares > 0 && shares < 1e7)) return "חסר מספר מניות";
  if (!times || times < 1 || times > 40 || !every || every < 1 || every > 24) return "מספר ההבשלות או המרווח לא תקין";
  const rows = await q(
    `INSERT INTO share_vests (account_id, vest_on, shares)
     SELECT a.id, ($2::date + make_interval(months => n * $5))::date, $3 FROM investment_accounts a, generate_series(0, $4::int - 1) n
     WHERE a.id = $1 AND a.kind = 'rsu'
     ON CONFLICT (account_id, vest_on) DO UPDATE SET shares = EXCLUDED.shares RETURNING id`,
    [id, first, shares, times, every],
  );
  done();
  return rows.length ? `נשמרו ${rows.length} הבשלות` : "החשבון לא נמצא";
}

export async function deleteVest(f: FormData) {
  await guard();
  await q("DELETE FROM share_vests WHERE id = $1", [intOrNull(f, "id")]);
  done();
}

/** Records a sale since the broker pull: the share count is fixed, so nothing else would lower it. */
export async function recordSale(_prev: string | null, f: FormData): Promise<string | null> {
  await guard();
  const id = intOrNull(f, "account_id");
  const shares = numOf(f, "shares");
  const on = str(f, "sold_on");
  const price = str(f, "price") === "" ? null : numOf(f, "price");
  if (!(shares > 0)) return "יש להזין מספר מניות";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(on) || Number.isNaN(Date.parse(on)) || on > today()) return "תאריך המכירה לא תקין";
  if (price !== null && !(price > 0 && price < 1e5)) return "המחיר לא תקין";
  const message = await transaction(async () => {
    const a = await q1<{ symbol: string; shares: string; verified_on: string; provider: string }>(
      "SELECT symbol, shares, provider, to_char(verified_on, 'YYYY-MM-DD') AS verified_on FROM investment_accounts WHERE id = $1 AND active AND kind = 'rsu' AND verified_on IS NOT NULL FOR UPDATE", [id]);
    if (!a) return "אפשר לרשום מכירה רק אחרי שמספר המניות אומת";
    if (on <= a.verified_on) return `המספר מ-${a.provider || "הברוקר"} כבר כולל מכירות עד ${a.verified_on.split("-").reverse().join(".")}`;
    if (shares > Number(a.shares)) return `יש רק ${Number(a.shares).toLocaleString()} מניות`;
    const row = await q1<{ id: number }>(
      "INSERT INTO rsu_sales (account_id, sale_ref, sold_on, shares, price) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (account_id, sale_ref) DO NOTHING RETURNING id",
      [id, `manual:${on}:${shares}:${price ?? ""}`, on, shares, price]);
    if (!row) return "המכירה הזאת כבר רשומה";
    await q("UPDATE investment_accounts SET shares = shares - $2 WHERE id = $1", [id, shares]);
    await revalue(id!);
    return null;
  }).catch((e) => {
    console.error("[hub] sale:", e);
    return "המכירה לא נרשמה, כי לא התקבל מחיר למניה. אפשר לנסות שוב בעוד כמה דקות";
  });
  if (message) return message;
  done();
  return "המכירה נרשמה, והשווי עודכן";
}

/** Values the account again after its share count changed. */
async function revalue(id: number): Promise<void> {
  const a = (await q1<{ symbol: string; shares: string }>("SELECT symbol, shares FROM investment_accounts WHERE id = $1", [id]))!;
  const last = await q1<{ value: string; as_of: string }>("SELECT value, to_char(as_of, 'YYYY-MM-DD') AS as_of FROM investment_snapshots WHERE account_id = $1 ORDER BY as_of DESC LIMIT 1", [id]);
  const quote = await sharePrice(a.symbol);
  if (!quote) throw new Error(`no price for ${a.symbol}`);
  const day = quote.asOf > today() ? today() : quote.asOf;
  const error = await writeSnapshot(id, Number(a.shares) * quote.price, "USD", last && last.as_of > day ? last.as_of : day, "market");
  if (error) throw new Error(error);
}

/** Undoes a sale the user typed. Sales from the broker cannot be removed. */
export async function deleteSale(f: FormData) {
  await guard();
  await transaction(async () => {
    const s = await q1<{ account_id: number; shares: string }>("DELETE FROM rsu_sales WHERE account_id = $1 AND sale_ref = $2 AND sale_ref LIKE 'manual:%' RETURNING account_id, shares", [intOrNull(f, "account_id"), str(f, "sale_ref")]);
    if (!s) return;
    await q("UPDATE investment_accounts SET shares = shares + $2 WHERE id = $1", [s.account_id, s.shares]);
    await revalue(s.account_id);
  });
  done();
}

// ---------- goals ----------
export async function saveGoal(_prev: string | null, f: FormData): Promise<string | null> {
  await guard();
  const id = intOrNull(f, "id");
  const name = str(f, "name").slice(0, 80);
  const target = numOf(f, "target");
  const saved = str(f, "saved") === "" ? 0 : numOf(f, "saved");
  const due = str(f, "due_month");
  const account = intOrNull(f, "account_id");
  if (!name) return "חסר שם ליעד";
  if (!(target > 0 && target < 1e9) || !(saved >= 0 && saved < 1e9)) return "הסכום לא תקין";
  if (!isMonth(due) || due <= currentMonth()) return "חודש היעד צריך להיות בעתיד";
  if (id) await q("UPDATE goals SET name = $2, target = $3, saved = $4, due_month = $5, account_id = $6 WHERE id = $1", [id, name, target, saved, due, account]);
  else await q("INSERT INTO goals (name, target, saved, due_month, account_id) VALUES ($1,$2,$3,$4,$5)", [name, target, saved, due, account]);
  done();
  return "היעד נשמר";
}

export async function deleteGoal(f: FormData) {
  await guard();
  await q("DELETE FROM goals WHERE id = $1", [intOrNull(f, "id")]);
  done();
}

export async function archiveAccount(f: FormData) {
  await guard();
  const id = intOrNull(f, "id");
  await q("UPDATE tx_meta SET invest_account_id = NULL WHERE invest_account_id = $1", [id]);
  await q("UPDATE investment_accounts SET active = false WHERE id = $1", [id]);
  done();
}

/** Records today's IBKR net liquidation from the Trading Agent backend — only when its gateway is really connected. */
export async function pullFlex(_prev: string | null, _f: FormData): Promise<string | null> {
  await guard();
  if (!flexConfigured()) return "IBKR עדיין לא חובר";
  let message: string;
  try {
    message = await syncFlex();
    await setSetting("ibkr_status", { ok: true, message, at: new Date().toISOString() });
  } catch (e) {
    message = (e as Error).message;
    await setSetting("ibkr_status", { ok: false, message, at: new Date().toISOString() });
  }
  done();
  return message;
}

export async function pullIbkr(_prev: string | null, f: FormData): Promise<string | null> {
  await guard();
  const id = intOrNull(f, "account_id");
  if (!id) return null;
  const ib = await ibkrAccount();
  if (!ib) return "ה-Trading Agent לא זמין כרגע";
  if (!ib.live) return "ה-IBKR Gateway של ה-Trading Agent לא מחובר (מצב סימולציה) — לא נרשם ערך";
  const err = await writeSnapshot(id, ib.netLiquidation, ib.currency === "USD" ? "USD" : "ILS", today(), "ibkr");
  done();
  return err ?? `עודכן: ${ib.netLiquidation.toLocaleString()} ${ib.currency}`;
}

// ---------- documents ----------
const MAX_FILE = 12 * 1024 * 1024;

export async function uploadDocuments(_prev: string | null, f: FormData): Promise<string | null> {
  await guard();
  const files = f.getAll("files").filter((x): x is File => x instanceof File && x.size > 0);
  if (!files.length) return "לא נבחר קובץ";
  const presetTx = str(f, "transaction_id") || null;
  const presetType = DOC_TYPES.includes(str(f, "doc_type")) ? str(f, "doc_type") : null;
  const business = str(f, "is_business") === "1";
  let saved = 0;
  let linked = 0;
  for (const file of files) {
    if (file.size > MAX_FILE) return `הקובץ ${file.name} גדול מ-12MB`;
    const data = Buffer.from(await file.arrayBuffer());
    const mime = file.type || "application/octet-stream";
    const ocr = await extractDocument(data, mime);
    const txId = presetTx ?? (await matchTransaction(ocr?.amount ?? null, ocr?.date ?? null, [ocr?.vendor, file.name]));
    await insertDocument({
      filename: file.name,
      mime,
      data,
      docType: presetType ?? ocr?.doc_type ?? "receipt",
      vendor: ocr?.vendor ?? null,
      amount: ocr?.amount ?? null,
      docDate: ocr?.date ?? null,
      docNumber: ocr?.doc_number ?? null,
      isBusiness: business || (await isBusinessTx(txId)),
      transactionId: txId,
      ocr,
    });
    saved++;
    if (txId) linked++;
  }
  done();
  return `נשמרו ${saved} מסמכים${linked ? `, ${linked} קושרו לעסקה` : ""}`;
}

export async function updateDocument(f: FormData) {
  await guard();
  const id = intOrNull(f, "id");
  const amount = numOf(f, "amount");
  const date = str(f, "doc_date");
  const expires = str(f, "expires_on");
  const okDate = (s: string) => (/^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
  await q(
    `UPDATE documents SET doc_type = $2, vendor = $3, amount = $4, doc_date = $5, doc_number = $6, expires_on = $7,
        is_business = $8, notes = $9, project_id = $10 WHERE id = $1`,
    [
      id,
      DOC_TYPES.includes(str(f, "doc_type")) ? str(f, "doc_type") : "other",
      str(f, "vendor") || null,
      amount > 0 ? amount : null,
      okDate(date),
      str(f, "doc_number") || null,
      okDate(expires),
      str(f, "is_business") === "1",
      str(f, "notes") || null,
      intOrNull(f, "project_id"),
    ],
  );
  done();
}

export async function linkDocument(f: FormData) {
  await guard();
  const id = intOrNull(f, "id");
  const tx = str(f, "transaction_id") || null;
  // A link the user removes stays removed; one they make is theirs.
  await q("UPDATE documents SET transaction_id = $2, link_locked = $3 WHERE id = $1", [id, tx, !tx]);
  if (tx) {
    await q(
      `UPDATE documents d SET is_business = true FROM tx_meta m
       WHERE d.id = $1 AND m.transaction_id = $2 AND m.is_business`,
      [id, tx],
    );
  }
  done();
}

/** Accepts a suggested charge. A receipt that came without an amount takes it from the charge. */
export async function confirmMatch(f: FormData) {
  await guard();
  const id = intOrNull(f, "id");
  const tx = str(f, "transaction_id");
  if (!id || !tx) return;
  await acceptMatches([{ id, tx }]);
  done();
}

async function acceptMatches(pairs: { id: number; tx: string }[]) {
  for (const { id, tx } of pairs) {
    await q(
      `UPDATE documents d SET transaction_id = t.transaction_id, link_locked = false,
          amount = CASE WHEN d.amount IS NULL AND NOT t.is_installment THEN t.amount ELSE d.amount END,
          is_business = d.is_business OR EXISTS (SELECT 1 FROM tx_meta m WHERE m.transaction_id = t.transaction_id AND m.is_business)
       FROM transactions t WHERE d.id = $1 AND t.transaction_id = $2 AND d.transaction_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM documents x WHERE x.transaction_id = t.transaction_id)`,
      [id, tx],
    );
  }
}

/** Confirms every strong suggestion that was on the screen; one that changed meanwhile is left for the user. */
export async function confirmStrongMatches(f: FormData) {
  await guard();
  const shown = new Set(f.getAll("pair").map(String));
  const strong = (await findMatches()).filter((m) => m.strong && shown.has(`${m.docId}:${m.txId}`));
  await acceptMatches(strong.map((m) => ({ id: m.docId, tx: m.txId })));
  done();
}

/** Remembers that a suggestion was wrong; the next best charge is offered instead. */
export async function rejectMatch(f: FormData) {
  await guard();
  const id = intOrNull(f, "id");
  const tx = str(f, "transaction_id");
  if (!id || !tx) return;
  await q("INSERT INTO link_rejections (document_id, transaction_id) SELECT id, $2 FROM documents WHERE id = $1 ON CONFLICT DO NOTHING", [id, tx]);
  done();
}

/** Marks a policy or licence as renewed: valid for another year, counted from its date or from today if that passed long ago. */
export async function renewDocument(f: FormData) {
  await guard();
  await q("UPDATE documents SET expires_on = (CASE WHEN expires_on < current_date - 60 THEN current_date ELSE expires_on END + interval '1 year')::date WHERE id = $1 AND expires_on IS NOT NULL", [intOrNull(f, "id")]);
  done();
}

export async function snoozeAlert(f: FormData) {
  await guard();
  const key = str(f, "key").slice(0, 300);
  if (!key) return;
  await q("DELETE FROM alert_snoozes WHERE until <= current_date");
  await q("INSERT INTO alert_snoozes (key, until) VALUES ($1, current_date + 30) ON CONFLICT (key) DO UPDATE SET until = EXCLUDED.until", [key]);
  done();
}

export async function deleteDocument(f: FormData) {
  await guard();
  const [gone] = await q<{ id: number; filename: string }>("DELETE FROM documents WHERE id = $1 RETURNING id, filename", [intOrNull(f, "id")]);
  if (gone) await audit("משתמש", "delete", gone.id, gone.filename);
  done();
}

// ---------- savings ----------
export async function setTarget(f: FormData) {
  await guard();
  const scope = str(f, "scope") === "merchant" ? "merchant" : "category";
  const key = str(f, "key");
  const target = numOf(f, "target_monthly");
  if (!key || !(target >= 0)) return;
  await q(
    `INSERT INTO savings_targets (scope, key, target_monthly, note) VALUES ($1,$2,$3,$4)
     ON CONFLICT (scope, key) DO UPDATE SET target_monthly = EXCLUDED.target_monthly, note = EXCLUDED.note`,
    [scope, key, target, str(f, "note") || null],
  );
  done();
}

export async function deleteTarget(f: FormData) {
  await guard();
  await q("DELETE FROM savings_targets WHERE id = $1", [intOrNull(f, "id")]);
  done();
}

// ---------- budgets ----------
export async function setBudget(f: FormData) {
  await guard();
  const category = str(f, "category");
  const monthly = numOf(f, "monthly");
  if (!category) return;
  if (!(monthly > 0)) await q("DELETE FROM category_budgets WHERE category = $1", [category]);
  else await q("INSERT INTO category_budgets (category, monthly) VALUES ($1, $2) ON CONFLICT (category) DO UPDATE SET monthly = EXCLUDED.monthly", [category, monthly]);
  done();
}

/** Sets every unbudgeted category to its typical month, rounded up to the next ₪50. */
export async function budgetsFromTypical(f: FormData) {
  await guard();
  const pairs = f.getAll("pair").map(String);
  for (const p of pairs) {
    const [category, v] = p.split("\u0001");
    const monthly = Math.ceil(Number(v) / 50) * 50;
    if (category && monthly > 0) await q("INSERT INTO category_budgets (category, monthly) VALUES ($1, $2) ON CONFLICT DO NOTHING", [category, monthly]);
  }
  done();
}

/** Drag-and-drop on the annual plan: moves a planned item to another month. */
export async function movePlanItem(id: number, month: string): Promise<void> {
  await guard();
  if (!Number.isInteger(id) || !isMonth(month)) return;
  await q("UPDATE plan_items SET month = $2 WHERE id = $1", [id, month]);
  done();
}

export async function saveTaxSettings(f: FormData) {
  await guard();
  const vat = numOf(f, "vat_rate");
  const adv = numOf(f, "advance_rate");
  const bl = numOf(f, "bl_rate");
  if (vat != null && vat >= 0 && vat < 50) await setSetting("vat_rate", vat);
  if (adv != null && adv >= 0 && adv < 60) await setSetting("advance_rate", adv);
  if (bl != null && bl >= 0 && bl < 40) await setSetting("bl_rate", bl);
  done();
}

// ---------- account connections ----------
/** Returns the new code; it is shown once and only its hash is stored. */
export async function newConnectorToken(_prev: string | null, f: FormData): Promise<string | null> {
  await guard();
  const scope = (Object.keys(SCOPES) as Scope[]).find((x) => x === str(f, "scope")) ?? "ingest";
  const code = await createConnectorToken(str(f, "name").slice(0, 60) || SCOPES[scope].split(":")[0], scope);
  await audit("משתמש", "new-code", null, SCOPES[scope]);
  done();
  return code;
}

export async function revokeConnectorToken(f: FormData) {
  await guard();
  await q("DELETE FROM connector_tokens WHERE id = $1", [intOrNull(f, "id")]);
  done();
}

export async function acceptReading(_prev: string | null, f: FormData): Promise<string | null> {
  await guard();
  const error = await applyReading(intOrNull(f, "id"));
  done();
  return error;
}

export async function rejectReading(f: FormData) {
  await guard();
  await q("UPDATE connector_readings SET status = 'rejected' WHERE id = $1 AND status = 'held'", [intOrNull(f, "id")]);
  done();
}

// ---------- liabilities, home, tax, retirement ----------
const dayOrNull = (f: FormData, k: string) => (/^\d{4}-\d{2}-\d{2}$/.test(str(f, k)) && !Number.isNaN(Date.parse(str(f, k))) ? str(f, k) : null);
const amountOrNull = (f: FormData, k: string) => (str(f, k) !== "" && numOf(f, k) >= 0 ? numOf(f, k) : null);

export async function saveLoan(_prev: string | null, f: FormData): Promise<string | null> {
  await guard();
  const id = intOrNull(f, "id");
  const name = str(f, "name").slice(0, 80);
  if (!name) return "חסר שם";
  const kind = str(f, "kind") in LOAN_KINDS && str(f, "kind") !== "mortgage" ? str(f, "kind") : "other";
  const rate = amountOrNull(f, "rate_pct");
  if (rate !== null && rate > 30) return "הריבית לא נראית נכונה";
  const values = [name, str(f, "lender").slice(0, 60), kind, amountOrNull(f, "balance"), rate, amountOrNull(f, "monthly_payment"), dayOrNull(f, "end_on")];
  if (id) await q("UPDATE loans SET name = $2, lender = $3, kind = $4, balance = $5, rate_pct = $6, monthly_payment = $7, end_on = $8, as_of = current_date, source = 'manual' WHERE id = $1", [id, ...values]);
  else await q("INSERT INTO loans (name, lender, kind, balance, rate_pct, monthly_payment, end_on, as_of) VALUES ($1,$2,$3,$4,$5,$6,$7,current_date)", values);
  done();
  return "נשמר";
}

export async function closeLoan(f: FormData) {
  await guard();
  await q("UPDATE loans SET active = false WHERE id = $1", [intOrNull(f, "id")]);
  done();
}

export async function saveHomeFacts(_prev: string | null, f: FormData): Promise<string | null> {
  await guard();
  const data = await homeData();
  for (const k of ["registeredSqm", "municipalSqm", "gardenSqm", "rooms", "parking"] as const) {
    const n = amountOrNull(f, k);
    if (n !== null && n > 5000) return "אחד השטחים לא נראה נכון";
    data.facts[k] = n;
  }
  for (const k of ["storage", "elevator", "mamad", "condition", "floor", "extension"] as const) data.facts[k] = str(f, k).slice(0, 80) || null;
  await setSetting("home", data);
  const error = await refreshHome("estimate");
  if (error) return error;
  done();
  return "נשמר, והאומדן חושב מחדש";
}

export async function setDeadline(f: FormData) {
  await guard();
  await q("UPDATE deadlines SET done_at = CASE WHEN $2 THEN now() END WHERE key = $1", [str(f, "key"), str(f, "done") === "1"]);
  done();
}

export async function toggleTaxItem(f: FormData) {
  await guard();
  const year = intOrNull(f, "year");
  const key = str(f, "key").slice(0, 40);
  if (!year || !key) return;
  const list = await getSetting<string[]>(`tax_checklist_${year}`, []);
  await setSetting(`tax_checklist_${year}`, list.includes(key) ? list.filter((k) => k !== key) : [...list, key]);
  done();
}

export async function saveRetirement(_prev: string | null, f: FormData): Promise<string | null> {
  await guard();
  const v = { birthYear: intOrNull(f, "birthYear"), age: intOrNull(f, "age"), monthly: numOf(f, "monthly"), factor: numOf(f, "factor") };
  if (!v.birthYear || v.birthYear < 1940 || v.birthYear > 2010) return "חסרה שנת לידה";
  if (!v.age || v.age < 50 || v.age > 75 || !(v.monthly >= 0 && v.monthly < 1e6) || !(v.factor >= 100 && v.factor <= 400)) return "אחד הנתונים לא תקין";
  await setSetting("retirement", v);
  done();
  return "נשמר";
}
