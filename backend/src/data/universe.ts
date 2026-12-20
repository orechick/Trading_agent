import { q } from "../db.js";

export interface Asset {
  symbol: string;
  name: string;
  market: "US" | "IL";
  kind: "etf" | "stock";
  asset_class: "equity" | "bond" | "gold" | "commodity" | "reit";
  currency: "USD" | "ILA";
  active: boolean;
}

type Seed = [symbol: string, name: string, kind: Asset["kind"], cls: Asset["asset_class"]];

const US_ETFS: Seed[] = [
  ["SPY", "S&P 500", "etf", "equity"], ["QQQ", "Nasdaq 100", "etf", "equity"], ["VT", "Total World", "etf", "equity"],
  ["IWM", "US Small Cap", "etf", "equity"], ["EFA", "Intl Developed", "etf", "equity"], ["EEM", "Emerging Markets", "etf", "equity"],
  ["XLK", "Technology", "etf", "equity"], ["XLF", "Financials", "etf", "equity"], ["XLE", "Energy", "etf", "equity"],
  ["XLV", "Healthcare", "etf", "equity"], ["EIS", "MSCI Israel (US-listed)", "etf", "equity"],
  ["VNQ", "US Real Estate", "etf", "reit"], ["GLD", "Gold", "etf", "gold"], ["DBC", "Commodities", "etf", "commodity"],
  ["BND", "Total US Bond", "etf", "bond"], ["TLT", "Treasury 20+Y", "etf", "bond"], ["IEF", "Treasury 7-10Y", "etf", "bond"],
  ["TIP", "TIPS", "etf", "bond"], ["SHY", "Treasury 1-3Y", "etf", "bond"],
];

const US_STOCKS: Seed[] = [
  ["AAPL", "Apple"], ["MSFT", "Microsoft"], ["NVDA", "Nvidia"], ["GOOGL", "Alphabet"], ["AMZN", "Amazon"],
  ["META", "Meta"], ["TSLA", "Tesla"], ["AVGO", "Broadcom"], ["BRK-B", "Berkshire Hathaway"], ["JPM", "JPMorgan"],
  ["LLY", "Eli Lilly"], ["V", "Visa"], ["UNH", "UnitedHealth"], ["XOM", "Exxon Mobil"], ["MA", "Mastercard"],
  ["JNJ", "Johnson & Johnson"], ["PG", "Procter & Gamble"], ["HD", "Home Depot"], ["COST", "Costco"], ["ABBV", "AbbVie"],
  ["WMT", "Walmart"], ["NFLX", "Netflix"], ["BAC", "Bank of America"], ["KO", "Coca-Cola"], ["CRM", "Salesforce"],
  ["ORCL", "Oracle"], ["CVX", "Chevron"], ["MRK", "Merck"], ["AMD", "AMD"], ["PEP", "PepsiCo"],
].map(([s, n]) => [s, n, "stock", "equity"] as Seed);

const IL_STOCKS: Seed[] = [
  ["LUMI.TA", "Bank Leumi"], ["POLI.TA", "Bank Hapoalim"], ["TEVA.TA", "Teva"], ["NICE.TA", "NICE"],
  ["ESLT.TA", "Elbit Systems"], ["ICL.TA", "ICL Group"], ["BEZQ.TA", "Bezeq"], ["DSCT.TA", "Discount Bank"],
  ["MZTF.TA", "Mizrahi Tefahot"], ["AZRG.TA", "Azrieli Group"],
].map(([s, n]) => [s, n, "stock", "equity"] as Seed);

export const DEFAULT_UNIVERSE: Asset[] = [
  ...US_ETFS.map(([symbol, name, kind, asset_class]) => ({ symbol, name, kind, asset_class, market: "US" as const, currency: "USD" as const, active: true })),
  ...US_STOCKS.map(([symbol, name, kind, asset_class]) => ({ symbol, name, kind, asset_class, market: "US" as const, currency: "USD" as const, active: true })),
  ...IL_STOCKS.map(([symbol, name, kind, asset_class]) => ({ symbol, name, kind, asset_class, market: "IL" as const, currency: "ILA" as const, active: true })),
];

/** FX series needed to express Tel-Aviv prices (quoted in agorot) in USD. */
export const FX_SYMBOL = "USDILS=X";

export async function seedUniverse(): Promise<void> {
  for (const a of DEFAULT_UNIVERSE) {
    await q(
      `INSERT INTO assets(symbol,name,market,kind,asset_class,currency) VALUES($1,$2,$3,$4,$5,$6)
       ON CONFLICT(symbol) DO NOTHING`,
      [a.symbol, a.name, a.market, a.kind, a.asset_class, a.currency],
    );
  }
}

export async function listAssets(activeOnly = true): Promise<Asset[]> {
  return q<Asset>(`SELECT symbol,name,market,kind,asset_class,currency,active FROM assets ${activeOnly ? "WHERE active" : ""} ORDER BY kind, market DESC, symbol`);
}

export function normalizeSymbol(raw: string): string | null {
  const s = raw.trim().toUpperCase();
  return /^[A-Z0-9][A-Z0-9.\-^=]{0,14}$/.test(s) ? s : null;
}

export async function upsertAsset(a: Partial<Asset> & { symbol: string }): Promise<Asset> {
  const symbol = normalizeSymbol(a.symbol);
  if (!symbol) throw new Error("Invalid symbol");
  const il = symbol.endsWith(".TA");
  const rows = await q<Asset>(
    `INSERT INTO assets(symbol,name,market,kind,asset_class,currency,active) VALUES($1,$2,$3,$4,$5,$6,TRUE)
     ON CONFLICT(symbol) DO UPDATE SET name=EXCLUDED.name, kind=EXCLUDED.kind, asset_class=EXCLUDED.asset_class, active=TRUE
     RETURNING symbol,name,market,kind,asset_class,currency,active`,
    [symbol, a.name?.slice(0, 80) || symbol, il ? "IL" : "US", a.kind === "etf" ? "etf" : "stock",
      ["equity", "bond", "gold", "commodity", "reit"].includes(a.asset_class ?? "") ? a.asset_class : "equity", il ? "ILA" : "USD"],
  );
  return rows[0];
}

export async function deactivateAsset(symbol: string): Promise<void> {
  await q("UPDATE assets SET active=FALSE WHERE symbol=$1", [symbol]);
}
