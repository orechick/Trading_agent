import type { CurrencyStrategy } from "./types";
import { IBKR_MARGIN_RATES } from "./config";

export function computeCurrencyStrategy(
  totalIls: number,
  usdIlsRate: number,
  usdAllocationPct: number = 0.90
): CurrencyStrategy {
  const totalUsdEquivalent = totalIls / usdIlsRate;
  const usdToConvert = totalUsdEquivalent * usdAllocationPct;
  const ilsToKeep = totalIls * (1 - usdAllocationPct);

  // IBKR IDEALPRO FX conversion cost: ~0.2 bps minimum $2
  const fxBps = 0.00002;
  const fxCost = Math.max(usdToConvert * fxBps, 2.0);

  const usdMarginRate = IBKR_MARGIN_RATES.USD;
  const ilsMarginRate = IBKR_MARGIN_RATES.ILS;
  const rateDifferential = ilsMarginRate - usdMarginRate;

  let recommendation: string;
  if (rateDifferential > 0.2) {
    recommendation =
      `Convert most ILS to USD upfront — USD borrowing rate is ${rateDifferential.toFixed(2)}% lower. ` +
      `Keep ~${((1 - usdAllocationPct) * 100).toFixed(0)}% ILS as cash buffer. ` +
      `Most liquid assets trade in USD. FX cost: $${fxCost.toFixed(2)}.`;
  } else if (rateDifferential < -0.2) {
    recommendation =
      `Consider keeping more ILS — ILS borrowing rate is cheaper by ${(-rateDifferential).toFixed(2)}%. ` +
      `Convert only what is needed for USD-denominated positions.`;
  } else {
    recommendation =
      `Rates are similar. Convert based on position needs. ` +
      `Keep ~10% ILS as buffer for ILS-denominated expenses.`;
  }

  return {
    totalIls,
    totalUsdEquivalent: Math.round(totalUsdEquivalent * 100) / 100,
    usdToConvert: Math.round(usdToConvert * 100) / 100,
    ilsToKeep: Math.round(ilsToKeep),
    fxCost: Math.round(fxCost * 100) / 100,
    usdMarginRate,
    ilsMarginRate,
    recommendation,
  };
}

export interface LoanOptimization {
  usdDebit: number;
  ilsDebit: number;
  usdAnnualInterest: number;
  ilsAnnualInterestUsd: number;
  totalAnnualInterestUsd: number;
  optimization: string;
  potentialSavingsUsd: number;
}

export function computeLoanOptimization(
  usdDebit: number,
  ilsDebit: number,
  usdIlsRate: number
): LoanOptimization {
  const absUsd = Math.abs(usdDebit);
  const absIls = Math.abs(ilsDebit);

  const usdInterest = absUsd * (IBKR_MARGIN_RATES.USD / 100);
  const ilsInterestIls = absIls * (IBKR_MARGIN_RATES.ILS / 100);
  const ilsInterestUsd = ilsInterestIls / usdIlsRate;
  const totalInterest = usdInterest + ilsInterestUsd;

  // What if we consolidated all into USD?
  const consolidatedUsd = absUsd + absIls / usdIlsRate;
  const consolidatedInterest = consolidatedUsd * (IBKR_MARGIN_RATES.USD / 100);
  const savingsUsd = totalInterest - consolidatedInterest;

  let optimization: string;
  if (savingsUsd > 1) {
    optimization =
      `Consolidate ILS debit into USD — lower rate saves ~$${savingsUsd.toFixed(2)}/year. ` +
      `Convert ILS ${absIls.toFixed(0)} debit to USD at ${usdIlsRate}.`;
  } else if (savingsUsd < -1) {
    optimization =
      `Current split is near-optimal. Consolidating would cost $${(-savingsUsd).toFixed(2)}/year more.`;
  } else {
    optimization = `Minimal difference — keep current split or consolidate to simplify.`;
  }

  return {
    usdDebit,
    ilsDebit,
    usdAnnualInterest: Math.round(usdInterest * 100) / 100,
    ilsAnnualInterestUsd: Math.round(ilsInterestUsd * 100) / 100,
    totalAnnualInterestUsd: Math.round(totalInterest * 100) / 100,
    optimization,
    potentialSavingsUsd: Math.round(savingsUsd * 100) / 100,
  };
}

export interface CarryTradeAnalysis {
  borrowCurrency: string;
  investCurrency: string;
  borrowRate: number;
  investRate: number;
  spread: number;
  amount: number;
  grossProfitUsd: number;
  fxRiskPct: number;
  netProfitEstimate: number;
  viable: boolean;
  analysis: string;
}

export function computeCarryTradeOpportunity(
  usdRate: number,
  ilsRate: number,
  amount: number
): CarryTradeAnalysis {
  const spread = Math.abs(usdRate - ilsRate);
  const borrowCurrency = usdRate < ilsRate ? "USD" : "ILS";
  const investCurrency = usdRate < ilsRate ? "ILS" : "USD";
  const borrowRate = Math.min(usdRate, ilsRate);
  const investRate = Math.max(usdRate, ilsRate);

  const grossProfit = amount * (spread / 100);

  // Estimated annual FX volatility for USD/ILS: ~8%
  // Risk of adverse move wiping out carry: estimate breakeven move
  const fxRiskPct = 8.0;
  const breakEvenMove = spread / 100; // as fraction
  const riskAdjustedProfit = grossProfit - amount * (fxRiskPct / 100) * 0.25; // 25% chance of full adverse move

  const viable = spread > 1.0 && riskAdjustedProfit > 0;

  let analysis: string;
  if (viable) {
    analysis =
      `Carry trade viable: borrow ${borrowCurrency} at ${borrowRate}%, ` +
      `earn spread of ${spread.toFixed(2)}% on $${amount.toLocaleString()}. ` +
      `Gross profit ~$${grossProfit.toFixed(0)}/yr. ` +
      `FX risk (~${fxRiskPct}% annual vol) partially offsets gains. ` +
      `Consider hedging FX exposure with forwards.`;
  } else {
    analysis =
      `Carry trade marginal: ${spread.toFixed(2)}% spread on ${borrowCurrency}/${investCurrency} ` +
      `is insufficient after FX risk (~${fxRiskPct}% vol). ` +
      `Net expected profit negative or near zero. Not recommended without FX hedge.`;
  }

  return {
    borrowCurrency,
    investCurrency,
    borrowRate,
    investRate,
    spread,
    amount,
    grossProfitUsd: Math.round(grossProfit * 100) / 100,
    fxRiskPct,
    netProfitEstimate: Math.round(riskAdjustedProfit * 100) / 100,
    viable,
    analysis,
  };
}
