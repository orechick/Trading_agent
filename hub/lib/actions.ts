"use server";

import { DOC_TYPES, insertDocument, isBusinessTx, matchTransaction } from "./documents";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { q, q1, setSetting } from "./db";
import { SESSION_COOKIE, safeEqual, sessionToken } from "./auth";
import { applyBusinessRules, syncRiseup } from "./sync";
import { isMonth, today } from "./format";
import { extractDocument } from "./ocr";
import { ibkrAccount, usdIls } from "./backend";
import { getSetting } from "./db";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const numOf = (f: FormData, k: string) => {
  const n = Number(str(f, k).replace(/,/g, ""));
  return Number.isFinite(n) ? n : NaN;
};
const intOrNull = (f: FormData, k: string) => {
  const n = parseInt(str(f, k), 10);
  return Number.isInteger(n) ? n : null;
};
const done = () => revalidatePath("/", "layout");

async function guard() {
  const expected = await sessionToken();
  if (!expected) {
    if (process.env.NODE_ENV !== "production") return;
    throw new Error("unauthorized");
  }
  const cookie = (await cookies()).get(SESSION_COOKIE)?.value ?? "";
  if (!safeEqual(cookie, expected)) throw new Error("unauthorized");
}

// ---------- auth ----------
export async function login(_prev: string | null, f: FormData): Promise<string | null> {
  const expected = process.env.HUB_PASSWORD;
  if (!expected || !safeEqual(str(f, "password"), expected)) {
    await new Promise((r) => setTimeout(r, 600));
    return "סיסמה שגויה";
  }
  (await cookies()).set(SESSION_COOKIE, (await sessionToken())!, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * 60,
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
  await syncRiseup(months);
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
  const field = str(f, "field") === "category" ? "category" : "business_name";
  const pattern = str(f, "pattern");
  if (pattern.length < 2) return;
  await q("INSERT INTO business_rules (field, pattern) VALUES ($1, $2) ON CONFLICT DO NOTHING", [field, pattern]);
  await applyBusinessRules();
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

export async function addScenario(f: FormData) {
  await guard();
  const name = str(f, "name");
  if (!name) return;
  const inc = numOf(f, "income_pct");
  const exp = numOf(f, "expense_pct");
  await q("INSERT INTO scenarios (name, income_pct, expense_pct, notes) VALUES ($1,$2,$3,$4)", [
    name,
    Number.isFinite(inc) ? inc : 0,
    Number.isFinite(exp) ? exp : 0,
    str(f, "notes") || null,
  ]);
  done();
}

export async function deleteScenario(f: FormData) {
  await guard();
  await q("DELETE FROM scenarios WHERE id = $1", [intOrNull(f, "id")]);
  done();
}

export async function addProject(f: FormData) {
  await guard();
  const name = str(f, "name");
  if (!name) return;
  const budget = numOf(f, "budget");
  const start = str(f, "start_month");
  const end = str(f, "end_month");
  await q("INSERT INTO projects (name, budget, start_month, end_month, notes) VALUES ($1,$2,$3,$4,$5)", [
    name,
    budget > 0 ? budget : 0,
    isMonth(start) ? start : null,
    isMonth(end) ? end : null,
    str(f, "notes") || null,
  ]);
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
const KINDS = ["brokerage", "pension", "gemel", "hishtalmut", "gemel_invest", "savings_policy", "deposit", "real_estate", "other"];

async function fxRate(currency: string): Promise<number | null> {
  if (currency === "ILS") return 1;
  if (currency !== "USD") return null;
  const live = await usdIls();
  if (live) {
    await setSetting("usd_ils", live);
    return live;
  }
  const saved = await getSetting<number | null>("usd_ils", null);
  return saved;
}

export async function addAccount(f: FormData) {
  await guard();
  const name = str(f, "name");
  if (!name) return;
  const kind = KINDS.includes(str(f, "kind")) ? str(f, "kind") : "other";
  const currency = str(f, "currency") === "USD" ? "USD" : "ILS";
  const liquid = ["brokerage", "deposit", "gemel_invest", "savings_policy"].includes(kind);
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

async function writeSnapshot(accountId: number, value: number, currency: string, asOf: string, source: string): Promise<string | null> {
  const rate = await fxRate(currency);
  if (!rate) return "חסר שער דולר — יש להזין אותו בהגדרות";
  await q(
    `INSERT INTO investment_snapshots (account_id, as_of, value, value_ils, source) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (account_id, as_of) DO UPDATE SET value = EXCLUDED.value, value_ils = EXCLUDED.value_ils, source = EXCLUDED.source`,
    [accountId, asOf, value, value * rate, source],
  );
  return null;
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

export async function archiveAccount(f: FormData) {
  await guard();
  const id = intOrNull(f, "id");
  await q("UPDATE tx_meta SET invest_account_id = NULL WHERE invest_account_id = $1", [id]);
  await q("UPDATE investment_accounts SET active = false WHERE id = $1", [id]);
  done();
}

/** Records today's IBKR net liquidation from the Trading Agent backend — only when its gateway is really connected. */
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
  await q("UPDATE documents SET transaction_id = $2 WHERE id = $1", [id, tx]);
  if (tx) {
    await q(
      `UPDATE documents d SET is_business = true FROM tx_meta m
       WHERE d.id = $1 AND m.transaction_id = $2 AND m.is_business`,
      [id, tx],
    );
  }
  done();
}

export async function deleteDocument(f: FormData) {
  await guard();
  await q("DELETE FROM documents WHERE id = $1", [intOrNull(f, "id")]);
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
