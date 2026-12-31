import pg from "pg";

// Postgres returns NUMERIC/BIGINT as strings by default; the engine wants numbers.
pg.types.setTypeParser(1700, (v) => parseFloat(v));
pg.types.setTypeParser(20, (v) => parseInt(v, 10));
// DATE as plain "YYYY-MM-DD" (avoid timezone shifts).
pg.types.setTypeParser(1082, (v) => v);

let pool: pg.Pool | null = null;
let ready = false;
let lastError: string | null = null;

export function dbConfigured(): boolean {
  return !!process.env.DATABASE_URL;
}
export function dbReady(): boolean {
  return ready;
}
export function dbError(): string | null {
  return lastError;
}

export function getPool(): pg.Pool {
  if (!pool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new DbUnavailable("DATABASE_URL is not set");
    const local = /localhost|127\.0\.0\.1|\.railway\.internal/.test(url), neon = /\.neon\.tech/.test(url);
    pool = new pg.Pool({
      connectionString: url,
      max: 8,
      ssl: local || process.env.PGSSL === "off" ? undefined : { rejectUnauthorized: neon },
    });
    pool.on("error", (e) => { lastError = e.message; });
  }
  return pool;
}

export class DbUnavailable extends Error {}

export async function q<T extends pg.QueryResultRow = any>(text: string, params: unknown[] = []): Promise<T[]> {
  const res = await getPool().query<T>(text, params as any[]);
  return res.rows;
}

export async function q1<T extends pg.QueryResultRow = any>(text: string, params: unknown[] = []): Promise<T | null> {
  const rows = await q<T>(text, params);
  return rows[0] ?? null;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS assets (
  symbol       TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  market       TEXT NOT NULL,              -- US | IL
  kind         TEXT NOT NULL,              -- etf | stock
  asset_class  TEXT NOT NULL,              -- equity | bond | gold | commodity | reit
  currency     TEXT NOT NULL DEFAULT 'USD',
  active       BOOLEAN NOT NULL DEFAULT TRUE,
  added_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Daily closes, one row per symbol and year. A row per day cost 90 bytes to hold 8 bytes of price;
-- packed, twelve years of 500 symbols take about 15 MB instead of 130. Read it through the view "prices".
CREATE TABLE IF NOT EXISTS price_blocks (
  symbol  TEXT NOT NULL,
  year    SMALLINT NOT NULL,
  days    SMALLINT[] NOT NULL,             -- days since 2000-01-01, ascending
  closes  FLOAT8[] NOT NULL,               -- dividend/split adjusted close, same order
  source  TEXT NOT NULL,                   -- who wrote the block last
  PRIMARY KEY (symbol, year)
);
DO $$
BEGIN
  IF (SELECT relkind FROM pg_class WHERE oid = to_regclass('prices')) = 'r' THEN
    INSERT INTO price_blocks (symbol, year, days, closes, source)
      SELECT symbol, extract(year FROM date), array_agg((date - DATE '2000-01-01')::smallint ORDER BY date),
             array_agg(close::float8 ORDER BY date), (array_agg(source ORDER BY date DESC))[1]
      FROM prices GROUP BY 1, 2 ON CONFLICT DO NOTHING;
    IF (SELECT count(*) FROM prices) > (SELECT coalesce(sum(cardinality(days)), 0) FROM price_blocks) THEN
      RAISE EXCEPTION 'price_blocks holds fewer prices than the old table; nothing was changed';
    END IF;
    DROP TABLE prices;
  END IF;
END $$;
CREATE OR REPLACE VIEW prices AS
  SELECT b.symbol, DATE '2000-01-01' + u.d AS date, u.c AS close, b.source FROM price_blocks b, unnest(b.days, b.closes) AS u(d, c);

CREATE TABLE IF NOT EXISTS price_fetch_log (
  id        BIGSERIAL PRIMARY KEY,
  symbol    TEXT NOT NULL,
  provider  TEXT NOT NULL,
  ok        BOOLEAN NOT NULL,
  rows      INT NOT NULL DEFAULT 0,
  error     TEXT,
  ts        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS price_fetch_log_ts ON price_fetch_log (ts DESC);

CREATE TABLE IF NOT EXISTS strategies (
  id           SERIAL PRIMARY KEY,
  key          TEXT UNIQUE NOT NULL,
  name         TEXT NOT NULL,
  family       TEXT NOT NULL,
  params       JSONB NOT NULL DEFAULT '{}',
  origin       TEXT NOT NULL,              -- builtin | grid | llm | ensemble
  status       TEXT NOT NULL DEFAULT 'candidate',  -- candidate | active | retired
  meta_weight  NUMERIC NOT NULL DEFAULT 1,
  rationale    TEXT,
  source_ref   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS runs (
  id          SERIAL PRIMARY KEY,
  kind        TEXT NOT NULL,               -- scenarios | cycle | backtest
  params      JSONB NOT NULL DEFAULT '{}',
  status      TEXT NOT NULL DEFAULT 'running',
  summary     JSONB,
  started_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS backtests (
  id           BIGSERIAL PRIMARY KEY,
  run_id       INT REFERENCES runs(id) ON DELETE CASCADE,
  strategy_key TEXT NOT NULL,
  risk_level   INT NOT NULL,
  period_start DATE NOT NULL,
  period_end   DATE NOT NULL,
  segment      TEXT NOT NULL,              -- train | validation | test | full
  metrics      JSONB NOT NULL,
  fitness      NUMERIC,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS backtests_run ON backtests (run_id);

CREATE TABLE IF NOT EXISTS signals (
  id          BIGSERIAL PRIMARY KEY,
  symbol      TEXT NOT NULL,
  source      TEXT NOT NULL,               -- reddit | news | stocktwits | alphavantage
  score       NUMERIC NOT NULL,            -- -1 (bearish) .. +1 (bullish)
  confidence  NUMERIC NOT NULL,            -- 0..1
  title       TEXT,
  url         TEXT,
  model       TEXT NOT NULL,               -- llm model name or 'lexicon' / 'native'
  item_hash   TEXT UNIQUE NOT NULL,
  published   TIMESTAMPTZ NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS signals_symbol_pub ON signals (symbol, published DESC);

CREATE TABLE IF NOT EXISTS source_health (
  source   TEXT PRIMARY KEY,
  ok       BOOLEAN NOT NULL,
  items    INT NOT NULL DEFAULT 0,
  error    TEXT,
  ts       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS portfolio_targets (
  id            SERIAL PRIMARY KEY,
  status        TEXT NOT NULL DEFAULT 'proposed',   -- proposed | active | superseded
  risk_level    INT NOT NULL,
  horizon_days  INT NOT NULL,
  capital_usd   NUMERIC NOT NULL,
  strategy_key  TEXT NOT NULL,
  weights       JSONB NOT NULL,            -- final weights (after signal tilt + committee)
  base_weights  JSONB NOT NULL,            -- weights straight from the strategy
  metrics       JSONB NOT NULL,            -- out-of-sample metrics of the chosen strategy
  forecast      JSONB NOT NULL,            -- horizon return distribution
  explain       JSONB NOT NULL DEFAULT '{}',
  run_id        INT REFERENCES runs(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  activated_at  TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS reports (
  id          SERIAL PRIMARY KEY,
  kind        TEXT NOT NULL,
  title       TEXT NOT NULL,
  body        TEXT NOT NULL,
  data        JSONB NOT NULL DEFAULT '{}',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS llm_reviews (
  id          SERIAL PRIMARY KEY,
  target_id   INT REFERENCES portfolio_targets(id) ON DELETE CASCADE,
  model       TEXT NOT NULL,
  provider    TEXT NOT NULL,
  score       NUMERIC,
  verdict     TEXT,
  concerns    JSONB NOT NULL DEFAULT '[]',
  adjustments JSONB NOT NULL DEFAULT '[]',
  reasoning   TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS forecasts (
  id                SERIAL PRIMARY KEY,
  target_id         INT REFERENCES portfolio_targets(id) ON DELETE CASCADE,
  strategy_key      TEXT NOT NULL,
  weights           JSONB NOT NULL,
  made_on           DATE NOT NULL,
  due_on            DATE NOT NULL,
  horizon_days      INT NOT NULL,
  predicted_return  NUMERIC NOT NULL,
  predicted_p10     NUMERIC,
  predicted_p90     NUMERIC,
  realized_return   NUMERIC,
  evaluated_at      TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS forecasts_due ON forecasts (due_on) WHERE evaluated_at IS NULL;

CREATE TABLE IF NOT EXISTS paper_account (
  id         INT PRIMARY KEY DEFAULT 1,
  cash       NUMERIC NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (id = 1)
);
CREATE TABLE IF NOT EXISTS paper_positions (
  symbol   TEXT PRIMARY KEY,
  shares   NUMERIC NOT NULL,
  avg_cost NUMERIC NOT NULL
);
CREATE TABLE IF NOT EXISTS paper_trades (
  id        BIGSERIAL PRIMARY KEY,
  target_id INT,
  symbol    TEXT NOT NULL,
  side      TEXT NOT NULL,
  shares    NUMERIC NOT NULL,
  price     NUMERIC NOT NULL,
  cost      NUMERIC NOT NULL DEFAULT 0,
  ts        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS paper_nav (
  date  DATE PRIMARY KEY,
  nav   NUMERIC NOT NULL,
  cash  NUMERIC NOT NULL
);

CREATE TABLE IF NOT EXISTS learning_log (
  id      BIGSERIAL PRIMARY KEY,
  kind    TEXT NOT NULL,
  detail  JSONB NOT NULL,
  ts      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS settings (
  key    TEXT PRIMARY KEY,
  value  JSONB NOT NULL
);

-- The owner's own money as delivered over the bridge (src/wealth). One full picture per data set and day; a correction replaces it.
CREATE TABLE IF NOT EXISTS wealth_documents (
  id          BIGSERIAL PRIMARY KEY,
  dataset     TEXT NOT NULL,               -- rsu | ibi | networth
  as_of       DATE NOT NULL,
  delivery_id TEXT NOT NULL,
  digest      TEXT NOT NULL,
  meta        JSONB NOT NULL,              -- source, verified, complete, warnings
  data        JSONB NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (dataset, as_of)
);

-- portfolio book
ALTER TABLE portfolio_targets ADD COLUMN IF NOT EXISTS name TEXT;
ALTER TABLE portfolio_targets ADD COLUMN IF NOT EXISTS origin TEXT NOT NULL DEFAULT 'daily';   -- daily | optimizer | custom
ALTER TABLE portfolio_targets ADD COLUMN IF NOT EXISTS pinned BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE portfolio_targets ADD COLUMN IF NOT EXISTS note TEXT;
ALTER TABLE portfolio_targets ADD COLUMN IF NOT EXISTS parent_id INT;
ALTER TABLE portfolio_targets ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
ALTER TABLE portfolio_targets ADD COLUMN IF NOT EXISTS archive_reason TEXT;
ALTER TABLE portfolio_targets ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE portfolio_targets ADD COLUMN IF NOT EXISTS overview JSONB;
ALTER TABLE portfolio_targets ADD COLUMN IF NOT EXISTS draft BOOLEAN NOT NULL DEFAULT FALSE;   -- a search result nobody has tracked yet
UPDATE signals SET title = replace(replace(replace(replace(replace(title, '&quot;', '"'), '&#39;', ''''), '&lt;', '<'), '&gt;', '>'), '&amp;', '&') WHERE title ~ '&(quot|#39|lt|gt|amp);';
ALTER TABLE assets ADD COLUMN IF NOT EXISTS sector TEXT;
ALTER TABLE assets ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'pick';   -- pick: may be bought | past: left the indexes, only for backtests | view: shown in Market only
CREATE TABLE IF NOT EXISTS index_members (             -- who was in an index, and when
  index_id    TEXT NOT NULL,                           -- sp500 | ndx
  symbol      TEXT NOT NULL,
  start_date  DATE NOT NULL,
  end_date    DATE,
  PRIMARY KEY (index_id, symbol, start_date)
);
CREATE TABLE IF NOT EXISTS quotes (                    -- the latest quote of everything shown in Market
  symbol  TEXT PRIMARY KEY,
  data    JSONB NOT NULL,
  ts      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS owner_rules (               -- never hold | at most | at least: what the owner knows and the data does not
  id          SERIAL PRIMARY KEY,
  subject     TEXT NOT NULL,                           -- a symbol, or sector:Energy
  kind        TEXT NOT NULL,
  value       NUMERIC,
  reason      TEXT,
  until       DATE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at    TIMESTAMPTZ
);
ALTER TABLE paper_trades ADD COLUMN IF NOT EXISTS undone BOOLEAN NOT NULL DEFAULT FALSE;
CREATE TABLE IF NOT EXISTS review_packets (            -- one per daily portfolio: what the reviewer gets, and who answered
  target_id    INT PRIMARY KEY REFERENCES portfolio_targets(id) ON DELETE CASCADE,
  weights      JSONB NOT NULL,
  candidates   JSONB NOT NULL DEFAULT '[]',
  evidence     JSONB NOT NULL DEFAULT '[]',
  status       TEXT NOT NULL DEFAULT 'waiting',        -- waiting | done | expired
  provider     TEXT,                                   -- claude | gemini
  reviewed_id  INT,
  fallback_at  TIMESTAMPTZ NOT NULL,
  settled_at   TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE review_packets ADD COLUMN IF NOT EXISTS kept BOOLEAN NOT NULL DEFAULT FALSE;   -- the followed portfolio stayed; the review starts from what it holds now
CREATE TABLE IF NOT EXISTS alerts (                    -- things about followed holdings worth knowing, each told once
  id         SERIAL PRIMARY KEY,
  kind       TEXT NOT NULL,                            -- drop | filing | earnings | behind | stale | decision
  symbol     TEXT NOT NULL DEFAULT '',
  day        DATE NOT NULL,
  title      TEXT NOT NULL,
  detail     TEXT,
  url        TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  seen_at    TIMESTAMPTZ,
  pushed_at  TIMESTAMPTZ,
  UNIQUE (kind, symbol, day)
);
CREATE TABLE IF NOT EXISTS push_devices (              -- browsers that asked for notifications
  endpoint   TEXT PRIMARY KEY,
  keys       JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS fundamentals (
  symbol      TEXT PRIMARY KEY,
  data        JSONB NOT NULL,
  fetched_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS candidate_mixes (
  id          SERIAL PRIMARY KEY,
  seed        TEXT UNIQUE,                 -- set on mixes the app adds itself, so each is added once
  name        TEXT NOT NULL,
  weights     JSONB NOT NULL,
  source      TEXT,
  url         TEXT,
  note        TEXT,
  adopted_id  INT,                         -- the portfolio tracking it
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at  TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS analyst_picks (
  id              SERIAL PRIMARY KEY,
  symbol          TEXT NOT NULL,
  analyst         TEXT,
  firm            TEXT,
  url             TEXT NOT NULL,
  note            TEXT,
  recommended_on  DATE NOT NULL,
  entry_date      DATE,                    -- first close on or after that day; null until it is in
  entry_price     NUMERIC,                 -- as stored that day, in the listing's own currency
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at      TIMESTAMPTZ
);
ALTER TABLE analyst_picks ADD COLUMN IF NOT EXISTS auto BOOLEAN NOT NULL DEFAULT FALSE;   -- logged by the nightly run
ALTER TABLE analyst_picks ADD COLUMN IF NOT EXISTS rating TEXT;                            -- buy, hold or sell; null on picks entered by hand, which count as buy
ALTER TABLE analyst_picks ADD COLUMN IF NOT EXISTS grade TEXT;                             -- the firm's own word for it
ALTER TABLE analyst_picks ADD COLUMN IF NOT EXISTS action TEXT;                            -- new, up, down or same
ALTER TABLE analyst_picks ADD COLUMN IF NOT EXISTS target NUMERIC;
ALTER TABLE analyst_picks ADD COLUMN IF NOT EXISTS target_before NUMERIC;
ALTER TABLE analyst_picks ADD COLUMN IF NOT EXISTS entry_from DATE;                        -- the next day when it came out after the close
CREATE TABLE IF NOT EXISTS build_runs (              -- every backtest made in Build, so none is lost when it is not tracked
  id          SERIAL PRIMARY KEY,
  settings    JSONB NOT NULL,
  result      JSONB NOT NULL,                        -- everything but the first portfolio, which is a hidden row in portfolio_targets
  target_id   INT,
  tracked     JSONB NOT NULL DEFAULT '{}',           -- place in the result: the portfolio that tracks it
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS analyst_picks_once ON analyst_picks (symbol, recommended_on, lower(coalesce(analyst, '')), lower(coalesce(firm, ''))) WHERE deleted_at IS NULL;
`;

/**
 * Postgres keeps up to 1 GB of write-ahead log by default, more than a small hosted volume holds, so one bulk price
 * load can fill the disk and stop the database. Cap it. Needs superuser; anywhere else the default stays.
 */
async function limitWal(): Promise<void> {
  try {
    const { rows } = await getPool().query("SELECT setting::int AS mb FROM pg_settings WHERE name = 'max_wal_size'");
    if (rows[0]?.mb <= 128) return;
    await getPool().query("ALTER SYSTEM SET max_wal_size = '128MB'");
    await getPool().query("ALTER SYSTEM SET min_wal_size = '32MB'");
    await getPool().query("SELECT pg_reload_conf()");
  } catch (e) { console.warn("[db] WAL limit not set:", e instanceof Error ? e.message : e); }
}

/**
 * One-off fresh start: when RESET_TRADING_DATA holds a value not seen before, drop this app's own tables and begin
 * empty. Tables are named from the schema above, because the database is shared with another app.
 */
async function resetOnce(): Promise<void> {
  const marker = process.env.RESET_TRADING_DATA;
  if (!marker) return;
  const pool = getPool();
  if ((await pool.query("SELECT to_regclass('public.settings') AS t")).rows[0].t) {
    const { rows } = await pool.query("SELECT 1 FROM public.settings WHERE key = 'reset_marker' AND value = $1::jsonb", [JSON.stringify(marker)]);
    if (rows.length) return;
  }
  const tables = [...SCHEMA.matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)].map((m) => `public.${m[1]}`);
  const kind = (await pool.query("SELECT relkind FROM pg_class WHERE oid = to_regclass('public.prices')")).rows[0]?.relkind;
  if (kind === "v") await pool.query("DROP VIEW public.prices");
  if (kind === "r") tables.push("public.prices");
  await pool.query(`DROP TABLE IF EXISTS ${tables.join(", ")}`);
  await pool.query(SCHEMA);
  await setSetting("reset_marker", marker);
  console.log(`[db] fresh start: ${tables.length} trading tables recreated empty`);
}

/** Drop what nothing reads any more, so a small volume never fills up: a sweep alone writes 2 MB of results a day. */
export async function prune(): Promise<void> {
  await q(`DELETE FROM backtests WHERE run_id NOT IN (SELECT id FROM runs WHERE kind = 'scenarios' AND status = 'done' ORDER BY id DESC LIMIT 3)
           AND run_id NOT IN (SELECT id FROM runs WHERE status = 'running')`);
  await q(`DELETE FROM price_fetch_log WHERE ts < now() - interval '14 days'`);
  await q(`DELETE FROM review_packets WHERE created_at < now() - interval '30 days'`);
  await q(`DELETE FROM alerts WHERE created_at < now() - interval '60 days'`);
  await q(`DELETE FROM portfolio_targets WHERE origin = 'candidate' AND draft AND created_at < now() - interval '60 days' AND id NOT IN (SELECT target_id FROM forecasts WHERE evaluated_at IS NULL AND target_id IS NOT NULL)`);
  await q(`DELETE FROM signals WHERE published < now() - interval '180 days'`);
  await q(`DELETE FROM wealth_documents w WHERE dataset <> 'networth' AND (SELECT count(*) FROM wealth_documents n WHERE n.dataset = w.dataset AND n.as_of > w.as_of) >= 60`);
}

export async function migrate(): Promise<boolean> {
  if (!dbConfigured()) {
    lastError = "DATABASE_URL is not set";
    return false;
  }
  try {
    await limitWal();
    await resetOnce();
    await getPool().query(SCHEMA);
    ready = true;
    lastError = null;
    return true;
  } catch (e) {
    ready = false;
    lastError = e instanceof Error ? e.message : String(e);
    return false;
  }
}

export async function closeDb(): Promise<void> {
  if (pool) await pool.end();
  pool = null;
  ready = false;
}

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const row = await q1<{ value: T }>("SELECT value FROM settings WHERE key=$1", [key]);
  return row ? row.value : fallback;
}
export async function setSetting(key: string, value: unknown): Promise<void> {
  await q("INSERT INTO settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value", [key, JSON.stringify(value)]);
}
