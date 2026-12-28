/** What needs the owner. Everything here has an answer the system uses by itself if the owner does nothing, and says so. */
import { q, q1, getSetting, setSetting } from "../db.js";
import { addDays, lastExpectedSession, today } from "../data/prices.js";
import { deliveryStatus } from "../wealth/store.js";
import { accountView } from "../wealth/view.js";
import { activeRules, ruleText } from "./rules.js";
import { getControls, pending, pendingMoves } from "./autopilot.js";

export interface Need { id: string; kind: "plan" | "approve" | "rule" | "wealth" | "prices"; title: string; detail: string; ifNot: string; ref?: number; moves?: { symbol: string; from: number; to: number }[] }
const nice = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });

export async function inbox(day = today()): Promise<Need[]> {
  const [plan, p, rules, hidden, controls, last] = await Promise.all([getSetting<object | null>("profile", null), pending(), activeRules(day), getSetting<Record<string, string>>("inbox_hidden", {}), getControls(day), q1<{ d: string | null }>(`SELECT max(date)::text AS d FROM prices WHERE symbol = 'SPY'`)]);
  const out: Need[] = [];
  if (!plan) out.push({ id: "plan", kind: "plan", title: "Set your plan", detail: "How much, for how long, and how big a fall you can accept.", ifNot: "Autopilot uses a middle-of-the-road plan." });
  if (p) out.push({ id: `approve-${p.targetId}`, kind: "approve", ref: p.targetId, title: p.kind === "switch" || p.kind === "start" ? `Autopilot wants to switch to ${p.name}` : p.kind === "review" ? "The news review wants to change Autopilot" : `Autopilot wants to update ${p.name}`,
    detail: `${p.reason}. It moves ${Math.round(p.turnover * 100)}% of the money and costs about $${Math.round(p.costUsd + p.taxUsd)}.`, ifNot: "nothing changes.", moves: await pendingMoves(p.targetId) });
  for (const r of rules) if (r.until && r.until <= addDays(day, 7)) out.push({ id: `rule-${r.id}-${r.until}`, kind: "rule", ref: r.id, title: `Your rule ends on ${nice(r.until)}`, detail: ruleText(r) + (r.reason ? ` (${r.reason})` : ""), ifNot: "the rule ends, and Autopilot decides again." });
  if (last?.d && last.d < addDays(lastExpectedSession(), -5)) out.push({ id: `prices-${last.d}`, kind: "prices", title: "New prices are not arriving", detail: `The last US close is from ${nice(last.d)}.`, ifNot: controls.pausedUntil ? "Autopilot stays paused." : "the system keeps trying every two hours." });
  const w = await deliveryStatus().catch(() => null), missing = (w?.datasets ?? []).filter((d: any) => !d.asOf).map((d: any) => ({ rsu: "company shares", ibi: "the IBI account", networth: "net worth" } as Record<string, string>)[d.dataset] ?? d.dataset);
  if (missing.length) out.push({ id: `wealth-${missing.length}`, kind: "wealth", title: "Real holdings are missing", detail: `Muse has not delivered ${missing.length > 1 ? `${missing.slice(0, -1).join(", ")} or ${missing[missing.length - 1]}` : missing[0]}.`, ifNot: "picks and tax ignore what you own elsewhere." });
  const a = await accountView(day).catch(() => null), ils = (x: number) => `₪${Math.round(x).toLocaleString("en-US")}`;
  if (a?.gapIls) out.push({ id: `ibi-gap-${a.asOf}`, kind: "wealth", title: "Your IBI account does not add up yet", detail: `IBI’s total is ${ils(Math.abs(a.gapIls))} ${a.gapIls > 0 ? "more" : "less"} than the holdings and cash that were delivered. Ask Muse for the full list.`, ifNot: "only the listed part is followed." });
  if (a?.saving && a.saving.savesIls >= 100 && day >= `${a.saving.year}-12-01`) out.push({ id: `loss-${a.saving.year}`, kind: "wealth", title: `Use the ${a.saving.symbols.join(" and ")} loss for ${a.saving.year} tax?`, detail: `Selling by 31 December could lower your ${a.saving.year} tax by up to about ${ils(a.saving.savesIls)}, unless earlier losses already cover this year’s gains. You place the order yourself.`, ifNot: `this chance ends on 31 December ${a.saving.year}.` });
  return out.filter((n) => !(hidden[n.id] && hidden[n.id] >= day));
}
/** Hide an item for a month. An approval cannot be hidden: it is answered with yes or no. */
export async function hideNeed(id: string): Promise<void> {
  if (id.startsWith("approve-")) return;
  const h = await getSetting<Record<string, string>>("inbox_hidden", {}), day = today();
  await setSetting("inbox_hidden", { ...Object.fromEntries(Object.entries(h).filter(([, d]) => d >= day)), [id]: addDays(day, 30) });
}
export const history = () => q(`SELECT id, detail, ts FROM learning_log WHERE kind = 'autopilot' ORDER BY id DESC LIMIT 12`);
