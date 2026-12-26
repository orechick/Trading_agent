/**
 * The owner's own rules: never hold something, hold at most or at least so much of it. They carry what the owner knows
 * and the data does not. A rule changes what is held from now on and never a backtest, because a rule written today
 * knows how the past turned out. Every rule can end on a date, so an old opinion does not stay forever.
 */
import { q, q1 } from "../db.js";
import { latestCloses, today } from "../data/prices.js";
import { listAssets, sectorOf, type Asset } from "../data/universe.js";
import { applyWealth } from "../wealth/limits.js";
import type { WealthRule } from "../wealth/view.js";
import type { PriceMatrix } from "../data/prices.js";
import { REGION_FUNDS, regionOf } from "./regions.js";

export type RuleKind = "never" | "most" | "least";
export interface Rule { id: number; subject: string; kind: RuleKind; value: number | null; reason: string | null; until: string | null; createdAt: string }
export type RuleInput = Pick<Rule, "subject" | "kind" | "value" | "reason" | "until">;
export const RULE_DAYS = 90, SECTOR = "sector:";
/** What a rule set does to a portfolio: every holding it moved, and why. */
export interface RuleMove { symbol: string; from: number; to: number; rule: string }
/** Rules in force with what is needed to apply them. */
export interface Owner { rules: Rule[]; assets: Record<string, Asset>; priced: (s: string) => boolean }

const COLS = `id, subject, kind, value::float8 AS value, reason, until::text AS until, created_at AS "createdAt"`;
export const activeRules = (day = today()) => q<Rule>(`SELECT ${COLS} FROM owner_rules WHERE ended_at IS NULL AND (until IS NULL OR until >= $1) ORDER BY id`, [day]);
export const pastRules = () => q<Rule & { endedAt: string | null }>(`SELECT ${COLS}, ended_at AS "endedAt" FROM owner_rules WHERE ended_at IS NOT NULL OR until < current_date ORDER BY id DESC LIMIT 20`);
const pc = (x: number) => `${Math.round(x * 1000) / 10}%`;
export const subjectName = (s: string) => (s.startsWith(SECTOR) ? `${s.slice(SECTOR.length)} stocks` : s);
export const ruleText = (r: Pick<Rule, "subject" | "kind" | "value">) => (r.kind === "never" ? `Never hold ${subjectName(r.subject)}` : `${r.kind === "most" ? "At most" : "At least"} ${pc(r.value!)} in ${subjectName(r.subject)}`);
/** Part of the settings a portfolio was made with, so a new or ended rule is noticed the same night. */
export const rulesKey = (rules: Pick<Rule, "subject" | "kind" | "value">[]) => rules.map((r) => `${r.kind} ${r.subject}${r.value != null ? ` ${r.value}` : ""}`).sort().join("; ");

/** Check a rule before it is previewed or saved. */
export async function cleanRule(b: any, others: Rule[] = []): Promise<RuleInput> {
  const kind = b?.kind as RuleKind, raw = String(b?.subject ?? "").trim(), sector = raw.toLowerCase().startsWith(SECTOR), assets = await listAssets(false);
  if (!["never", "most", "least"].includes(kind)) throw new Error("Choose never, at most or at least.");
  const subject = sector ? [...new Set(assets.filter((a) => a.kind === "stock").map(sectorOf))].map((s) => SECTOR + s).find((s) => s.toLowerCase() === raw.toLowerCase()) : assets.find((a) => a.symbol === raw.toUpperCase())?.symbol;
  if (!subject) throw new Error(`${raw || "That"} is not in the app. Add it in Market first.`);
  if (sector && kind === "least") throw new Error("Choose a fund or a stock to hold at least so much of.");
  let value: number | null = null;
  if (kind !== "never") {
    const v = Number(b.value); if (!Number.isFinite(v) || v <= 0) throw new Error("Enter a percentage above zero.");
    value = Math.round((v > 1 ? v / 100 : v) * 1000) / 1000;
    if (value > (kind === "least" ? 0.5 : 1)) throw new Error("At least can be up to 50%.");
    if (kind === "least" && value + others.filter((r) => r.kind === "least" && r.subject !== subject).reduce((a, r) => a + r.value!, 0) > 0.8) throw new Error("Your At least rules would take more than 80% of the portfolio.");
  }
  const until = b.until == null || b.until === "" ? null : String(b.until).slice(0, 10);
  if (until && (!/^\d{4}-\d\d-\d\d$/.test(until) || until < today())) throw new Error("The end date must be today or later.");
  return { subject, kind, value, until, reason: String(b.reason ?? "").trim().slice(0, 200) || null };
}
/** One rule per security or sector: a new one takes the place of the old. */
export async function saveRule(r: RuleInput): Promise<{ id: number; replaced: number[] }> {
  const replaced = (await q<{ id: number }>(`UPDATE owner_rules SET ended_at = now() WHERE subject = $1 AND ended_at IS NULL RETURNING id`, [r.subject])).map((x) => x.id);
  return { id: (await q1<{ id: number }>(`INSERT INTO owner_rules (subject, kind, value, reason, until) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [r.subject, r.kind, r.value ?? null, r.reason ?? null, r.until ?? null]))!.id, replaced };
}
export const endRules = (ids: number[]) => q(`UPDATE owner_rules SET ended_at = now() WHERE id = ANY($1) AND ended_at IS NULL`, [ids]);
export const reviveRules = (ids: number[]) => q(`UPDATE owner_rules SET ended_at = NULL WHERE id = ANY($1)`, [ids]);
export const extendRule = async (id: number, until: string | null) => (await q(`UPDATE owner_rules SET until = $2 WHERE id = $1 AND ended_at IS NULL RETURNING id`, [id, until])).length > 0;

export async function ownerWith(rules: Rule[]): Promise<Owner | null> {
  if (!rules.length) return null;
  const list = await listAssets(false), funds = Object.values(REGION_FUNDS).flat().map(([s]) => s), px = await latestCloses([...new Set([...rules.map((r) => r.subject), ...funds, "BND", "IEF", "SHY"])]), newest = Object.values(px).map((p) => p.date).sort().pop() ?? "";
  return { rules, assets: Object.fromEntries(list.map((a) => [a.symbol, a])), priced: (s) => !!px[s] && Date.parse(newest) - Date.parse(px[s].date) < 14 * 86400000 };
}
export const owner = async () => ownerWith(await activeRules());

/** Apply the rules to finished weights. What is taken out goes to the broad fund of the same region, or to bonds if it was a bond. */
export function applyRules(w: Record<string, number>, o: Owner | null | undefined): { weights: Record<string, number>; moves: RuleMove[] } {
  if (!o?.rules.length) return { weights: w, moves: [] };
  const { rules, assets, priced } = o, out = { ...w }, why: Record<string, string> = {}, bySymbol = new Map(rules.map((r) => [r.subject, r]));
  const inSector = (s: string) => rules.find((r) => r.subject.startsWith(SECTOR) && assets[s]?.kind === "stock" && SECTOR + sectorOf(assets[s]) === r.subject);
  // a rule about one security comes before the rule about its sector
  const banned = (s: string) => (bySymbol.get(s) ?? inSector(s))?.kind === "never", bound = (s: string) => bySymbol.has(s) || !!inSector(s);
  const give = (amount: number, from: Asset | undefined, not: Set<string>) => {
    if (amount <= 1e-12) return;
    const r = from && regionOf(from), wish: [string, number][] = from?.asset_class === "bond" ? [["BND", 1], ["IEF", 1]] : r ? [...REGION_FUNDS[r]] : [];
    let to = wish.filter(([s]) => priced(s) && !bound(s) && !not.has(s));
    if (!to.length) to = Object.entries(out).filter(([s, x]) => x > 0 && !bound(s) && !not.has(s));
    if (!to.length) to = ([["SHY", 1], ["BND", 1]] as [string, number][]).filter(([s]) => priced(s) && !banned(s)).slice(0, 1);
    const total = to.reduce((a, [, k]) => a + k, 0);
    for (const [s, k] of to) out[s] = (out[s] ?? 0) + (amount * k) / total;
  };
  const cut = (s: string, to: number, r: Rule) => { const freed = out[s] - to; if (freed <= 1e-9) return; if (to > 1e-9) out[s] = to; else delete out[s]; why[s] = ruleText(r); give(freed, assets[s], new Set([s])); };
  for (const s of Object.keys(out)) if (banned(s)) cut(s, 0, (bySymbol.get(s) ?? inSector(s))!);
  for (const r of rules.filter((x) => x.kind === "most")) {
    if (!r.subject.startsWith(SECTOR)) { if ((out[r.subject] ?? 0) > r.value!) cut(r.subject, r.value!, r); continue; }
    const part = Object.keys(out).filter((s) => !bySymbol.has(s) && inSector(s) === r), have = part.reduce((a, s) => a + out[s], 0);
    if (have > r.value! + 1e-9) for (const s of part) cut(s, (out[s] * r.value!) / have, r);
  }
  for (const r of rules.filter((x) => x.kind === "least")) {
    const s = r.subject, need = r.value! - (out[s] ?? 0); if (need <= 1e-9 || !priced(s)) continue;
    // paid for by the same kind of holding first, so shares are not bought with the bonds that hold the risk down
    const free = Object.keys(out).filter((x) => x !== s && bySymbol.get(x)?.kind !== "least"), bond = assets[s]?.asset_class === "bond", like = free.filter((x) => (assets[x]?.asset_class === "bond") === bond);
    const from = like.reduce((a, x) => a + out[x], 0) >= need ? like : free, total = from.reduce((a, x) => a + out[x], 0), take = Math.min(need, total);
    for (const x of from) { out[x] *= 1 - take / total; if (out[x] < 1e-9) delete out[x]; }
    out[s] = (out[s] ?? 0) + take; why[s] = ruleText(r);
  }
  return { weights: out, moves: Object.entries(why).filter(([s]) => Math.abs((out[s] ?? 0) - (w[s] ?? 0)) > 1e-6).map(([symbol, rule]) => ({ symbol, from: w[symbol] ?? 0, to: out[symbol] ?? 0, rule })) };
}

/** First what the owner already has too much of elsewhere, then the owner's own rules. An At least rule is the owner's explicit wish and comes first. */
export function applyOwner(w: Record<string, number>, m: Pick<PriceMatrix, "dates" | "prices" | "assets">, wealth: WealthRule | null | undefined, o: Owner | null | undefined) {
  const wish = new Set(o?.rules.filter((r) => r.kind === "least").map((r) => r.subject)), a = applyWealth(w, m, wealth && { ...wealth, avoid: wealth.avoid.filter((s) => !wish.has(s)) }), b = applyRules(a.weights, o);
  return { weights: b.weights, moved: a.moved, rules: b.moves };
}
