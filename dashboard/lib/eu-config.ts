import type { RiskTier } from "./types";

export const EU_TICKERS = [
  "VGK", "FEZ", "EZU", "HEDJ",
  "EWG", "EWU", "EWQ", "EWI",
  "EWP", "EWL", "EWN", "IEV",
] as const;

export const EU_TICKER_INFO: Record<string, { class: string; name: string; country?: string }> = {
  VGK:  { class: "broad",   name: "Vanguard FTSE Europe" },
  FEZ:  { class: "broad",   name: "EURO STOXX 50" },
  EZU:  { class: "broad",   name: "iShares MSCI Eurozone" },
  HEDJ: { class: "hedged",  name: "WisdomTree Europe Hedged Equity" },
  EWG:  { class: "country", name: "iShares MSCI Germany",       country: "DE" },
  EWU:  { class: "country", name: "iShares MSCI United Kingdom", country: "GB" },
  EWQ:  { class: "country", name: "iShares MSCI France",        country: "FR" },
  EWI:  { class: "country", name: "iShares MSCI Italy",         country: "IT" },
  EWP:  { class: "country", name: "iShares MSCI Spain",         country: "ES" },
  EWL:  { class: "country", name: "iShares MSCI Switzerland",   country: "CH" },
  EWN:  { class: "country", name: "iShares MSCI Netherlands",   country: "NL" },
  IEV:  { class: "broad",   name: "iShares Europe" },
};

export const EU_INDICES = [
  { symbol: "^STOXX50E", name: "EURO STOXX 50",  region: "Eurozone" },
  { symbol: "^GDAXI",    name: "DAX 40",         region: "Germany" },
  { symbol: "^FTSE",     name: "FTSE 100",       region: "UK" },
  { symbol: "^FCHI",     name: "CAC 40",         region: "France" },
] as const;

export const EU_ALLOCATION: Record<RiskTier, Record<string, number>> = {
  conservative: {
    VGK: 0.30, FEZ: 0.15, EZU: 0.10, HEDJ: 0.15,
    EWL: 0.10, EWU: 0.10, EWG: 0.10,
  },
  moderate: {
    VGK: 0.20, FEZ: 0.12, EZU: 0.08, HEDJ: 0.10,
    EWG: 0.12, EWU: 0.10, EWQ: 0.08, EWL: 0.06,
    EWN: 0.06, EWI: 0.04, EWP: 0.04,
  },
  aggressive: {
    FEZ: 0.15, VGK: 0.12, EZU: 0.10,
    EWG: 0.14, EWQ: 0.10, EWI: 0.10, EWP: 0.08,
    EWN: 0.07, EWU: 0.06, EWL: 0.04, IEV: 0.04,
  },
};

export const MARKET_HOURS: Record<string, { open: string; close: string; tz: string }> = {
  US:   { open: "14:30", close: "21:00", tz: "UTC" },
  EU:   { open: "08:00", close: "16:30", tz: "UTC" },
  UK:   { open: "08:00", close: "16:30", tz: "UTC" },
  TASE: { open: "07:59", close: "15:14", tz: "UTC" },
};

export function isMarketOpen(market: keyof typeof MARKET_HOURS): boolean {
  const now = new Date();
  const hhmm = `${String(now.getUTCHours()).padStart(2, "0")}:${String(now.getUTCMinutes()).padStart(2, "0")}`;
  const day = now.getUTCDay();
  if (day === 0 || day === 6) return false;
  const h = MARKET_HOURS[market];
  return hhmm >= h.open && hhmm < h.close;
}

