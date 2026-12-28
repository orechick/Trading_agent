import { createHash } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { Pool, type PoolClient, type QueryResultRow } from "pg";

declare global {
  // eslint-disable-next-line no-var
  var __hubPool: Pool | undefined;
  // eslint-disable-next-line no-var
  var __hubSchema: Promise<void> | undefined;
}

function pool(): Pool {
  if (!globalThis.__hubPool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    globalThis.__hubPool = new Pool({
      connectionString: url,
      max: process.env.VERCEL ? 3 : 8,
      // Railway's public proxy serves a self-signed certificate; private/local hosts speak plain TCP.
      ssl: /localhost|127\.0\.0\.1|\.railway\.internal/.test(url) ? undefined : { rejectUnauthorized: false },
      options: "-c search_path=hub,public",
    });
  }
  return globalThis.__hubPool;
}

const SCHEMA = `
CREATE SCHEMA IF NOT EXISTS hub;

CREATE TABLE IF NOT EXISTS hub.transactions (
  transaction_id text PRIMARY KEY,
  tx_date date NOT NULL,
  billing_date date,
  business_name text NOT NULL DEFAULT '',
  amount numeric(14,2) NOT NULL,
  is_income boolean NOT NULL DEFAULT false,
  cashflow_month text NOT NULL,
  category text,
  expense_type text,
  actual_type text,
  source text,
  source_type text,
  account_hash text,
  is_excluded boolean NOT NULL DEFAULT false,
  is_installment boolean NOT NULL DEFAULT false,
  raw jsonb,
  synced_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tx_month_idx ON hub.transactions (cashflow_month);
CREATE INDEX IF NOT EXISTS tx_business_idx ON hub.transactions (business_name);

-- Local annotations. RiseUp is read-only, so everything we add is keyed by its transactionId.
CREATE TABLE IF NOT EXISTS hub.tx_meta (
  transaction_id text PRIMARY KEY,
  is_business boolean,
  business_source text,
  project_id integer,
  invest_account_id integer,
  note text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS hub.snapshots (
  kind text PRIMARY KEY,
  data jsonb NOT NULL,
  synced_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS hub.sync_log (
  id serial PRIMARY KEY,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  ok boolean,
  months text,
  tx_count integer,
  message text
);

CREATE TABLE IF NOT EXISTS hub.spreads (
  id serial PRIMARY KEY,
  title text NOT NULL,
  total numeric(14,2) NOT NULL,
  source_month text,
  start_month text NOT NULL,
  months integer NOT NULL CHECK (months > 0),
  transaction_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS hub.scenarios (
  id serial PRIMARY KEY,
  name text NOT NULL,
  income_pct numeric(6,2) NOT NULL DEFAULT 0,
  expense_pct numeric(6,2) NOT NULL DEFAULT 0,
  notes text
);

CREATE TABLE IF NOT EXISTS hub.projects (
  id serial PRIMARY KEY,
  name text NOT NULL,
  budget numeric(14,2) NOT NULL DEFAULT 0,
  start_month text,
  end_month text,
  status text NOT NULL DEFAULT 'planned',
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS hub.plan_items (
  id serial PRIMARY KEY,
  title text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('income','expense')),
  amount numeric(14,2) NOT NULL,
  month text NOT NULL,
  repeat_months integer NOT NULL DEFAULT 1 CHECK (repeat_months > 0),
  project_id integer REFERENCES hub.projects(id) ON DELETE CASCADE,
  scenario_id integer REFERENCES hub.scenarios(id) ON DELETE CASCADE,
  done boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS hub.investment_accounts (
  id serial PRIMARY KEY,
  name text NOT NULL,
  provider text NOT NULL DEFAULT '',
  kind text NOT NULL DEFAULT 'brokerage',
  owner text NOT NULL DEFAULT '',
  currency text NOT NULL DEFAULT 'ILS',
  liquid boolean NOT NULL DEFAULT true,
  monthly_deposit numeric(14,2) NOT NULL DEFAULT 0,
  yearly_cap numeric(14,2),
  notes text,
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS hub.investment_snapshots (
  id serial PRIMARY KEY,
  account_id integer NOT NULL REFERENCES hub.investment_accounts(id) ON DELETE CASCADE,
  as_of date NOT NULL,
  value numeric(16,2) NOT NULL,
  value_ils numeric(16,2) NOT NULL,
  source text NOT NULL DEFAULT 'manual',
  UNIQUE (account_id, as_of)
);

CREATE TABLE IF NOT EXISTS hub.documents (
  id serial PRIMARY KEY,
  filename text NOT NULL,
  mime text NOT NULL,
  size integer NOT NULL,
  data bytea NOT NULL,
  doc_type text NOT NULL DEFAULT 'receipt',
  vendor text,
  amount numeric(14,2),
  doc_date date,
  doc_number text,
  expires_on date,
  is_business boolean NOT NULL DEFAULT false,
  transaction_id text,
  project_id integer,
  notes text,
  ocr jsonb,
  uploaded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS doc_tx_idx ON hub.documents (transaction_id);

CREATE TABLE IF NOT EXISTS hub.business_rules (
  id serial PRIMARY KEY,
  field text NOT NULL CHECK (field IN ('business_name','category')),
  pattern text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (field, pattern)
);

CREATE TABLE IF NOT EXISTS hub.savings_targets (
  id serial PRIMARY KEY,
  scope text NOT NULL CHECK (scope IN ('category','merchant')),
  key text NOT NULL,
  target_monthly numeric(14,2) NOT NULL,
  note text,
  UNIQUE (scope, key)
);

CREATE TABLE IF NOT EXISTS hub.settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL
);

ALTER TABLE hub.tx_meta ADD COLUMN IF NOT EXISTS invest_account_id integer;

INSERT INTO hub.business_rules (field, pattern) VALUES ('category', 'עסק איילת') ON CONFLICT DO NOTHING;

-- Monthly spending budget per RiseUp category.
CREATE TABLE IF NOT EXISTS hub.category_budgets (
  category text PRIMARY KEY,
  monthly numeric(14,2) NOT NULL CHECK (monthly >= 0)
);

-- When a fund was opened: a keren hishtalmut becomes withdrawable six years later.
ALTER TABLE hub.investment_accounts ADD COLUMN IF NOT EXISTS opened_on date;

-- Where a document came from (upload, gmail) and its id there, so imports never duplicate.
ALTER TABLE hub.documents ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'upload';
ALTER TABLE hub.documents ADD COLUMN IF NOT EXISTS source_ref text;
CREATE UNIQUE INDEX IF NOT EXISTS doc_source_ref_idx ON hub.documents (source, source_ref) WHERE source_ref IS NOT NULL;

ALTER TABLE hub.documents ADD COLUMN IF NOT EXISTS link_locked boolean NOT NULL DEFAULT false;

-- The receipt a transaction belongs to: one client payment can arrive as several credits plus a VAT part.
ALTER TABLE hub.tx_meta ADD COLUMN IF NOT EXISTS business_group text;

-- Identifies an account in the statement it is imported from, so a newer statement updates the same account.
ALTER TABLE hub.investment_accounts ADD COLUMN IF NOT EXISTS external_ref text;
CREATE UNIQUE INDEX IF NOT EXISTS account_external_ref_idx ON hub.investment_accounts (external_ref) WHERE external_ref IS NOT NULL;

-- How much of an expense the tax authority recognises, per rule: income tax and input VAT are set apart.
ALTER TABLE hub.business_rules ADD COLUMN IF NOT EXISTS label text;
ALTER TABLE hub.business_rules ADD COLUMN IF NOT EXISTS income_pct numeric(5,2) NOT NULL DEFAULT 100;
ALTER TABLE hub.business_rules ADD COLUMN IF NOT EXISTS vat_pct numeric(5,2) NOT NULL DEFAULT 100;
ALTER TABLE hub.business_rules DROP CONSTRAINT IF EXISTS business_rules_field_check;
ALTER TABLE hub.business_rules ADD CONSTRAINT business_rules_field_check CHECK (field IN ('business_name','business_prefix','category'));

-- What an income is (salary, bonus, RSU…), and whether the Hub counts a transaction differently from RiseUp.
ALTER TABLE hub.tx_meta ADD COLUMN IF NOT EXISTS income_kind text;
ALTER TABLE hub.tx_meta ADD COLUMN IF NOT EXISTS income_kind_source text;
ALTER TABLE hub.tx_meta ADD COLUMN IF NOT EXISTS excluded_override boolean;
ALTER TABLE hub.tx_meta ADD COLUMN IF NOT EXISTS override_source text;

-- Transactions as the Hub's cashflow counts them.
CREATE OR REPLACE VIEW hub.cash_tx AS
  SELECT t.transaction_id, t.tx_date, t.billing_date, t.business_name, t.amount, t.is_income, t.cashflow_month, t.category,
    t.expense_type, t.actual_type, t.source, t.source_type, t.is_installment, t.is_excluded,
    coalesce(m.excluded_override, t.is_excluded) AS excluded, m.excluded_override, m.income_kind
  FROM hub.transactions t LEFT JOIN hub.tx_meta m USING (transaction_id);

-- One-time: home-office and vehicle bills Ayelet's business shares with the household. The two rules replaced here
-- never matched, because the bank spells those payees differently.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM hub.settings WHERE key = 'seed_expense_rules') THEN
    DELETE FROM hub.business_rules WHERE field = 'business_name' AND pattern IN ('ארנונה עירית שוהם', 'חשמל בזק');
    INSERT INTO hub.business_rules (field, pattern, label, income_pct, vat_pct) VALUES
      ('business_prefix', 'מועצה מקומית שוהם', 'ארנונה', 25, 0),
      ('business_prefix', 'מועצה מקומית שהם', 'ארנונה', 25, 0),
      ('business_prefix', 'בזק ENERGY', 'חשמל', 25, 25),
      ('business_prefix', 'בזק הוראות קבע', 'חשמל', 25, 25),
      ('business_prefix', 'פלאפון', 'טלפון נייד', 50, 25),
      ('business_prefix', 'פנגו', 'חניה', 45, 25),
      ('business_prefix', 'דרך ארץ', 'כבישי אגרה', 45, 25),
      ('business_prefix', 'כביש 6', 'כבישי אגרה', 45, 25),
      ('business_prefix', 'חשבונית ירוקה', 'תוכנה וניהול', 100, 100)
    ON CONFLICT DO NOTHING;
    INSERT INTO hub.settings (key, value) VALUES ('seed_expense_rules', 'true');
  END IF;
END $$;

-- One-time: tax authorities only a business pays (VAT, self-employed income tax) belong to Ayelet's business.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM hub.settings WHERE key = 'seed_tax_rules') THEN
    INSERT INTO hub.business_rules (field, pattern) VALUES
      ('business_name', 'מ. ע. מ.'), ('business_name', 'מס הכנסה עצמאים'), ('business_name', 'החזרי מע"מ');
    INSERT INTO hub.settings (key, value) VALUES ('seed_tax_rules', 'true');
  END IF;
END $$;

-- Shares held (employer stock): the value is then shares × the live price, refreshed daily.
ALTER TABLE hub.investment_accounts ADD COLUMN IF NOT EXISTS symbol text;
ALTER TABLE hub.investment_accounts ADD COLUMN IF NOT EXISTS shares numeric(14,4);
ALTER TABLE hub.investment_accounts ADD COLUMN IF NOT EXISTS shares_estimated boolean NOT NULL DEFAULT false;

-- Shares that have not vested yet, per vest date. They are part of the account's share count.
CREATE TABLE IF NOT EXISTS hub.share_vests (
  id serial PRIMARY KEY,
  account_id integer NOT NULL REFERENCES hub.investment_accounts(id) ON DELETE CASCADE,
  vest_on date NOT NULL,
  shares numeric(14,4) NOT NULL CHECK (shares > 0),
  UNIQUE (account_id, vest_on)
);

-- "Save X by a date". With an account, what is saved so far is that account's value.
CREATE TABLE IF NOT EXISTS hub.goals (
  id serial PRIMARY KEY,
  name text NOT NULL,
  target numeric(14,2) NOT NULL CHECK (target > 0),
  saved numeric(14,2) NOT NULL DEFAULT 0,
  due_month text NOT NULL,
  account_id integer REFERENCES hub.investment_accounts(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- A suggested charge the user said does not belong to the document.
CREATE TABLE IF NOT EXISTS hub.link_rejections (
  document_id integer NOT NULL REFERENCES hub.documents(id) ON DELETE CASCADE,
  transaction_id text NOT NULL,
  PRIMARY KEY (document_id, transaction_id)
);

-- Codes for agents. Only a hash is kept, and each code can do one thing: see scope below.
CREATE TABLE IF NOT EXISTS hub.connector_tokens (
  id serial PRIMARY KEY,
  name text NOT NULL,
  hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz
);

-- Numbers an agent sent that differ too much from the last value: they wait for the user.
CREATE TABLE IF NOT EXISTS hub.connector_readings (
  id serial PRIMARY KEY,
  account_id integer NOT NULL REFERENCES hub.investment_accounts(id) ON DELETE CASCADE,
  field text NOT NULL CHECK (field IN ('value', 'shares')),
  value numeric(18,4) NOT NULL,
  previous numeric(18,4),
  as_of date NOT NULL,
  site text NOT NULL DEFAULT '',
  status text NOT NULL CHECK (status IN ('saved', 'held', 'rejected')),
  read_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS hub.alert_snoozes (
  key text PRIMARY KEY,
  until date NOT NULL
);
-- ---------- household balance sheet: values pulled by an agent, with their source and pull date ----------
-- An aggregate is one total for everything a provider holds, used while its single funds are older than the total.
ALTER TABLE hub.investment_accounts ADD COLUMN IF NOT EXISTS aggregate boolean NOT NULL DEFAULT false;
-- False for money that is tracked but belongs to someone else, such as the children's savings.
ALTER TABLE hub.investment_accounts ADD COLUMN IF NOT EXISTS counted boolean NOT NULL DEFAULT true;
-- Set when a broker's own share count was received; until then shares are the user's estimate.
ALTER TABLE hub.investment_accounts ADD COLUMN IF NOT EXISTS verified_on date;
-- Shares still to vest as the broker reports them: 0 means nothing is coming, NULL means not known.
ALTER TABLE hub.investment_accounts ADD COLUMN IF NOT EXISTS unvested_shares numeric(14,4);
ALTER TABLE hub.investment_accounts ADD COLUMN IF NOT EXISTS broker_note text;
ALTER TABLE hub.investment_snapshots ADD COLUMN IF NOT EXISTS pulled_on date;
ALTER TABLE hub.investment_snapshots ADD COLUMN IF NOT EXISTS details jsonb;

-- The one source for "what is each account worth on a day". Net worth, its history and every screen read it.
CREATE OR REPLACE FUNCTION hub.account_values(at date)
RETURNS TABLE (account_id integer, value numeric, value_ils numeric, as_of date, pulled_on date, source text, details jsonb, included boolean)
LANGUAGE sql STABLE AS $f$
  WITH latest AS (
    SELECT DISTINCT ON (s.account_id) s.account_id, s.value, s.value_ils, s.as_of, s.pulled_on, s.source, s.details,
      -- An old report entered today is still old: funds publish a month end within 45 days.
      coalesce(least(s.pulled_on, s.as_of + 45), s.as_of) AS known_on, a.provider, a.aggregate, a.counted,
      a.kind IN ('pension','gemel','hishtalmut','gemel_invest','savings_policy','other','mixed') AS fund
    FROM hub.investment_snapshots s JOIN hub.investment_accounts a ON a.id = s.account_id
    WHERE a.active AND s.as_of <= at
    ORDER BY s.account_id, s.as_of DESC
  ), totals AS (
    SELECT t.provider, t.known_on,
      -- The single funds take over once all of them are at least as recent as the total.
      EXISTS (SELECT 1 FROM latest f WHERE f.provider = t.provider AND f.fund AND f.counted AND NOT f.aggregate)
        AND NOT EXISTS (SELECT 1 FROM latest f WHERE f.provider = t.provider AND f.fund AND f.counted AND NOT f.aggregate AND f.known_on < t.known_on) AS replaced
    FROM latest t WHERE t.aggregate
  )
  SELECT l.account_id, l.value, l.value_ils, l.as_of, l.pulled_on, l.source, l.details,
    l.counted AND CASE
      WHEN l.aggregate THEN NOT EXISTS (SELECT 1 FROM totals t WHERE t.provider = l.provider AND t.replaced)
      WHEN l.fund THEN NOT EXISTS (SELECT 1 FROM totals t WHERE t.provider = l.provider AND NOT t.replaced)
      ELSE true END
  FROM latest l
$f$;

-- Everything owed except the mortgage, which RiseUp reports. Unknown fields stay empty and are shown as missing.
CREATE TABLE IF NOT EXISTS hub.loans (
  id serial PRIMARY KEY,
  external_ref text UNIQUE,
  name text NOT NULL,
  lender text NOT NULL DEFAULT '',
  kind text NOT NULL DEFAULT 'other',
  balance numeric(14,2),
  rate_pct numeric(7,3),
  rate_type text,
  monthly_payment numeric(12,2),
  start_on date,
  end_on date,
  as_of date,
  pulled_on date,
  source text NOT NULL DEFAULT 'manual',
  note text,
  active boolean NOT NULL DEFAULT true
);
CREATE TABLE IF NOT EXISTS hub.rate_changes (
  id serial PRIMARY KEY,
  key text NOT NULL,
  label text NOT NULL,
  before_pct numeric(7,3) NOT NULL,
  after_pct numeric(7,3) NOT NULL,
  noticed_on date NOT NULL DEFAULT current_date
);

-- Employer stock as the broker reports it, down to the single vest and sale. An empty field was not reported.
CREATE TABLE IF NOT EXISTS hub.rsu_grants (
  id serial PRIMARY KEY,
  account_id integer NOT NULL REFERENCES hub.investment_accounts(id) ON DELETE CASCADE,
  grant_ref text NOT NULL,
  plan_type text,
  granted_on date,
  shares numeric(14,4),
  grant_fmv numeric(14,4),
  tax_track text,
  UNIQUE (account_id, grant_ref)
);
CREATE TABLE IF NOT EXISTS hub.rsu_vests (
  id serial PRIMARY KEY,
  grant_id integer NOT NULL REFERENCES hub.rsu_grants(id) ON DELETE CASCADE,
  vest_on date NOT NULL,
  shares numeric(14,4) NOT NULL,
  vested boolean NOT NULL,
  vest_fmv numeric(14,4),
  shares_withheld numeric(14,4),
  tax_withheld_usd numeric(14,2),
  UNIQUE (grant_id, vest_on)
);
CREATE TABLE IF NOT EXISTS hub.rsu_sales (
  id serial PRIMARY KEY,
  account_id integer NOT NULL REFERENCES hub.investment_accounts(id) ON DELETE CASCADE,
  sale_ref text NOT NULL,
  sold_on date NOT NULL,
  shares numeric(14,4) NOT NULL,
  price numeric(14,4),
  grant_ref text,
  vest_on date,
  proceeds_usd numeric(14,2),
  fees_usd numeric(14,2),
  tax_withheld_ils numeric(14,2),
  gain_usd numeric(14,2),
  UNIQUE (account_id, sale_ref)
);
-- Vested by its date in the schedule since the last broker pull, not reported by the broker. added_shares is what
-- joined the share count: the vest, less the part the broker withheld for tax at earlier vests.
ALTER TABLE hub.rsu_vests ADD COLUMN IF NOT EXISTS projected boolean NOT NULL DEFAULT false;
ALTER TABLE hub.rsu_vests ADD COLUMN IF NOT EXISTS added_shares numeric(14,4);
-- Vested in all per grant, for brokers that do not list past vest dates.
ALTER TABLE hub.rsu_grants ADD COLUMN IF NOT EXISTS vested_shares numeric(14,4);
-- The trustee's split of a sale: employment income (grant price, taxed as salary) and capital gain (the rest).
ALTER TABLE hub.rsu_sales ADD COLUMN IF NOT EXISTS ordinary_usd numeric(14,2);
ALTER TABLE hub.rsu_sales ADD COLUMN IF NOT EXISTS capital_usd numeric(14,2);
-- First day the employer lets the shares be sold again.
ALTER TABLE hub.investment_accounts ADD COLUMN IF NOT EXISTS sellable_from date;

-- What a brokerage account holds now (each pull replaces the previous one), and its yearly tax figures.
CREATE TABLE IF NOT EXISTS hub.positions (
  account_id integer NOT NULL REFERENCES hub.investment_accounts(id) ON DELETE CASCADE,
  symbol text NOT NULL,
  name text,
  quantity numeric(18,4),
  value numeric(16,2) NOT NULL,
  currency text NOT NULL,
  cost numeric(16,2),
  gain numeric(16,2),
  as_of date NOT NULL,
  PRIMARY KEY (account_id, symbol)
);
CREATE TABLE IF NOT EXISTS hub.tax_reports (
  account_id integer NOT NULL REFERENCES hub.investment_accounts(id) ON DELETE CASCADE,
  year integer NOT NULL,
  currency text NOT NULL DEFAULT 'ILS',
  realised_gain numeric(16,2),
  realised_loss numeric(16,2),
  tax_withheld numeric(16,2),
  dividends numeric(16,2),
  dividend_tax numeric(16,2),
  interest numeric(16,2),
  loss_carried numeric(16,2),
  form_867 boolean,
  as_of date NOT NULL,
  pulled_on date NOT NULL,
  source text NOT NULL,
  PRIMARY KEY (account_id, year)
);
ALTER TABLE hub.tax_reports ADD COLUMN IF NOT EXISTS note text;
-- Sales in a brokerage account, as the broker's history shows them. Kept to check form 867 against.
CREATE TABLE IF NOT EXISTS hub.broker_sales (
  id serial PRIMARY KEY,
  account_id integer NOT NULL REFERENCES hub.investment_accounts(id) ON DELETE CASCADE,
  sold_on date NOT NULL,
  symbol text NOT NULL,
  quantity numeric(18,4),
  proceeds numeric(16,2),
  gain numeric(16,2) NOT NULL,
  currency text NOT NULL,
  note text
);

CREATE TABLE IF NOT EXISTS hub.deadlines (
  key text PRIMARY KEY,
  title text NOT NULL,
  due_on date NOT NULL,
  note text,
  done_at timestamptz
);

-- One balance sheet per month; the current month is rewritten daily, so a finished month keeps its last day.
CREATE TABLE IF NOT EXISTS hub.wealth_snapshots (
  month text PRIMARY KEY,
  data jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS hub.ingest_log (
  id serial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  actor text NOT NULL,
  source text NOT NULL,
  site text,
  pulled_on date,
  summary jsonb NOT NULL
);

-- ---------- document vault ----------
ALTER TABLE hub.documents ADD COLUMN IF NOT EXISTS encrypted boolean NOT NULL DEFAULT false;
-- Set for source documents an agent delivered (statements, tax forms); these stay out of the receipts screens.
ALTER TABLE hub.documents ADD COLUMN IF NOT EXISTS vault_category text;
ALTER TABLE hub.documents ADD COLUMN IF NOT EXISTS provider text;
ALTER TABLE hub.documents ADD COLUMN IF NOT EXISTS tax_year integer;
CREATE TABLE IF NOT EXISTS hub.vault_audit (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  actor text NOT NULL,
  action text NOT NULL,
  document_id integer,
  detail text
);
CREATE INDEX IF NOT EXISTS vault_audit_at_idx ON hub.vault_audit (at DESC);
CREATE TABLE IF NOT EXISTS hub.login_failures (
  who text NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);

-- How an agent refers to an account; kept apart from external_ref, which the statement imports use.
ALTER TABLE hub.investment_accounts ADD COLUMN IF NOT EXISTS agent_ref text;
CREATE UNIQUE INDEX IF NOT EXISTS account_agent_ref_idx ON hub.investment_accounts (agent_ref) WHERE agent_ref IS NOT NULL;

-- What a code may do: 'ingest' (send pulls and documents) or 'household' (read the consolidated dataset).
ALTER TABLE hub.connector_tokens ADD COLUMN IF NOT EXISTS scope text NOT NULL DEFAULT 'ingest';
ALTER TABLE hub.connector_readings ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'browser';
ALTER TABLE hub.connector_readings ADD COLUMN IF NOT EXISTS details jsonb;
`;

/**
 * Postgres keeps up to 1 GB of write-ahead log by default, more than the shared 500 MB volume holds; that filled the
 * disk and stopped the database once. Same cap as the trading backend sets. Needs superuser; elsewhere it is skipped.
 */
async function limitWal(): Promise<void> {
  try {
    const { rows } = await pool().query<{ mb: number }>("SELECT setting::int AS mb FROM pg_settings WHERE name = 'max_wal_size'");
    if (!rows[0] || rows[0].mb <= 128) return;
    await pool().query("ALTER SYSTEM SET max_wal_size = '128MB'");
    await pool().query("ALTER SYSTEM SET min_wal_size = '32MB'");
    await pool().query("SELECT pg_reload_conf()");
  } catch (e) {
    console.warn("[hub] WAL limit not set:", e instanceof Error ? e.message : e);
  }
}

const SCHEMA_ID = createHash("sha256").update(SCHEMA).digest("hex").slice(0, 16);

/**
 * Applies the schema once per version. Its ALTERs lock tables, so running it on every cold start made servers that
 * started together deadlock with each other's page queries.
 */
async function migrate(): Promise<void> {
  const current = await pool()
    .query<{ value: string }>("SELECT value FROM hub.settings WHERE key = 'schema_id'")
    .catch(() => null); // first run: nothing exists yet
  if (current?.rows[0]?.value === SCHEMA_ID) return;
  for (let attempt = 1; ; attempt++) {
    try {
      // One implicit transaction: the lock makes other servers wait, and a failure leaves nothing half-applied.
      await pool().query(`SELECT pg_advisory_xact_lock(7203415);
${SCHEMA}
INSERT INTO hub.settings (key, value) VALUES ('schema_id', '"${SCHEMA_ID}"') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;`);
      break;
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (attempt >= 4 || (code !== "40P01" && code !== "55P03")) throw e;
      await new Promise((r) => setTimeout(r, 200 * attempt + Math.random() * 200));
    }
  }
  await limitWal();
}

async function ensureSchema(): Promise<void> {
  if (!globalThis.__hubSchema) {
    globalThis.__hubSchema = migrate().catch((e) => {
      globalThis.__hubSchema = undefined;
      throw e;
    });
  }
  return globalThis.__hubSchema;
}

const session = new AsyncLocalStorage<PoolClient>();

/** Runs every query inside `fn` in one transaction: all of it is kept, or none. `keep: false` always undoes it. */
export async function transaction<T>(fn: () => Promise<T>, keep = true): Promise<T> {
  await ensureSchema();
  const client = await pool().connect();
  try {
    await client.query("BEGIN");
    const result = await session.run(client, fn);
    await client.query(keep ? "COMMIT" : "ROLLBACK");
    return result;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

export async function q<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  await ensureSchema();
  const res = await (session.getStore() ?? pool()).query<T>(text, params);
  return res.rows;
}

export async function q1<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<T | undefined> {
  return (await q<T>(text, params))[0];
}

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const row = await q1<{ value: T }>("SELECT value FROM settings WHERE key = $1", [key]);
  return row ? row.value : fallback;
}

export async function setSetting(key: string, value: unknown): Promise<void> {
  await q(
    "INSERT INTO settings (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
    [key, JSON.stringify(value)],
  );
}

export async function getSnapshot<T>(kind: string): Promise<{ data: T; synced_at: Date } | undefined> {
  return q1<{ data: T; synced_at: Date }>("SELECT data, synced_at FROM snapshots WHERE kind = $1", [kind]);
}
