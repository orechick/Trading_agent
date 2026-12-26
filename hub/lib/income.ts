import { q } from "./db";

/**
 * Ayelet's client income reaches the household account as Bank Hapoalim credits. In RiseUp each month's credit is
 * split in two, with the VAT taken out of the cashflow, so an excluded part worth exactly 18/118 of the money that
 * came in marks the whole receipt as hers. Part of a month's fee may come as further Hapoalim or cash credits; they
 * are found by completing the sum the VAT part implies. Other Hapoalim credits are her sporadic income. Credits that
 * RiseUp excludes and no VAT part explains (e.g. a share sale) are never tagged.
 */
const VAT = 18;
const HAPOALIM = /^זיכוי\s*-\s*בנק הפועלים/;
const CASH = /^ה\.?מזומן/;
/** The VAT part is rounded to a shekel, so the total it implies is off by up to about 3.3; fees are round too. */
const TOLERANCE = 7;

export interface Credit { id: string; date: string; month: string; name: string; amount: number; excluded: boolean; split: boolean }
export interface IncomeTag { id: string; source: "vat_split" | "poalim"; group: string | null }

const sum = (xs: Credit[]) => xs.reduce((s, x) => s + x.amount, 0);

/** The subset whose sum is closest to `target`, within the tolerance; undefined when there is none. */
function closestSubset(items: Credit[], target: number): Credit[] | undefined {
  const pool = items.slice(0, 14);
  let best: Credit[] | undefined;
  let bestGap = TOLERANCE;
  for (let mask = 0; mask < 1 << pool.length; mask++) {
    const pick = pool.filter((_, i) => mask & (1 << i));
    const gap = Math.abs(sum(pick) - target);
    if (gap < bestGap || (gap === bestGap && best && pick.length < best.length)) {
      best = pick;
      bestGap = gap;
    }
  }
  return best;
}

export function classifyIncome(credits: Credit[]): IncomeTag[] {
  const tags = new Map<string, IncomeTag>();
  const relevant = credits.filter((c) => HAPOALIM.test(c.name) || CASH.test(c.name));
  for (const vat of relevant.filter((c) => c.split && c.excluded).sort((a, b) => a.amount - b.amount)) {
    if (tags.has(vat.id)) continue;
    const siblings = relevant.filter((c) => c.split && c.id !== vat.id && c.date === vat.date && c.name === vat.name && !tags.has(c.id));
    if (!siblings.length) continue;
    const rest = (vat.amount * (100 + VAT)) / VAT - vat.amount - sum(siblings);
    const others = relevant.filter((c) => !c.excluded && c.month === vat.month && c.id !== vat.id && !siblings.includes(c) && !tags.has(c.id));
    const extra = closestSubset(others, rest);
    if (!extra) continue;
    for (const c of [vat, ...siblings, ...extra]) tags.set(c.id, { id: c.id, source: "vat_split", group: vat.id });
  }
  for (const c of relevant) {
    if (!tags.has(c.id) && !c.excluded && HAPOALIM.test(c.name)) tags.set(c.id, { id: c.id, source: "poalim", group: null });
  }
  return [...tags.values()];
}

/** Tags the income found above. Manual tags always win, and a tag whose reason is gone is removed. */
export async function applyIncomeRule(): Promise<void> {
  const rows = await q<{ id: string; date: string; month: string; name: string; amount: string; excluded: boolean; split: boolean }>(
    `SELECT transaction_id AS id, to_char(tx_date, 'YYYY-MM-DD') AS date, cashflow_month AS month, business_name AS name, amount,
        is_excluded AS excluded, source_type IS NULL AS split
     FROM transactions WHERE is_income AND (business_name LIKE 'זיכוי%הפועלים%' OR business_name LIKE 'ה%מזומן%')
     ORDER BY tx_date, transaction_id`,
  );
  const tags = classifyIncome(rows.map((r) => ({ ...r, amount: Number(r.amount) })));
  await q(
    `INSERT INTO tx_meta (transaction_id, is_business, business_source, business_group)
     SELECT id, true, source, grp FROM jsonb_to_recordset($1::jsonb) AS r(id text, source text, grp text)
     ON CONFLICT (transaction_id) DO UPDATE SET is_business = true, business_source = EXCLUDED.business_source,
        business_group = EXCLUDED.business_group, updated_at = now()
       WHERE tx_meta.business_source IS DISTINCT FROM 'manual' AND tx_meta.business_source IS DISTINCT FROM 'rule'
         AND (tx_meta.business_source, tx_meta.business_group) IS DISTINCT FROM (EXCLUDED.business_source, EXCLUDED.business_group)`,
    [JSON.stringify(tags.map((t) => ({ id: t.id, source: t.source, grp: t.group })))],
  );
  await q(
    `UPDATE tx_meta SET is_business = NULL, business_source = NULL, business_group = NULL, updated_at = now()
     WHERE business_source IN ('vat_split', 'poalim') AND transaction_id <> ALL($1::text[])`,
    [tags.map((t) => t.id)],
  );
  // An invoice covers the whole receipt: link it when exactly one receipt around its date has its total.
  await q(
    `WITH receipts AS (
       SELECT m.business_group AS grp, sum(t.amount) AS total, min(t.tx_date) AS first_day, max(t.tx_date) AS last_day
       FROM tx_meta m JOIN transactions t USING (transaction_id)
       WHERE m.business_group IS NOT NULL AND m.is_business GROUP BY 1
     ), hits AS (
       SELECT d.id, min(r.grp) AS grp, count(*) AS n FROM documents d JOIN receipts r
         ON abs(r.total - d.amount) <= 1 AND d.doc_date BETWEEN r.first_day - 35 AND r.last_day + 35
       WHERE d.transaction_id IS NULL AND d.is_business GROUP BY d.id
     )
     UPDATE documents d SET transaction_id = h.grp FROM hits h WHERE h.id = d.id AND h.n = 1
       AND NOT EXISTS (SELECT 1 FROM documents x WHERE x.transaction_id = h.grp)`,
  );
}

// ---------- what each income is ----------
export const INCOME_KINDS = {
  salary: "משכורת",
  bonus: "בונוס",
  rsu: "מכירת RSU",
  client: "לקוחות איילת",
  allowance: "קצבה / ביטוח לאומי",
  savings: "משיכה מחיסכון",
  refund: "החזר / זיכוי",
  other: "אחר",
} as const;
export type IncomeKind = keyof typeof INCOME_KINDS;

/** Intuitive Surgical pays through its payroll company, which the bank shows as "טי אם אף שרותי ניהו". */
const EMPLOYER = /^(טי אם אף|TMF|אינטואיטיב|INTUITIVE)/i;
const RSU_MIN = 30_000;

export interface IncomeRow { id: string; date: string; name: string; amount: number; category: string; card: boolean; excluded: boolean; business: boolean }

const middle = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;

/**
 * Employer pay: of everything paid on one day, the part closest to a usual salary is the salary and the rest is bonus.
 * (RiseUp may cut one bonus into many rows.) A large bank credit RiseUp keeps out of the cashflow is a share sale.
 */
export function classifyKinds(rows: IncomeRow[]): Map<string, IncomeKind> {
  const out = new Map<string, IncomeKind>();
  const employer = rows.filter((r) => EMPLOYER.test(r.name));
  const typical = middle(employer.map((r) => r.amount).filter((a) => a >= 10_000));
  const days = new Map<string, IncomeRow[]>();
  for (const r of employer) days.set(r.date, [...(days.get(r.date) ?? []), r]);
  for (const pay of days.values()) {
    const salary = pay.reduce((a, b) => (Math.abs(b.amount - typical) < Math.abs(a.amount - typical) ? b : a));
    for (const r of pay) out.set(r.id, r === salary && r.amount <= typical * 1.35 ? "salary" : "bonus");
  }
  // The trustee's transfer can arrive as two credits on one day.
  const sale = (r: IncomeRow) => HAPOALIM.test(r.name) && r.excluded && !r.business;
  const saleDays = new Set(rows.filter((r) => sale(r) && r.amount >= RSU_MIN).map((r) => r.date));
  for (const r of rows) {
    if (out.has(r.id)) continue;
    if (/מע"מ|מס הכנסה/.test(r.name)) out.set(r.id, "refund");
    else if (r.business) out.set(r.id, "client");
    else if (sale(r) && saleDays.has(r.date)) out.set(r.id, "rsu");
    else if (/גמל|פנסי|השתלמות/.test(r.name)) out.set(r.id, "savings");
    else if (/ביטוח לאומי|קיצבת|קצבת/.test(r.name)) out.set(r.id, "allowance");
    else if (r.card || /החזר|זיכוי ביטוח|ביטוח/.test(r.name) || r.category === "זיכויים") out.set(r.id, "refund");
    else out.set(r.id, "other");
  }
  return out;
}

/** Stores the kinds found above and counts client fees RiseUp left out. What the user set by hand always wins. */
export async function applyIncomeKinds(): Promise<void> {
  const rows = await q<Omit<IncomeRow, "amount"> & { amount: string }>(
    `SELECT t.transaction_id AS id, to_char(t.tx_date, 'YYYY-MM-DD') AS date, t.business_name AS name, t.amount, t.category,
        coalesce(t.source_type = 'creditCard', false) AS card, t.is_excluded AS excluded, coalesce(m.is_business, false) AS business
     FROM transactions t LEFT JOIN tx_meta m USING (transaction_id) WHERE t.is_income`,
  );
  const kinds = classifyKinds(rows.map((r) => ({ ...r, amount: Number(r.amount) })));
  await q(
    `INSERT INTO tx_meta (transaction_id, income_kind, income_kind_source)
     SELECT id, kind, 'auto' FROM jsonb_to_recordset($1::jsonb) AS r(id text, kind text)
     ON CONFLICT (transaction_id) DO UPDATE SET income_kind = EXCLUDED.income_kind, income_kind_source = 'auto'
       WHERE tx_meta.income_kind_source IS DISTINCT FROM 'manual' AND tx_meta.income_kind IS DISTINCT FROM EXCLUDED.income_kind`,
    [JSON.stringify([...kinds].map(([id, kind]) => ({ id, kind })))],
  );
  // The fee itself is household income even when RiseUp was told to skip it; its VAT part belongs to the state.
  await q(
    `UPDATE tx_meta m SET excluded_override = CASE WHEN x.hit THEN false END, override_source = CASE WHEN x.hit THEN 'client' END
     FROM (SELECT t.transaction_id, (m2.business_source = 'vat_split' AND m2.is_business AND t.is_excluded
             AND m2.business_group IS DISTINCT FROM t.transaction_id) IS TRUE AS hit
           FROM transactions t JOIN tx_meta m2 USING (transaction_id) WHERE t.is_income) x
     WHERE m.transaction_id = x.transaction_id AND m.override_source IS DISTINCT FROM 'manual'
       AND x.hit <> (m.excluded_override IS NOT NULL)`,
  );
}
