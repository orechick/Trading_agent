/**
 * Company accounts and filings from SEC EDGAR (public, no key). Funds and companies that file only in Tel Aviv
 * have no EDGAR accounts and are reported as such. Nothing here is estimated: a missing figure stays empty.
 */
import { q, q1 } from "../db.js";

const UA = () => process.env.SEC_USER_AGENT || "AutoTrader self-hosted portfolio research";
/** Tel Aviv listings that also file with the SEC under a US ticker. */
const DUAL: Record<string, string> = { "TEVA.TA": "TEVA", "NICE.TA": "NICE", "ESLT.TA": "ESLT", "ICL.TA": "ICL", "NVMI.TA": "NVMI", "TSEM.TA": "TSEM", "CAMT.TA": "CAMT", "ORA.TA": "ORA", "ENLT.TA": "ENLT", "FORTY.TA": "FORTY" };

export interface Fundamentals {
  symbol: string; available: boolean; note?: string; company?: string; exchange?: string; currency?: string; asOf?: string;
  revenue?: number | null; revenueGrowth?: number | null; netIncome?: number | null; netMargin?: number | null; operatingMargin?: number | null; eps?: number | null;
  roe?: number | null; debtToEquity?: number | null; freeCashFlow?: number | null; shares?: number | null;
  filings?: { form: string; date: string; url: string }[]; fetchedAt: string;
}

async function sec(url: string): Promise<any> {
  const res = await fetch(url, { headers: { "User-Agent": UA(), Accept: "application/json" }, signal: AbortSignal.timeout(25000) });
  if (!res.ok) throw new Error(`SEC EDGAR HTTP ${res.status}`);
  return res.json();
}

let directory: { map: Map<string, { cik: number; name: string; exchange: string }>; ts: number } | null = null;
export async function companyDirectory() {
  if (directory && Date.now() - directory.ts < 7 * 86400000) return directory.map;
  const j = await sec("https://www.sec.gov/files/company_tickers_exchange.json");
  const f = (j.fields as string[]).reduce<Record<string, number>>((a, n, i) => ({ ...a, [n]: i }), {});
  directory = { map: new Map((j.data as any[]).map((r) => [String(r[f.ticker]).toUpperCase(), { cik: r[f.cik], name: r[f.name], exchange: r[f.exchange] ?? "" }])), ts: Date.now() };
  return directory.map;
}

interface Fact { start?: string; end: string; val: number; filed: string; form: string }
const DAY = 86400000, days = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / DAY;

/** Last twelve months of a flow figure: the last full year, plus the current year so far, minus the same months a year earlier. */
export function trailing(facts: Fact[]): { value: number; end: string; prior: number | null } | null {
  const by = new Map<string, Fact>();
  for (const f of facts) { if (!f.start) continue; const k = `${f.start}|${f.end}`, o = by.get(k); if (!o || f.filed > o.filed) by.set(k, f); }
  const all = [...by.values()], annual = all.filter((f) => { const d = days(f.start!, f.end); return d > 340 && d < 390; }).sort((a, b) => b.end.localeCompare(a.end));
  if (!annual.length) return null;
  const fy = annual[0], near = (a: string, b: string, tol = 12) => Math.abs(days(a, b)) <= tol, yearAgo = (d: string) => new Date(Date.parse(d) - 365 * DAY).toISOString().slice(0, 10);
  const prevFy = annual.find((f) => near(f.end, yearAgo(fy.end)));
  const ytd = all.filter((f) => f.end > fy.end && near(f.start!, fy.end, 8)).sort((a, b) => b.end.localeCompare(a.end))[0];
  const old = ytd && all.find((f) => near(f.start!, fy.start!) && near(f.end, yearAgo(ytd.end)) && days(f.start!, f.end) < 340);
  if (ytd && old) return { value: fy.val + ytd.val - old.val, end: ytd.end, prior: fy.val };
  return { value: fy.val, end: fy.end, prior: prevFy?.val ?? null };
}
const latest = (facts: Fact[]) => facts.slice().sort((a, b) => b.end.localeCompare(a.end) || b.filed.localeCompare(a.filed))[0];

export function parseFacts(symbol: string, facts: any, submissions: any, info: { cik: number; name: string; exchange: string }): Fundamentals {
  const ns = facts?.facts?.["us-gaap"] ?? {}, ifrs = facts?.facts?.["ifrs-full"] ?? {}, dei = facts?.facts?.dei ?? {};
  let currency = "USD";
  const pick = (names: string[], unit?: string): Fact[] => {
    let best: Fact[] = [];
    for (const n of names) {
      const u = (ns[n] ?? ifrs[n] ?? dei[n])?.units; if (!u) continue;
      const key = unit ? Object.keys(u).find((k) => k.toLowerCase().includes(unit.toLowerCase())) : u.USD ? "USD" : Object.keys(u)[0];
      if (!key) continue;
      const list = u[key] as Fact[];
      if (!best.length || (latest(list)?.end ?? "") > (latest(best)?.end ?? "")) { best = list; if (!unit) currency = key; }   // companies change tags over the years: use the live one
    }
    return best;
  };
  const rev = trailing(pick(["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "SalesRevenueNet", "RevenuesNetOfInterestExpense", "RevenueFromContractWithCustomerIncludingAssessedTax", "Revenue"]));
  const net = trailing(pick(["NetIncomeLoss", "ProfitLossAttributableToOwnersOfParent", "ProfitLoss"]));
  const op = trailing(pick(["OperatingIncomeLoss", "ProfitLossFromOperatingActivities"]));
  const eps = trailing(pick(["EarningsPerShareDiluted", "DilutedEarningsLossPerShare"], "/shares"));
  const cfo = trailing(pick(["NetCashProvidedByUsedInOperatingActivities", "CashFlowsFromUsedInOperatingActivities"]));
  const capex = trailing(pick(["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets", "PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities"]));
  const equity = latest(pick(["StockholdersEquity", "EquityAttributableToOwnersOfParent", "Equity"])), debt = latest(pick(["LongTermDebt", "LongTermDebtNoncurrent", "LongtermBorrowings"]));
  const shares = latest(pick(["EntityCommonStockSharesOutstanding"], "shares"));
  // only divide figures that describe the same period
  const same = (a: { end: string } | null | undefined, b: { end: string } | null | undefined) => !!a && !!b && Math.abs(days(a.end, b.end)) < 100;
  const r = submissions?.filings?.recent, filings: Fundamentals["filings"] = [];
  for (let i = 0; r && i < r.form.length && filings.length < 4; i++) if (/^(10-K|10-Q|20-F|40-F|8-K)$/.test(r.form[i]) && !(r.form[i] === "8-K" && filings.some((f) => f.form === "8-K")))
    filings.push({ form: r.form[i], date: r.filingDate[i], url: `https://www.sec.gov/Archives/edgar/data/${info.cik}/${String(r.accessionNumber[i]).replace(/-/g, "")}/${r.primaryDocument[i]}` });
  return {
    symbol, available: true, company: info.name, exchange: info.exchange, currency, asOf: net?.end ?? rev?.end,
    revenue: rev?.value ?? null, revenueGrowth: rev?.prior && rev.prior > 0 ? rev.value / rev.prior - 1 : null, netIncome: net?.value ?? null,
    netMargin: same(rev, net) && rev!.value > 0 ? net!.value / rev!.value : null, operatingMargin: same(rev, op) && rev!.value > 0 ? op!.value / rev!.value : null, eps: eps?.value ?? null,
    roe: same(net, equity) && equity.val > 0 ? net!.value / equity.val : null, debtToEquity: same(debt, equity) && equity.val > 0 ? debt.val / equity.val : null,
    freeCashFlow: same(cfo, capex) ? cfo!.value - capex!.value : null, shares: shares?.val ?? null, filings, fetchedAt: new Date().toISOString(),
  };
}

export async function getFundamentals(symbol: string, kind = "stock"): Promise<Fundamentals> {
  const none = (note: string): Fundamentals => ({ symbol, available: false, note, fetchedAt: new Date().toISOString() });
  if (kind === "etf") return none("Fund: no company accounts");
  const hit = await q1<{ data: Fundamentals; age: number }>(`SELECT data, extract(epoch FROM now() - fetched_at)::float AS age FROM fundamentals WHERE symbol = $1`, [symbol]);
  if (hit && hit.age < (hit.data.available ? 3 * 86400 : 6 * 3600)) return hit.data;
  const us = symbol.endsWith(".TA") ? DUAL[symbol] : symbol;
  let out: Fundamentals;
  if (!us) out = none("Files in Tel Aviv only");
  else try {
    const info = (await companyDirectory()).get(us);
    if (!info) out = none("Not found in SEC EDGAR");
    else {
      const cik = String(info.cik).padStart(10, "0");
      const [facts, subs] = await Promise.all([sec(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`), sec(`https://data.sec.gov/submissions/CIK${cik}.json`)]);
      out = parseFacts(symbol, facts, subs, info);
    }
  } catch (e) { if (hit?.data.available) return hit.data; out = none(`Accounts unavailable: ${e instanceof Error ? e.message : String(e)}`); }
  await q(`INSERT INTO fundamentals (symbol, data, fetched_at) VALUES ($1,$2,now()) ON CONFLICT (symbol) DO UPDATE SET data = EXCLUDED.data, fetched_at = now()`, [symbol, JSON.stringify(out)]);
  return out;
}
