import { FUND_KINDS, fundFacts } from "./funds";
import { netWorth, type InvestmentAccount } from "./queries";

export interface FeeRow { provider: string; balance: number; asOf: string | null; low: number | null; high: number | null; average: number | null; deposits: number | null; yearly: number | null; exact: boolean; funds: { account: InvestmentAccount; balance: number; fee: number | null; onDeposits: number | null }[] }

/**
 * Yearly management fees per company. When only a company's total is current, its older per-fund fees are averaged by
 * their last balances, and the row is marked as an estimate.
 */
export async function feeRows(): Promise<FeeRow[]> {
  const nw = await netWorth();
  const live = (a: InvestmentAccount) => FUND_KINDS.includes(a.kind);
  const counted = nw.accounts.filter(live);
  const rows = [...new Set(counted.map((a) => a.provider))].map((provider): FeeRow => {
    const total = counted.filter((a) => a.provider === provider);
    const exact = !total.some((a) => a.aggregate);
    const single = (exact ? total : nw.otherAccounts.filter((a) => a.provider === provider && live(a) && a.counted && !a.aggregate)).filter((a) => a.value_ils > 0);
    const funds = single.map((account) => {
      const f = fundFacts(account);
      return { account, balance: account.value_ils, fee: f.feeFromBalancePct ?? null, onDeposits: f.feeFromDepositsPct ?? null };
    });
    const known = funds.filter((f) => f.fee !== null);
    const weight = known.reduce((s, f) => s + f.balance, 0);
    const average = weight > 0 ? known.reduce((s, f) => s + f.balance * f.fee!, 0) / weight : null;
    const balance = total.reduce((s, a) => s + a.value_ils, 0);
    const deposits = funds.reduce((m, f) => Math.max(m, f.onDeposits ?? 0), 0);
    return {
      provider, balance, asOf: total.map((a) => a.as_of).sort()[0] ?? null, average, exact: exact && known.length === funds.length, funds, deposits: deposits || null,
      low: known.length ? Math.min(...known.map((f) => f.fee!)) : null, high: known.length ? Math.max(...known.map((f) => f.fee!)) : null,
      yearly: average === null ? null : (balance * average) / 100,
    };
  });
  return rows.sort((a, b) => (b.yearly ?? 0) - (a.yearly ?? 0));
}
