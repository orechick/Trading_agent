import { trackRates } from "./loans";
import { saveWealthSnapshot } from "./wealth";
import { q, q1, setSetting } from "./db";
import { addMonths, currentMonth } from "./format";
import { applyIncomeRule, applyIncomeKinds } from "./income";
import { linkOpenDocuments } from "./documents";
import { RULE_MATCH } from "./rules";
import { flexConfigured, syncFlex, syncShares } from "./investments";

const API = "https://input.riseup.co.il/api/external";

interface RiseupTx {
  transactionId: string;
  transactionDate: string;
  billingDate?: string | null;
  businessName?: string | null;
  amount: number;
  isIncome: boolean;
  cashflowDate: string;
  categoryLabel?: string | null;
  expenseType?: string | null;
  actualType?: string | null;
  source?: string | null;
  sourceType?: string | null;
  accountNumberHash?: string | null;
  isExcluded?: boolean;
  isInstallment?: boolean;
}

export const riseupConfigured = () => Boolean(process.env.RISEUP_PAT);

async function riseup<T>(path: string): Promise<T> {
  const pat = process.env.RISEUP_PAT;
  if (!pat) throw new Error("RISEUP_PAT is not set");
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${API}${path}`, {
      headers: { Authorization: `Bearer ${pat}`, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(45_000),
    });
    if (res.status === 429 && attempt < 3) {
      const wait = Number(res.headers.get("Retry-After")) || 5;
      await new Promise((r) => setTimeout(r, Math.min(wait, 30) * 1000));
      continue;
    }
    if (!res.ok) throw new Error(`RiseUp ${path} → ${res.status} ${(await res.text()).slice(0, 160)}`);
    return (await res.json()) as T;
  }
}

async function upsertTransactions(txs: RiseupTx[]): Promise<void> {
  if (!txs.length) return;
  const rows = txs.map((t) => ({
    transaction_id: t.transactionId,
    tx_date: t.transactionDate.slice(0, 10),
    billing_date: t.billingDate ? t.billingDate.slice(0, 10) : null,
    business_name: (t.businessName ?? "").trim(),
    amount: t.amount,
    is_income: t.isIncome,
    cashflow_month: t.cashflowDate,
    category: t.categoryLabel?.trim() || t.expenseType?.trim() || "אחר",
    expense_type: t.expenseType?.trim() ?? null,
    actual_type: t.actualType ?? null,
    source: t.source ?? null,
    source_type: t.sourceType ?? null,
    account_hash: t.accountNumberHash ?? null,
    is_excluded: Boolean(t.isExcluded),
    is_installment: Boolean(t.isInstallment),
    raw: t,
  }));
  await q(
    `INSERT INTO transactions (transaction_id, tx_date, billing_date, business_name, amount, is_income, cashflow_month,
        category, expense_type, actual_type, source, source_type, account_hash, is_excluded, is_installment, raw, synced_at)
     SELECT r.transaction_id, r.tx_date, r.billing_date, r.business_name, r.amount, r.is_income, r.cashflow_month,
        r.category, r.expense_type, r.actual_type, r.source, r.source_type, r.account_hash, r.is_excluded, r.is_installment, r.raw, now()
     FROM jsonb_to_recordset($1::jsonb) AS r(transaction_id text, tx_date date, billing_date date, business_name text,
        amount numeric, is_income boolean, cashflow_month text, category text, expense_type text, actual_type text,
        source text, source_type text, account_hash text, is_excluded boolean, is_installment boolean, raw jsonb)
     ON CONFLICT (transaction_id) DO UPDATE SET
        tx_date = EXCLUDED.tx_date, billing_date = EXCLUDED.billing_date, business_name = EXCLUDED.business_name,
        amount = EXCLUDED.amount, is_income = EXCLUDED.is_income, cashflow_month = EXCLUDED.cashflow_month,
        category = EXCLUDED.category, expense_type = EXCLUDED.expense_type, actual_type = EXCLUDED.actual_type,
        source = EXCLUDED.source, source_type = EXCLUDED.source_type, account_hash = EXCLUDED.account_hash,
        is_excluded = EXCLUDED.is_excluded, is_installment = EXCLUDED.is_installment, raw = EXCLUDED.raw, synced_at = now()
     WHERE transactions.raw IS DISTINCT FROM EXCLUDED.raw`,
    [JSON.stringify(rows)],
  );
}

/** Re-applies the business rules. Manual tags (business_source = 'manual') always win. */
export async function applyBusinessRules(): Promise<void> {
  await q(
    `INSERT INTO tx_meta (transaction_id, is_business, business_source)
     SELECT t.transaction_id, true, 'rule' FROM transactions t
     WHERE EXISTS (
       SELECT 1 FROM business_rules r WHERE ${RULE_MATCH})
     ON CONFLICT (transaction_id) DO UPDATE SET is_business = true, business_source = 'rule', updated_at = now()
       WHERE tx_meta.business_source IS DISTINCT FROM 'manual'`,
  );
  await q(
    `UPDATE tx_meta m SET is_business = NULL, business_source = NULL, updated_at = now()
     FROM transactions t
     WHERE t.transaction_id = m.transaction_id AND m.business_source = 'rule' AND NOT EXISTS (
       SELECT 1 FROM business_rules r WHERE ${RULE_MATCH})`,
  );
  await applyIncomeRule();
  await applyIncomeKinds();
  await linkOpenDocuments();
}

/** Runs `work` over `items`, a few at a time, and keeps the order of the results. */
async function inParallel<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await work(items[i]);
      }
    }),
  );
  return results;
}

async function saveSnapshot(kind: string, path: string): Promise<void> {
  const data = await riseup<unknown>(path);
  await q(
    `INSERT INTO snapshots (kind, data, synced_at) VALUES ($1, $2::jsonb, now())
     ON CONFLICT (kind) DO UPDATE SET data = EXCLUDED.data, synced_at = now()`,
    [kind, JSON.stringify(data)],
  );
}

export interface SyncResult {
  ok: boolean;
  months: string[];
  txCount: number;
  message: string;
}

let running: Promise<SyncResult> | null = null;

/** Pulls `monthsBack` cashflow months (plus the next one, where RiseUp already places postponed charges). */
export function syncRiseup(monthsBack = 3): Promise<SyncResult> {
  if (!running) running = doSync(monthsBack).finally(() => (running = null));
  return running;
}

async function doSync(monthsBack: number): Promise<SyncResult> {
  const now = currentMonth();
  const months = Array.from({ length: monthsBack + 1 }, (_, i) => addMonths(now, 1 - i)).reverse();
  const log = await q1<{ id: number }>("INSERT INTO sync_log (months) VALUES ($1) RETURNING id", [months.join(",")]);
  let txCount = 0;
  const problems: string[] = [];
  try {
    const snapshots: [string, string][] = [
      ["balances", "/balances/current"],
      ["mortgage", "/mortgages"],
      ["loans", "/loans"],
      ["savings", "/savings"],
      ["investments", "/investments"],
      ["benchmarks", "/benchmarks"],
      ["budget", "/budget/current"],
    ];
    const [fetched] = await Promise.all([
      inParallel(months, 4, async (m) => (await riseup<{ transactions: RiseupTx[] }>(`/transactions?cashflowMonth=${m}`)).transactions),
      inParallel(snapshots, 3, async ([kind, path]) => {
        try {
          await saveSnapshot(kind, path);
        } catch (e) {
          problems.push(`${kind}: ${(e as Error).message}`);
        }
      }),
    ]);
    // Written oldest month first, so a transaction that moved between months ends up under its latest one.
    for (const [i, m] of months.entries()) {
      // A transaction RiseUp moved to another month or deleted must not linger under this month.
      await q("DELETE FROM transactions WHERE cashflow_month = $1 AND transaction_id <> ALL($2::text[])", [
        m,
        fetched[i].map((t) => t.transactionId),
      ]);
      await upsertTransactions(fetched[i]);
      txCount += fetched[i].length;
    }
    await applyBusinessRules();
    const message = problems.length ? `חלקי — ${problems.join("; ")}` : "הסנכרון הושלם";
    await q("UPDATE sync_log SET finished_at = now(), ok = true, tx_count = $2, message = $3 WHERE id = $1", [
      log!.id,
      txCount,
      message,
    ]);
    return { ok: true, months, txCount, message };
  } catch (e) {
    const message = (e as Error).message;
    await q("UPDATE sync_log SET finished_at = now(), ok = false, tx_count = $2, message = $3 WHERE id = $1", [
      log!.id,
      txCount,
      message,
    ]);
    return { ok: false, months, txCount, message };
  }
}

export async function lastSync() {
  return q1<{ started_at: Date; finished_at: Date | null; ok: boolean | null; tx_count: number | null; message: string | null }>(
    "SELECT started_at, finished_at, ok, tx_count, message FROM sync_log WHERE finished_at IS NOT NULL ORDER BY id DESC LIMIT 1",
  );
}

/** True while a sync that started recently has not finished. */
export async function syncRunning(): Promise<boolean> {
  return Boolean(await q1("SELECT 1 AS x FROM sync_log WHERE finished_at IS NULL AND started_at > now() - interval '3 minutes' LIMIT 1"));
}

/** The daily job: RiseUp, then IBKR when it is connected. IBKR's result is kept for the settings page. */
export async function dailySync(): Promise<void> {
  await syncIfStale(6);
  const problems = await syncShares().catch((e) => [(e as Error).message]);
  if (problems.length) console.error("[hub] share prices:", problems.join("; "));
  if (flexConfigured()) {
    try {
      await setSetting("ibkr_status", { ok: true, message: await syncFlex(), at: new Date().toISOString() });
    } catch (e) {
      await setSetting("ibkr_status", { ok: false, message: (e as Error).message, at: new Date().toISOString() });
    }
  }
  await trackRates().catch((e) => console.error("[hub] loan rates:", e));
  await saveWealthSnapshot().catch((e) => console.error("[hub] wealth snapshot:", e));
}

/** Used by the background timer: the first run backfills two years, later runs refresh recent months. */
export async function syncIfStale(maxAgeHours = 6): Promise<void> {
  if (!riseupConfigured()) return;
  const running = await q1(
    "SELECT 1 AS x FROM sync_log WHERE finished_at IS NULL AND started_at > now() - interval '6 minutes' LIMIT 1",
  );
  if (running) return;
  const last = await q1<{ finished_at: Date }>(
    "SELECT finished_at FROM sync_log WHERE ok = true ORDER BY id DESC LIMIT 1",
  );
  if (!last) await syncRiseup(24);
  else if (Date.now() - new Date(last.finished_at).getTime() > maxAgeHours * 3_600_000) await syncRiseup(3);
}
