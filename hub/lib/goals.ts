import { cache } from "react";
import { q } from "./db";
import { addMonths, currentMonth, monthsDiff } from "./format";
import { capacity, type Capacity } from "./queries";

export interface Goal {
  id: number;
  name: string;
  target: number;
  /** Money already there: the linked account's value, or the amount the user entered. */
  saved: number;
  due_month: string;
  account_id: number | null;
  account_name: string | null;
}

export interface GoalPlan extends Goal {
  remaining: number;
  /** Needed every month to arrive on time. */
  monthly: number;
  /** What the household can actually give it each month, after the goals due before it. */
  funded: number;
  /** When it is reached at the funded pace; null when nothing is left for it. */
  reached: string | null;
}

export interface Decision {
  cap: Capacity;
  goals: GoalPlan[];
  goalsMonthly: number;
  /** Missing each month to reach every goal on time. */
  shortfall: number;
  /** Free for investing once the goals are funded. */
  toInvest: number;
}

/** Splits the free monthly amount between goals, earliest due date first. */
export function fundGoals(goals: Goal[], free: number, now: string): { plans: GoalPlan[]; left: number } {
  let left = Math.max(0, free);
  const plans = [...goals].sort((a, b) => a.due_month.localeCompare(b.due_month) || a.id - b.id).map((g) => {
    const remaining = Math.max(0, g.target - g.saved);
    const monthly = remaining / Math.max(1, monthsDiff(now, g.due_month));
    const funded = Math.min(left, monthly);
    left -= funded;
    const reached = remaining === 0 ? now : funded > 0 ? addMonths(now, Math.min(1200, Math.ceil(remaining / funded - 1e-9))) : null;
    return { ...g, remaining, monthly, funded, reached };
  });
  return { plans, left };
}

/** The one answer to "how much can I invest": every screen and the Trading Agent read it from here. */
export const decision = cache(async (): Promise<Decision> => {
  const [cap, rows] = await Promise.all([
    capacity(),
    q<Omit<Goal, "target" | "saved"> & { target: string; saved: string }>(
      `SELECT g.id, g.name, g.target, g.due_month, g.account_id, a.name AS account_name,
          CASE WHEN a.id IS NULL THEN g.saved ELSE coalesce(s.value_ils, 0) END AS saved
       FROM goals g LEFT JOIN investment_accounts a ON a.id = g.account_id AND a.active
       LEFT JOIN LATERAL (SELECT value_ils FROM investment_snapshots WHERE account_id = a.id ORDER BY as_of DESC LIMIT 1) s ON true`,
    ),
  ]);
  const { plans, left } = fundGoals(rows.map((g) => ({ ...g, target: Number(g.target), saved: Number(g.saved) })), cap.additionalMonthly, currentMonth());
  const goalsMonthly = plans.reduce((s, g) => s + g.monthly, 0);
  return { cap, goals: plans, goalsMonthly, shortfall: Math.max(0, goalsMonthly - plans.reduce((s, g) => s + g.funded, 0)), toInvest: left };
});
