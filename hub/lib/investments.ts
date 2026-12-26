import { getSetting, q, q1, setSetting, transaction } from "./db";
import { sharePrice, usdIls } from "./backend";
import { today } from "./format";

/** The Bank of Israel's representative dollar rate. */
async function boiRate(): Promise<number | null> {
  try {
    const res = await fetch("https://www.boi.org.il/PublicApi/GetExchangeRate?key=USD", { cache: "no-store", signal: AbortSignal.timeout(6000) });
    const rate = Number(((await res.json()) as { currentExchangeRate?: number }).currentExchangeRate);
    return rate > 1 && rate < 10 ? rate : null;
  } catch {
    return null;
  }
}

const saveRate = (rate: number) => Promise.all([setSetting("usd_ils", rate), setSetting("usd_ils_on", today())]);

export async function fxRate(currency: string): Promise<number | null> {
  if (currency === "ILS") return 1;
  if (currency !== "USD") return null;
  const live = await usdIls();
  if (live) {
    await saveRate(live);
    return live;
  }
  const official = await boiRate();
  if (official) {
    await saveRate(official);
    return official;
  }
  return getSetting<number | null>("usd_ils", null);
}

/** Records an account's value on a date. Returns an error message, or null when it was saved. */
export async function writeSnapshot(
  accountId: number, value: number, currency: string, asOf: string, source: string,
  more: { pulledOn?: string; details?: object | null; rate?: number | null } = {},
): Promise<string | null> {
  const rate = more.rate || (await fxRate(currency));
  if (!rate) return "חסר שער דולר — יש להזין אותו בהגדרות";
  await q(
    `INSERT INTO investment_snapshots (account_id, as_of, value, value_ils, source, pulled_on, details) VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (account_id, as_of) DO UPDATE SET value = EXCLUDED.value, value_ils = EXCLUDED.value_ils, source = EXCLUDED.source,
       pulled_on = EXCLUDED.pulled_on, details = coalesce(EXCLUDED.details, investment_snapshots.details)`,
    [accountId, asOf, value, value * rate, source, more.pulledOn ?? today(), more.details ? JSON.stringify(more.details) : null],
  );
  return null;
}

export const KINDS = ["brokerage", "pension", "gemel", "hishtalmut", "gemel_invest", "savings_policy", "deposit", "real_estate", "rsu", "other"];
export const LIQUID_KINDS = ["brokerage", "deposit", "gemel_invest", "savings_policy"];

// ---------- IBKR Flex Web Service: read-only statements, needs no running gateway ----------
const FLEX = "https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService";
export const flexConfigured = () => Boolean(process.env.IBKR_FLEX_TOKEN && process.env.IBKR_FLEX_QUERY_ID);

const FLEX_ERRORS: Record<string, string> = {
  "1012": "הטוקן של IBKR פג — יש ליצור חדש",
  "1013": "IBKR חוסם את הכתובת — יש להסיר את הגבלת ה-IP מהטוקן",
  "1014": "מספר השאילתה (Query ID) שגוי",
  "1015": "הטוקן של IBKR שגוי",
};
const RETRY = ["1001", "1004", "1005", "1006", "1007", "1008", "1009", "1018", "1019", "1021"];

const attr = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? "";
const element = (xml: string, name: string) => new RegExp(`<${name}>([^<]*)</${name}>`, "i").exec(xml)?.[1]?.trim() ?? "";

export interface FlexValue { account: string; value: number; currency: string; asOf: string }

/** Latest net asset value per account from an Activity Flex Query that includes "Net Asset Value (NAV) in Base". */
export function parseFlex(xml: string): FlexValue[] {
  const currencies = new Map<string, string>();
  for (const [tag] of xml.matchAll(/<AccountInformation\b[^>]*>/g)) currencies.set(attr(tag, "accountId"), attr(tag, "currency"));
  const latest = new Map<string, FlexValue>();
  for (const [tag] of xml.matchAll(/<EquitySummaryByReportDateInBase\b[^>]*>/g)) {
    const day = attr(tag, "reportDate").replace(/\D/g, "");
    const total = attr(tag, "total");
    if (day.length !== 8 || total === "" || !Number.isFinite(Number(total))) continue;
    const account = attr(tag, "accountId");
    const asOf = `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}`;
    const previous = latest.get(account);
    if (previous && previous.asOf >= asOf) continue;
    latest.set(account, { account, value: Number(total), currency: attr(tag, "currency") || currencies.get(account) || "", asOf });
  }
  return [...latest.values()];
}

async function flexCall(base: string, query: string): Promise<string> {
  const url = new URL(base);
  // The token goes only to IBKR, whatever address the reply names.
  if (!url.hostname.endsWith(".interactivebrokers.com") || url.protocol !== "https:") throw new Error("כתובת לא צפויה בתשובת IBKR");
  url.search = new URLSearchParams({ v: "3", t: process.env.IBKR_FLEX_TOKEN!, q: query }).toString();
  const res = await fetch(url, { headers: { "User-Agent": "financial-hub" }, cache: "no-store", signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`IBKR ענה ${res.status}`);
  return res.text();
}

export async function fetchFlex(): Promise<FlexValue[]> {
  const first = await flexCall(`${FLEX}/SendRequest`, process.env.IBKR_FLEX_QUERY_ID!);
  const reference = element(first, "ReferenceCode");
  const problem = (xml: string) => FLEX_ERRORS[element(xml, "ErrorCode")] ?? `IBKR: ${element(xml, "ErrorMessage") || "תשובה לא מזוהה"}`;
  if (!reference) throw new Error(problem(first));
  for (let attempt = 0; attempt < 6; attempt++) {
    await new Promise((r) => setTimeout(r, attempt ? 5000 : 1500));
    const xml = await flexCall(element(first, "Url") || `${FLEX}/GetStatement`, reference);
    if (xml.includes("<FlexQueryResponse")) return parseFlex(xml);
    if (!RETRY.includes(element(xml, "ErrorCode"))) throw new Error(problem(xml));
  }
  throw new Error("IBKR עדיין מכין את הדוח — נסו שוב בעוד דקה");
}

/** Pulls every IBKR account's value into the Hub, creating the account the first time. */
export async function syncFlex(): Promise<string> {
  const values = await fetchFlex();
  if (!values.length) throw new Error("בדוח של IBKR חסר החלק Net Asset Value (NAV) in Base");
  const saved: string[] = [];
  for (const v of values) {
    if (v.currency !== "USD" && v.currency !== "ILS") throw new Error(`מטבע הבסיס של IBKR (${v.currency || "לא צוין"}) לא נתמך — יש לכלול בדוח את Account Information`);
    const ref = `ibkr:${v.account}`;
    let row = await q1<{ id: number }>("SELECT id FROM investment_accounts WHERE external_ref = $1", [ref]);
    // An IBKR account that was added by hand is adopted instead of being counted twice.
    if (!row && values.length === 1) {
      const manual = await q<{ id: number }>(
        "SELECT id FROM investment_accounts WHERE active AND external_ref IS NULL AND provider ILIKE '%ibkr%' AND currency = $1", [v.currency]);
      if (manual.length === 1) {
        row = manual[0];
        await q("UPDATE investment_accounts SET external_ref = $2 WHERE id = $1", [row.id, ref]);
      }
    }
    row ??= await q1<{ id: number }>(
      "INSERT INTO investment_accounts (name, provider, kind, currency, liquid, external_ref) VALUES ('Interactive Brokers','IBKR','brokerage',$1,true,$2) RETURNING id",
      [v.currency, ref],
    );
    const error = await writeSnapshot(row!.id, v.value, v.currency, v.asOf, "ibkr");
    if (error) throw new Error(error);
    saved.push(`${Math.round(v.value).toLocaleString()} ${v.currency} (${v.asOf})`);
  }
  return `עודכן מ-IBKR: ${saved.join(", ")}`;
}

export const isSymbol = (s: string) => /^[A-Z][A-Z.]{0,9}$/.test(s);
/** A move this large in one refresh is a share split or a bad price, not a market day. */
const plausible = (before: number, after: number) => before <= 0 || (after / before > 0.6 && after / before < 1.67);

/**
 * Share counts and vest schedules come from one broker pull and are not read again. A vest whose date has come joins
 * the held shares here. Returns how much each account's count grew, as a ratio.
 */
export async function applyVests(): Promise<Map<number, number>> {
  const grown = new Map<number, number>();
  await transaction(async () => {
    const due = await q<{ id: number; account_id: number; shares: string }>(
      `UPDATE rsu_vests v SET vested = true, projected = true FROM rsu_grants g, investment_accounts a
       WHERE g.id = v.grant_id AND a.id = g.account_id AND a.active AND a.verified_on IS NOT NULL AND NOT v.vested AND v.vest_on <= $1
       RETURNING v.id, g.account_id, v.shares`, [today()]);
    for (const accountId of new Set(due.map((d) => d.account_id))) {
      const past = await q1<{ kept: string | null }>(
        `SELECT 1 - sum(shares_withheld) / nullif(sum(shares), 0) AS kept FROM (
           SELECT v.shares, v.shares_withheld FROM rsu_vests v JOIN rsu_grants g ON g.id = v.grant_id
           WHERE g.account_id = $1 AND v.vested AND NOT v.projected AND v.shares_withheld IS NOT NULL ORDER BY v.vest_on DESC LIMIT 4) recent`, [accountId]);
      const kept = past?.kept == null ? 1 : Math.min(1, Math.max(0, Number(past.kept)));
      let gross = 0;
      let net = 0;
      for (const d of due.filter((x) => x.account_id === accountId)) {
        const added = Math.round(Number(d.shares) * kept * 1e4) / 1e4;
        gross += Number(d.shares);
        net += added;
        await q("UPDATE rsu_vests SET added_shares = $2 WHERE id = $1", [d.id, added]);
      }
      const row = await q1<{ shares: string }>(
        "UPDATE investment_accounts SET shares = coalesce(shares, 0) + $2, unvested_shares = greatest(0, unvested_shares - $3) WHERE id = $1 RETURNING shares", [accountId, net, gross]);
      const before = Number(row!.shares) - net;
      if (before > 0) grown.set(accountId, Number(row!.shares) / before);
    }
  });
  return grown;
}

/** What the Hub itself changed in a share count after a day: vests by the schedule, less sales the user typed. */
export async function shareDrift(accountId: number, asOf: string): Promise<{ net: number; vested: number }> {
  const r = await q1<{ added: string; vested: string; sold: string }>(
    `SELECT (SELECT coalesce(sum(v.added_shares), 0) FROM rsu_vests v JOIN rsu_grants g ON g.id = v.grant_id WHERE g.account_id = $1 AND v.projected AND v.vest_on > $2) AS added,
       (SELECT coalesce(sum(v.shares), 0) FROM rsu_vests v JOIN rsu_grants g ON g.id = v.grant_id WHERE g.account_id = $1 AND v.projected AND v.vest_on > $2) AS vested,
       (SELECT coalesce(sum(shares), 0) FROM rsu_sales WHERE account_id = $1 AND sale_ref LIKE 'manual:%' AND sold_on > $2) AS sold`, [accountId, asOf]);
  return { net: Number(r!.added) - Number(r!.sold), vested: Number(r!.vested) };
}

/** Dollar cash next to employer stock: the amount is fixed until the next broker check, the exchange rate is not. */
async function refreshStaticCash(rate: number | null): Promise<string[]> {
  const problems: string[] = [];
  const rows = await q<{ id: number; name: string; value: string; pulled_on: string }>(
    `SELECT a.id, a.name, s.value, to_char(coalesce(s.pulled_on, s.as_of), 'YYYY-MM-DD') AS pulled_on FROM investment_accounts a
     JOIN LATERAL (SELECT value, pulled_on, as_of FROM investment_snapshots WHERE account_id = a.id ORDER BY as_of DESC LIMIT 1) s ON true
     WHERE a.active AND a.kind = 'brokerage' AND a.currency = 'USD' AND a.agent_ref IS NOT NULL
       AND EXISTS (SELECT 1 FROM positions p WHERE p.account_id = a.id) AND NOT EXISTS (SELECT 1 FROM positions p WHERE p.account_id = a.id AND p.symbol <> 'CASH')`);
  for (const a of rows) {
    const error = await writeSnapshot(a.id, Number(a.value), "USD", today(), "market", { pulledOn: a.pulled_on, rate });
    if (error) problems.push(`${a.name}: ${error}`);
  }
  return problems;
}

/**
 * Values accounts held as shares at the live price. An RSU account that has a dollar value but no share count yet gets
 * an estimate (value ÷ price), marked as such until the user enters the real number.
 */
export async function syncShares(): Promise<string[]> {
  const grown = await applyVests();
  // One rate for the whole run: the live source can fail between two accounts, and the fallback differs slightly.
  const rate = await fxRate("USD");
  const problems = await refreshStaticCash(rate);
  const rows = await q<{ id: number; name: string; symbol: string | null; shares: string | null; value: string | null }>(
    `SELECT a.id, a.name, a.symbol, a.shares, s.value FROM investment_accounts a
     LEFT JOIN LATERAL (SELECT value FROM investment_snapshots WHERE account_id = a.id ORDER BY as_of DESC LIMIT 1) s ON true
     WHERE a.active AND a.currency = 'USD' AND (a.shares IS NOT NULL OR a.kind = 'rsu')`,
  );
  for (const a of rows) {
    const symbol = a.symbol ?? /\b(ISRG|AMAT)\b/.exec(a.name)?.[1];
    if (!symbol) continue;
    const quote = await sharePrice(symbol);
    if (!quote) {
      problems.push(`${symbol}: אין מחיר`);
      continue;
    }
    const last = Number(a.value ?? 0);
    if (a.shares === null) {
      if (last <= 0) continue;
      await q("UPDATE investment_accounts SET symbol = $2, shares = $3, shares_estimated = true WHERE id = $1 AND shares IS NULL", [a.id, symbol, (last / quote.price).toFixed(4)]);
      continue;
    }
    const value = Number(a.shares) * quote.price;
    // Compared per share, so that a large vest is not taken for a bad price.
    if (!plausible(last * (grown.get(a.id) ?? 1), value)) {
      problems.push(`${symbol}: שינוי חריג במחיר, השווי לא עודכן`);
      continue;
    }
    // Dated by the price; an old stored price must not look like today's value.
    const error = await writeSnapshot(a.id, value, "USD", quote.asOf > today() ? today() : quote.asOf, "market", { rate });
    if (error) problems.push(`${symbol}: ${error}`);
  }
  return problems;
}
