/** Invented figures for tests and local demos. They describe nobody. */
import type { Delivery } from "../src/wealth/format.js";
const head = (dataset: string, asOf: string) => ({ schemaVersion: 1, dataset, asOf, deliveryId: `${dataset}-${asOf}`, source: { name: "Example statement", retrievedAt: `${asOf}T05:00:00Z` }, verified: { by: "Example", at: `${asOf}T05:10:00Z`, checks: ["share totals match the account page"] }, complete: true });
const vest = (vestId: string, date: string, shares: number, x: object = {}) => ({ vestId, date, shares, status: "vested", fmvUsd: 100, sharesWithheld: 0, sharesSold: 0, sharesHeld: shares, taxWithheld: [], ...x });
const later = (vestId: string, date: string, shares: number) => ({ vestId, date, shares, status: "scheduled", fmvUsd: null, sharesWithheld: 0, sharesSold: 0, sharesHeld: 0, taxWithheld: [] });

export const rsuDoc = (asOf = "2026-12-24"): any => ({ ...head("rsu", asOf), data: {
  salesCompleteSince: "2025-01-01",
  grants: [
    { grantId: "A-2023", symbol: "ISRG", grantDate: "2023-02-15", sharesGranted: 200, plan: "102-capital", trusteeDepositDate: "2023-03-01", holdingPeriodEndsOn: null, avgPrice30dBeforeGrantUsd: 60,
      vests: [vest("1", "2024-02-15", 100), vest("2", "2025-02-15", 60, { sharesSold: 20, sharesHeld: 40 }), later("3", "2027-02-15", 40)] },
    { grantId: "A-2025", symbol: "ISRG", grantDate: "2025-08-15", sharesGranted: 90, plan: "102-capital", trusteeDepositDate: null, holdingPeriodEndsOn: "2027-08-20", avgPrice30dBeforeGrantUsd: 90, vests: [vest("1", "2026-08-15", 90)] },
    { grantId: "B-2024", symbol: "AMAT", grantDate: "2024-05-01", sharesGranted: 50, plan: "102-no-trustee", trusteeDepositDate: null, holdingPeriodEndsOn: null, avgPrice30dBeforeGrantUsd: null, vests: [vest("1", "2025-05-01", 50, { sharesWithheld: 20, sharesHeld: 30, fmvUsd: 150, taxWithheld: [{ kind: "income_tax", amount: 3000, currency: "USD" }] })] },
  ],
  sales: [{ saleId: "S1", grantId: "A-2023", vestId: "2", date: "2026-03-10", shares: 20, priceUsd: 110, feesUsd: 5, taxWithheld: [{ kind: "capital_gains", amount: 900, currency: "ILS" }] }],
  dividends: [], positions: [{ symbol: "ISRG", sharesHeld: 230 }, { symbol: "AMAT", sharesHeld: 30 }],
} });
export const ibiDoc = (asOf = "2026-12-24"): any => ({ ...head("ibi", asOf), data: {
  positions: [
    { securityId: "604611", symbol: "LUMI.TA", name: "Leumi", kind: "stock", currency: "ILS", quantity: 1000, costBasis: 30000, costBasisIls: 30000, marketValueIls: 52000, equityShare: null, region: "il" },
    { securityId: null, symbol: "SPY", name: "S&P 500 fund", kind: "etf", currency: "USD", quantity: 10, costBasis: 7000, costBasisIls: 26000, marketValueIls: 19000, equityShare: 1, region: "us" },
    { securityId: "5113345", symbol: null, name: "Mixed fund", kind: "fund", currency: "ILS", quantity: 500, costBasis: 24000, costBasisIls: 24000, marketValueIls: 20000, equityShare: 0.4, region: null },
  ],
  cash: [{ currency: "ILS", amountIls: 9000 }], totalValueIls: 100000,
  taxYears: [
    { year: 2025, status: "final", through: "2025-12-31", gainsIls: 4000, lossesIls: 9000, foreignGainsIls: 0, foreignLossesIls: 5000, dividendsIls: 1000, interestIls: 0, taxOnGainsIls: 0, taxOnIncomeIls: 250, foreignTaxIls: 0, saleProceedsIls: 60000, lossCarriedInIls: 0 },
    { year: 2026, status: "interim", through: "2026-12-20", gainsIls: 12000, lossesIls: 2000, foreignGainsIls: 0, foreignLossesIls: 0, dividendsIls: 800, interestIls: 200, taxOnGainsIls: 2500, taxOnIncomeIls: 250, foreignTaxIls: 0, saleProceedsIls: 90000, lossCarriedInIls: 4000 },
  ],
} });
export const worthDoc = (asOf = "2026-12-01"): any => {
  const a = (id: string, name: string, category: string, valueIls: number, x: object = {}) => ({ id, name, category, valueIls, valuedOn: asOf, method: "statement", covers: null, equityShare: null, foreignCurrencyShare: null, availableFrom: null, ...x });
  return { ...head("networth", asOf), data: {
    assets: [a("home", "Home", "home", 2_000_000, { method: "estimate" }), a("pension", "Pension", "pension", 300_000, { equityShare: 0.5 }), a("study", "Study fund", "study_fund", 100_000), a("rsu", "Company shares", "employer_shares", 80_000, { covers: "rsu" }), a("ibi", "IBI", "brokerage", 95_000, { covers: "ibi" }), a("bank", "Bank", "cash", 50_000)],
    liabilities: [{ id: "m1", name: "Mortgage", category: "mortgage", balanceIls: 900_000, asOf, annualRate: 0.045, linkage: "prime", monthlyPaymentIls: 5200, endsOn: "2045-01-01" }],
    totals: { assetsIls: 2_625_000, liabilitiesIls: 900_000, netWorthIls: 1_725_000 }, income: [{ year: 2026, employmentTaxableIls: 400_000, estimated: true }],
  } };
};
export type { Delivery };
