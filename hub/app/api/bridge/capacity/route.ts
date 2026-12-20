import { capacity, netWorth } from "@/lib/queries";

export const dynamic = "force-dynamic";

/** Machine-readable household picture for the Trading Agent: how much can be invested, and what is already held. */
export async function GET() {
  const [cap, nw] = await Promise.all([capacity(), netWorth()]);
  return Response.json({
    asOf: cap.asOf,
    currency: "ILS",
    monthly: {
      typicalIncome: Math.round(cap.baseline.income),
      typicalExpense: Math.round(cap.baseline.expense),
      surplus: Math.round(cap.monthlySurplus),
      alreadyCommittedToInvestments: Math.round(Math.max(cap.plannedMonthlyDeposits, cap.baseline.investOut)),
      reserveForPlannedExpenses: Math.round(cap.reserveMonthly),
      additionalInvestable: Math.round(cap.additionalMonthly),
    },
    lumpSumInvestable: Math.round(cap.lumpSumAvailable),
    emergencyFund: { months: cap.emergencyMonths, target: Math.round(cap.emergencyTarget), liquidNow: Math.round(cap.liquidNow), gap: Math.round(cap.emergencyGap) },
    netWorth: {
      total: Math.round(nw.net),
      bank: Math.round(nw.bank),
      investments: Math.round(nw.investments + nw.bankSecurities + nw.bankSavings),
      mortgage: Math.round(nw.mortgage),
      loans: Math.round(nw.loans),
    },
    holdings: nw.accounts.map((a) => ({ name: a.name, provider: a.provider, kind: a.kind, currency: a.currency, valueIls: Math.round(a.value_ils), asOf: a.as_of, liquid: a.liquid })),
  });
}
