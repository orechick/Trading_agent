import { fetchHistorical, fetchQuotes } from "./market.js";

export interface IndicatorResult {
  id: string;
  name: string;
  nameHe: string;
  type: "sell_signal" | "buy_signal" | "rebalance";
  indicator: string;
  condition: string;
  triggerValue: number;
  currentValue: number | null;
  triggered: boolean;
  action: string;
  actionHe: string;
  priority: "high" | "medium" | "low";
  source: string;
}

const SLOW_INDICATORS: Record<string, { value: number; updated: string; source: string }> = {
  SP500_PE: { value: 28.5, updated: "2026-12-01", source: "multpl.com estimate" },
  BOI_RATE: { value: 4.5, updated: "2026-12-01", source: "Bank of Israel" },
  FED_RATE: { value: 4.5, updated: "2026-12-01", source: "Federal Reserve" },
};

let cachedFredPE: { value: number; ts: number } | null = null;
let cachedFredRate: { value: number; ts: number } | null = null;

async function fetchFRED(series: string): Promise<number | null> {
  const key = process.env.FRED_API_KEY;
  if (!key) return null;
  try {
    const url = `https://api.stlouisfed.org/fred/series/observations?series_id=${series}&sort_order=desc&limit=1&api_key=${key}&file_type=json`;
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const json = await res.json();
    const val = parseFloat(json?.observations?.[0]?.value);
    return isNaN(val) ? null : val;
  } catch { return null; }
}

async function getSP500PE(): Promise<{ value: number; source: string }> {
  if (cachedFredPE && Date.now() - cachedFredPE.ts < 86400000)
    return { value: cachedFredPE.value, source: "FRED CAPE" };
  const cape = await fetchFRED("CAPE");
  if (cape) { cachedFredPE = { value: cape, ts: Date.now() }; return { value: cape, source: "FRED CAPE" }; }
  return { value: SLOW_INDICATORS.SP500_PE.value, source: SLOW_INDICATORS.SP500_PE.source };
}

async function getFedRate(): Promise<{ value: number; source: string }> {
  if (cachedFredRate && Date.now() - cachedFredRate.ts < 86400000)
    return { value: cachedFredRate.value, source: "FRED FEDFUNDS" };
  const rate = await fetchFRED("FEDFUNDS");
  if (rate) { cachedFredRate = { value: rate, ts: Date.now() }; return { value: rate, source: "FRED" }; }
  return { value: SLOW_INDICATORS.FED_RATE.value, source: SLOW_INDICATORS.FED_RATE.source };
}

async function getTA125YTD(): Promise<{ value: number | null; source: string }> {
  const h = await fetchHistorical("^TA125.TA", "1y");
  const year = new Date().toISOString().slice(0, 4);
  const ytd = h.prices.filter((_, i) => h.dates[i] >= `${year}-01-01`);
  if (ytd.length < 2) return { value: null, source: "unavailable" };
  return { value: (ytd[ytd.length - 1] / ytd[0] - 1) * 100, source: `${h.source} YTD` };
}

function geopoliticalScore(vix: number, goldChange: number): number {
  let score = 0;
  if (vix > 25) score += 0.3;
  if (vix > 35) score += 0.3;
  if (goldChange > 2) score += 0.2;
  if (goldChange > 5) score += 0.2;
  return Math.min(1, score);
}

export async function evaluateAllIndicators(): Promise<IndicatorResult[]> {
  const quotes = await fetchQuotes(["^VIX", "SPY", "GC=F", "USDILS=X", "^TA125.TA"]);
  const vix = quotes["^VIX"];
  const spy = quotes["SPY"];
  const gold = quotes["GC=F"];
  const usdils = quotes["USDILS=X"];

  const [pe, fedRate, ta125ytd] = await Promise.all([getSP500PE(), getFedRate(), getTA125YTD()]);

  const geoScore = geopoliticalScore(vix.price, gold.changePct);
  const spyDrawdown = spy.high52w ? ((spy.price - spy.high52w) / spy.high52w) * 100 : spy.changePct;

  const triggers: IndicatorResult[] = [
    {
      id: "sp500_pe", name: "S&P 500 P/E (CAPE)", nameHe: "מכפיל P/E של S&P 500",
      type: "sell_signal", indicator: "SP500_PE", condition: ">", triggerValue: 24,
      currentValue: pe.value, triggered: pe.value > 24,
      action: "Reduce S&P 500 by 5%, move to bonds", actionHe: "הפחת S&P ב-5%, העבר לאג\"ח",
      priority: "high", source: pe.source,
    },
    {
      id: "vix_panic", name: "VIX Panic", nameHe: "VIX פאניקה",
      type: "buy_signal", indicator: "VIX", condition: ">", triggerValue: 30,
      currentValue: vix.price, triggered: vix.price > 30,
      action: "Buy equities from bonds/cash", actionHe: "קנה מניות מהאג\"ח/כספי",
      priority: "high", source: vix.source,
    },
    {
      id: "vix_extreme", name: "VIX Extreme", nameHe: "VIX קיצוני",
      type: "buy_signal", indicator: "VIX", condition: ">", triggerValue: 35,
      currentValue: vix.price, triggered: vix.price > 35,
      action: "Aggressive dip buying", actionHe: "קנייה אגרסיבית בדיפ",
      priority: "high", source: vix.source,
    },
    {
      id: "sp500_correction", name: "S&P 500 Correction", nameHe: "תיקון S&P 500",
      type: "buy_signal", indicator: "SP500_DRAWDOWN", condition: "<", triggerValue: -10,
      currentValue: spyDrawdown, triggered: spyDrawdown < -10,
      action: "Buy 3-5% more from cash", actionHe: "קנה עוד 3-5% מהכספי",
      priority: "high", source: spy.source,
    },
    {
      id: "ta125_rally", name: "TA-125 Annual Rally", nameHe: "ת\"א-125 עלייה שנתית",
      type: "sell_signal", indicator: "TA125_YTD", condition: ">", triggerValue: 25,
      currentValue: ta125ytd.value, triggered: (ta125ytd.value ?? 0) > 25,
      action: "Sell half TA-125, move to gold/EM", actionHe: "מכור חצי מהרכיב, העבר לזהב/EM",
      priority: "medium", source: ta125ytd.source,
    },
    {
      id: "gold_high", name: "Gold Price", nameHe: "מחיר זהב",
      type: "sell_signal", indicator: "GOLD_USD", condition: ">", triggerValue: 5500,
      currentValue: gold.price, triggered: gold.price > 5500,
      action: "Take partial profits (2-3%)", actionHe: "קח רווחים חלקיים (2-3%)",
      priority: "low", source: gold.source,
    },
    {
      id: "usd_ils_low", name: "USD/ILS Low", nameHe: "דולר/שקל נמוך",
      type: "sell_signal", indicator: "USDILS", condition: "<", triggerValue: 3.0,
      currentValue: usdils.price, triggered: usdils.price > 0 && usdils.price < 3.0,
      action: "Increase unhedged USD exposure", actionHe: "הגדל חשיפה לא-מגודרת",
      priority: "medium", source: usdils.source,
    },
    {
      id: "usd_ils_high", name: "USD/ILS High", nameHe: "דולר/שקל גבוה",
      type: "sell_signal", indicator: "USDILS", condition: ">", triggerValue: 3.5,
      currentValue: usdils.price, triggered: usdils.price > 3.5,
      action: "Increase hedged portion", actionHe: "הגדל חלק מגודר",
      priority: "medium", source: usdils.source,
    },
    {
      id: "fed_hike", name: "Fed Rate Level", nameHe: "ריבית הפד",
      type: "sell_signal", indicator: "FED_RATE", condition: ">", triggerValue: 5.5,
      currentValue: fedRate.value, triggered: fedRate.value > 5.5,
      action: "Reduce real estate and tech", actionHe: "הקטן נדל\"ן וטכנולוגיה",
      priority: "high", source: fedRate.source,
    },
    {
      id: "boi_rate_cut", name: "Bank of Israel Rate", nameHe: "ריבית בנק ישראל",
      type: "buy_signal", indicator: "BOI_RATE", condition: "<", triggerValue: 3.0,
      currentValue: SLOW_INDICATORS.BOI_RATE.value, triggered: SLOW_INDICATORS.BOI_RATE.value < 3.0,
      action: "Increase TA Real Estate to 8%", actionHe: "הגדל נדל\"ן ת\"א לכיוון 8%",
      priority: "medium", source: SLOW_INDICATORS.BOI_RATE.source,
    },
    {
      id: "geopolitical", name: "Geopolitical Risk", nameHe: "סיכון גיאופוליטי",
      type: "buy_signal", indicator: "GEOPOLITICAL", condition: "<", triggerValue: 0.5,
      currentValue: geoScore, triggered: geoScore < 0.3,
      action: "Reduce gold to 5%, increase TA-125", actionHe: "הקטן זהב ל-5%, הגדל ת\"א-125",
      priority: "low", source: vix.source === "unavailable" || gold.source === "unavailable" ? "unavailable" : "VIX+Gold composite proxy",
    },
    {
      id: "quarterly_rebalance", name: "Quarterly Rebalance", nameHe: "בדיקת איזון רבעונית",
      type: "rebalance", indicator: "DRIFT_MAX", condition: ">", triggerValue: 25,
      currentValue: 0, triggered: false,
      action: "Rebalance drifted positions (>25%)", actionHe: "אזן מחדש פוזיציות שסטו (>25% מהיעד)",
      priority: "medium", source: "calculated",
    },
  ];

  // a missing quote means "unknown", never a signal
  return triggers.map((t) => (t.source === "unavailable" ? { ...t, currentValue: null, triggered: false } : t));
}

export function updateSlowIndicator(key: string, value: number, source: string) {
  SLOW_INDICATORS[key] = { value, updated: new Date().toISOString().slice(0, 10), source };
}
