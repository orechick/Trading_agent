import { NextResponse } from "next/server";
import {
  PORTFOLIO_85K,
  TOTAL_PORTFOLIO_ILS,
  HEDGING_BREAKDOWN,
  EXPECTED_DIVIDENDS,
  ENTRY_STRATEGY,
  buildIndicatorTriggers,
  checkRebalance,
  type IndicatorTrigger,
} from "@/lib/il-watchlist";
import { fetchQuote } from "@/lib/market-data";

export const dynamic = "force-dynamic";

const BACKEND_URL = process.env.BACKEND_URL;

async function tryBackendProxy() {
  if (!BACKEND_URL) return null;
  try {
    const res = await fetch(`${BACKEND_URL}/api/portfolio/track`, { next: { revalidate: 0 } });
    if (!res.ok) return null;
    const data = await res.json();
    const sectorAllocation: Record<string, number> = {};
    for (const h of PORTFOLIO_85K) {
      sectorAllocation[h.sector] = (sectorAllocation[h.sector] ?? 0) + h.targetPct;
    }
    return NextResponse.json({
      portfolio: PORTFOLIO_85K,
      totalIls: TOTAL_PORTFOLIO_ILS,
      hedging: HEDGING_BREAKDOWN,
      expectedDividends: EXPECTED_DIVIDENDS,
      entryStrategy: ENTRY_STRATEGY,
      sectorAllocation,
      indicators: {
        values: {},
        triggers: data.indicators ?? [],
        activeTriggers: (data.triggered ?? []),
        activeCount: (data.triggered ?? []).length,
      },
      rebalance: { checks: [], needsAction: false },
      quotes: data.quotes ?? {},
      timestamp: new Date().toISOString(),
      source: "backend",
    });
  } catch { return null; }
}

async function fetchIndicatorValues(): Promise<Record<string, number>> {
  const indicators: Record<string, number> = {};

  const [vixQ, spyQ, goldQ, usdilsQ] = await Promise.allSettled([
    fetchQuote("^VIX"),
    fetchQuote("SPY"),
    fetchQuote("GC=F"),
    fetchQuote("USDILS=X"),
  ]);

  if (vixQ.status === "fulfilled" && vixQ.value.price > 0)
    indicators["VIX"] = vixQ.value.price;
  if (spyQ.status === "fulfilled" && spyQ.value.price > 0) {
    indicators["SPY_PRICE"] = spyQ.value.price;
    if (spyQ.value.changePct)
      indicators["SP500_DRAWDOWN"] = spyQ.value.changePct;
  }
  if (goldQ.status === "fulfilled" && goldQ.value.price > 0)
    indicators["GOLD_USD"] = goldQ.value.price;
  if (usdilsQ.status === "fulfilled" && usdilsQ.value.price > 0)
    indicators["USDILS"] = usdilsQ.value.price;

  return indicators;
}

function evaluateTriggers(
  triggers: IndicatorTrigger[],
  values: Record<string, number>,
): IndicatorTrigger[] {
  return triggers.map((t) => {
    const val = values[t.indicator];
    if (val === undefined) return { ...t, currentValue: undefined };

    let triggered = false;
    if (t.condition === ">" && typeof t.triggerValue === "number")
      triggered = val > t.triggerValue;
    else if (t.condition === "<" && typeof t.triggerValue === "number")
      triggered = val < t.triggerValue;
    else if (t.condition === "between" && Array.isArray(t.triggerValue))
      triggered = val >= t.triggerValue[0] && val <= t.triggerValue[1];

    return { ...t, currentValue: val, triggered };
  });
}

export async function GET() {
  try {
    const backendResult = await tryBackendProxy();
    if (backendResult) return backendResult;

    const [indicatorValues] = await Promise.all([fetchIndicatorValues()]);

    const triggers = buildIndicatorTriggers();
    const evaluated = evaluateTriggers(triggers, indicatorValues);
    const activeTriggers = evaluated.filter((t) => t.triggered);

    const rebalance = checkRebalance(PORTFOLIO_85K, {});

    const sectorAllocation: Record<string, number> = {};
    for (const h of PORTFOLIO_85K) {
      sectorAllocation[h.sector] =
        (sectorAllocation[h.sector] ?? 0) + h.targetPct;
    }

    return NextResponse.json({
      portfolio: PORTFOLIO_85K,
      totalIls: TOTAL_PORTFOLIO_ILS,
      hedging: HEDGING_BREAKDOWN,
      expectedDividends: EXPECTED_DIVIDENDS,
      entryStrategy: ENTRY_STRATEGY,
      sectorAllocation,
      indicators: {
        values: indicatorValues,
        triggers: evaluated,
        activeTriggers,
        activeCount: activeTriggers.length,
      },
      rebalance: {
        checks: rebalance,
        needsAction: rebalance.some((r) => r.needsRebalance),
      },
      timestamp: new Date().toISOString(),
    });
  } catch (e: any) {
    return NextResponse.json(
      { error: e.message ?? "Portfolio tracking failed" },
      { status: 500 },
    );
  }
}
