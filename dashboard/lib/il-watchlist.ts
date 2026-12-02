export interface WatchlistHolding {
  ticker: string;
  securityId: string;
  name: string;
  nameHe: string;
  type: "etf_irish" | "etf_tracking" | "etf_sector" | "commodity" | "bond";
  amountIls: number;
  targetPct: number;
  hedging: "unhedged" | "hedged" | "ils" | "natural_usd";
  dividend: "accumulating" | "distributing";
  dividendYield?: number;
  sector: string;
}

export interface IndicatorTrigger {
  id: string;
  name: string;
  nameHe: string;
  type: "sell_signal" | "buy_signal" | "rebalance";
  indicator: string;
  condition: ">" | "<" | "between";
  triggerValue: number | [number, number];
  currentValue?: number;
  triggered: boolean;
  action: string;
  actionHe: string;
  priority: "high" | "medium" | "low";
}

export interface RebalanceCheck {
  ticker: string;
  name: string;
  targetPct: number;
  currentPct: number;
  driftPct: number;
  needsRebalance: boolean;
  action: string;
}

export const PORTFOLIO_85K: WatchlistHolding[] = [
  {
    ticker: "1159250.TA", securityId: "1159250", name: "iShares Core S&P 500 UCITS (CSPX)",
    nameHe: "iShares S&P 500 אירית צוברת", type: "etf_irish",
    amountIls: 12750, targetPct: 15, hedging: "unhedged", dividend: "accumulating",
    sector: "US Equity",
  },
  {
    ticker: "5121481.TA", securityId: "5121481", name: "Kesem KTF S&P 500 Hedged",
    nameHe: "קסם KTF S&P 500 מנוטרל מט\"ח", type: "etf_tracking",
    amountIls: 12750, targetPct: 15, hedging: "hedged", dividend: "accumulating",
    sector: "US Equity",
  },
  {
    ticker: "1159169.TA", securityId: "1159169", name: "iShares NASDAQ 100 UCITS (CNDX)",
    nameHe: "iShares נאסד\"ק 100 אירית צוברת", type: "etf_irish",
    amountIls: 8500, targetPct: 10, hedging: "unhedged", dividend: "accumulating",
    sector: "US Tech",
  },
  {
    ticker: "5118435.TA", securityId: "5118435", name: "Kesem KTF NASDAQ 100 Hedged",
    nameHe: "קסם KTF נאסד\"ק 100 מנוטרל מט\"ח", type: "etf_tracking",
    amountIls: 8500, targetPct: 10, hedging: "hedged", dividend: "accumulating",
    sector: "US Tech",
  },
  {
    ticker: "5113345.TA", securityId: "5113345", name: "Kesem KTF TA-125",
    nameHe: "קסם KTF ת\"א-125", type: "etf_tracking",
    amountIls: 11050, targetPct: 13, hedging: "ils", dividend: "distributing",
    sector: "IL Index",
  },
  {
    ticker: "1115864.TA", securityId: "1115864", name: "Tachlit TTF TA Banks-5",
    nameHe: "תכלית TTF ת\"א בנקים-5", type: "etf_sector",
    amountIls: 8500, targetPct: 10, hedging: "ils", dividend: "distributing",
    dividendYield: 0.04, sector: "IL Financials",
  },
  {
    ticker: "1146547.TA", securityId: "1146547", name: "Kesem ETF TA Real Estate",
    nameHe: "קסם ETF ת\"א נדל\"ן", type: "etf_sector",
    amountIls: 4250, targetPct: 5, hedging: "ils", dividend: "distributing",
    dividendYield: 0.03, sector: "IL Real Estate",
  },
  {
    ticker: "1159235.TA", securityId: "1159235", name: "iShares Core MSCI EM IMI (EIMI)",
    nameHe: "iShares שווקים מתפתחים", type: "etf_irish",
    amountIls: 6800, targetPct: 8, hedging: "unhedged", dividend: "accumulating",
    sector: "Emerging Markets",
  },
  {
    ticker: "1159094.TA", securityId: "1159094", name: "Kesem Gold",
    nameHe: "קסם זהב", type: "commodity",
    amountIls: 5950, targetPct: 7, hedging: "natural_usd", dividend: "accumulating",
    sector: "Commodities",
  },
  {
    ticker: "5131529.TA", securityId: "5131529", name: "Migdal Gov Bond ILS 2-5Y",
    nameHe: "מגדל מחקה אג\"ח ממשלתי שקלי 2-5 שנים", type: "bond",
    amountIls: 6800, targetPct: 8, hedging: "ils", dividend: "distributing",
    dividendYield: 0.04, sector: "IL Bonds",
  },
];

export const TOTAL_PORTFOLIO_ILS = PORTFOLIO_85K.reduce((s, h) => s + h.amountIls, 0);

export const HEDGING_BREAKDOWN = {
  unhedgedUsd: PORTFOLIO_85K.filter((h) => h.hedging === "unhedged" || h.hedging === "natural_usd")
    .reduce((s, h) => s + h.targetPct, 0),
  hedged: PORTFOLIO_85K.filter((h) => h.hedging === "hedged")
    .reduce((s, h) => s + h.targetPct, 0),
  pureIls: PORTFOLIO_85K.filter((h) => h.hedging === "ils")
    .reduce((s, h) => s + h.targetPct, 0),
};

export const EXPECTED_DIVIDENDS = PORTFOLIO_85K
  .filter((h) => h.dividendYield)
  .reduce((s, h) => s + h.amountIls * (h.dividendYield ?? 0), 0);

export function buildIndicatorTriggers(): IndicatorTrigger[] {
  return [
    // Sell/reduce signals
    {
      id: "sp500_pe", name: "S&P 500 P/E Ratio", nameHe: "מכפיל P/E של S&P 500",
      type: "sell_signal", indicator: "SP500_PE", condition: ">", triggerValue: 24,
      triggered: false, priority: "high",
      action: "Reduce S&P 500 by 5%, move to bonds",
      actionHe: "הפחת S&P ב-5%, העבר לאג\"ח",
    },
    {
      id: "ta125_rally", name: "TA-125 Annual Rally", nameHe: "ת\"א-125 עלייה שנתית",
      type: "sell_signal", indicator: "TA125_YTD", condition: ">", triggerValue: 25,
      triggered: false, priority: "medium",
      action: "Sell half TA-125, move to gold/EM",
      actionHe: "מכור חצי מהרכיב, העבר לזהב/EM",
    },
    {
      id: "gold_high", name: "Gold Price", nameHe: "מחיר זהב",
      type: "sell_signal", indicator: "GOLD_USD", condition: ">", triggerValue: 5500,
      triggered: false, priority: "low",
      action: "Take partial profits (2-3%)",
      actionHe: "קח רווחים חלקיים (2-3%)",
    },
    {
      id: "usd_ils_low", name: "USD/ILS Low", nameHe: "דולר/שקל נמוך",
      type: "sell_signal", indicator: "USDILS", condition: "<", triggerValue: 3.0,
      triggered: false, priority: "medium",
      action: "Increase unhedged USD exposure",
      actionHe: "הגדל חשיפה לא-מגודרת",
    },
    {
      id: "usd_ils_high", name: "USD/ILS High", nameHe: "דולר/שקל גבוה",
      type: "sell_signal", indicator: "USDILS", condition: ">", triggerValue: 3.5,
      triggered: false, priority: "medium",
      action: "Increase hedged portion",
      actionHe: "הגדל חלק מגודר",
    },
    {
      id: "fed_hike", name: "Fed Surprise Hike", nameHe: "העלאת ריבית מפתיעה",
      type: "sell_signal", indicator: "FED_RATE_CHANGE", condition: ">", triggerValue: 0.25,
      triggered: false, priority: "high",
      action: "Reduce real estate and tech",
      actionHe: "הקטן נדל\"ן וטכנולוגיה",
    },
    // Buy signals
    {
      id: "vix_panic", name: "VIX Panic", nameHe: "VIX פאניקה",
      type: "buy_signal", indicator: "VIX", condition: ">", triggerValue: 30,
      triggered: false, priority: "high",
      action: "Buy equities from bonds/cash",
      actionHe: "קנה מניות מהאג\"ח/כספי",
    },
    {
      id: "vix_extreme", name: "VIX Extreme", nameHe: "VIX קיצוני",
      type: "buy_signal", indicator: "VIX", condition: ">", triggerValue: 35,
      triggered: false, priority: "high",
      action: "Aggressive dip buying",
      actionHe: "קנייה אגרסיבית בדיפ",
    },
    {
      id: "sp500_correction", name: "S&P 500 Correction", nameHe: "תיקון S&P 500",
      type: "buy_signal", indicator: "SP500_DRAWDOWN", condition: "<", triggerValue: -10,
      triggered: false, priority: "high",
      action: "Buy 3-5% more from cash",
      actionHe: "קנה עוד 3-5% מהכספי",
    },
    {
      id: "boi_rate_cut", name: "Bank of Israel Rate Cut", nameHe: "הפחתת ריבית בנק ישראל",
      type: "buy_signal", indicator: "BOI_RATE", condition: "<", triggerValue: 3.0,
      triggered: false, priority: "medium",
      action: "Increase TA Real Estate to 8%",
      actionHe: "הגדל נדל\"ן ת\"א לכיוון 8%",
    },
    {
      id: "geopolitical_calm", name: "Geopolitical Calm", nameHe: "הפחתת מתחים גיאופוליטית",
      type: "buy_signal", indicator: "GEOPOLITICAL", condition: "<", triggerValue: 0.5,
      triggered: false, priority: "low",
      action: "Reduce gold to 5%, increase TA-125",
      actionHe: "הקטן זהב ל-5%, הגדל ת\"א-125",
    },
    // Rebalance
    {
      id: "quarterly_rebalance", name: "Quarterly Rebalance Check", nameHe: "בדיקת איזון רבעונית",
      type: "rebalance", indicator: "DRIFT_MAX", condition: ">", triggerValue: 25,
      triggered: false, priority: "medium",
      action: "Rebalance drifted positions (>25% from target)",
      actionHe: "אזן מחדש פוזיציות שסטו (>25% מהיעד)",
    },
  ];
}

export function checkRebalance(
  holdings: WatchlistHolding[],
  currentPrices: Record<string, number>,
): RebalanceCheck[] {
  const totalValue = holdings.reduce((s, h) => {
    const price = currentPrices[h.ticker] ?? 0;
    return s + (price > 0 ? h.amountIls * (price / (currentPrices[`${h.ticker}_base`] ?? price)) : h.amountIls);
  }, 0);

  return holdings.map((h) => {
    const currentValue = h.amountIls;
    const currentPct = totalValue > 0 ? (currentValue / totalValue) * 100 : h.targetPct;
    const driftPct = ((currentPct - h.targetPct) / h.targetPct) * 100;
    const needsRebalance = Math.abs(driftPct) > 25;

    let action = "Hold";
    if (driftPct > 25) action = `Trim ${(driftPct - 25).toFixed(0)}%`;
    if (driftPct < -25) action = `Add ${Math.abs(driftPct + 25).toFixed(0)}%`;

    return {
      ticker: h.ticker,
      name: h.name,
      targetPct: h.targetPct,
      currentPct: Math.round(currentPct * 10) / 10,
      driftPct: Math.round(driftPct * 10) / 10,
      needsRebalance,
      action,
    };
  });
}

export const ENTRY_STRATEGY = {
  tranches: [
    { month: "December 2026", amountIls: 40000, items: "S&P mixed, TA-125, Banks, Bonds" },
    { month: "January 2027", amountIls: 25000, items: "NASDAQ, Gold" },
    { month: "February 2027", amountIls: 20000, items: "EM, Real Estate, completions" },
  ],
  rule: "If market drops 5% in a month — accelerate next tranche",
};
