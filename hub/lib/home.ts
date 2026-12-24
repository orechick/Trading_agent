import { getSetting, q1, setSetting } from "./db";
import { today } from "./format";
import { writeSnapshot } from "./investments";

export interface Comparable { label: string; url: string | null; kind: "deal" | "area" | "city" | "asking"; sizeSqm: number | null; price: number | null; perSqm: number | null; date: string | null; checked: boolean }
export interface HomeFacts {
  registeredSqm?: number | null;
  municipalSqm?: number | null;
  gardenSqm?: number | null;
  rooms?: number | null;
  parking?: number | null;
  storage?: string | null;
  elevator?: string | null;
  mamad?: string | null;
  condition?: string | null;
  floor?: string | null;
  extension?: string | null;
  boughtFor?: number | null;
  boughtOn?: string | null;
}
export interface HomeData { facts: HomeFacts; comparables: Comparable[] }
export interface Valuation { low: number; high: number; mid: number; perSqmLow: number; perSqmHigh: number; basis: Comparable[]; confidence: "נמוכה" | "בינונית" | "גבוהה"; why: string[] }

export const homeData = () => getSetting<HomeData>("home", { facts: {}, comparables: [] });
const round = (n: number) => Math.round(n / 10_000) * 10_000;

/**
 * A range, never a single claim: the smaller recorded area at the lowest nearby price per square metre, up to the
 * larger area at the highest one. Only sales and averages of the same street count; city averages and asking prices are listed beside them. The condition only narrows the range.
 */
export function valueHome({ facts, comparables }: HomeData): Valuation | null {
  const areas = [facts.registeredSqm, facts.municipalSqm].filter((x): x is number => Boolean(x));
  const basis = comparables.filter((c) => (c.kind === "deal" || c.kind === "area") && c.perSqm);
  if (!areas.length || !basis.length) return null;
  const rates = basis.map((c) => c.perSqm!).sort((a, b) => a - b);
  const [perSqmLow, perSqmHigh] = [rates[0], rates[rates.length - 1]];
  let low = Math.min(...areas) * perSqmLow;
  let high = Math.max(...areas) * perSqmHigh;
  const middle = (low + high) / 2;
  if (facts.condition === "renovated") low = middle;
  if (facts.condition === "needs_work") high = middle;
  const why: string[] = [];
  const deals = basis.filter((c) => c.kind === "deal");
  if (deals.length < 3) why.push(`רק ${deals.length === 1 ? "עסקה דומה אחת" : `${deals.length} עסקאות דומות`} באזור`);
  if (basis.some((c) => !c.checked)) why.push("המחירים מתוצאות חיפוש, והדפים עצמם לא נבדקו");
  if (areas.length === 2 && Math.max(...areas) / Math.min(...areas) > 1.1) why.push("השטח בטאבו ובארנונה שונה");
  if (!facts.condition) why.push("מצב הדירה לא ידוע");
  return { low: round(low), high: round(high), mid: round((low + high) / 2), perSqmLow, perSqmHigh, basis, confidence: why.length >= 3 ? "נמוכה" : why.length ? "בינונית" : "גבוהה", why };
}

/** Recomputes the range and stores its middle as the home's value, unless the user entered a value of their own. */
export async function refreshHome(source: string, pulledOn = today()): Promise<string | null> {
  const v = valueHome(await homeData());
  if (!v) return null;
  const row = await q1<{ id: number; source: string | null }>(
    `SELECT a.id, s.source FROM investment_accounts a LEFT JOIN LATERAL (SELECT source FROM investment_snapshots WHERE account_id = a.id ORDER BY as_of DESC LIMIT 1) s ON true
     WHERE a.active AND a.kind = 'real_estate' ORDER BY a.id LIMIT 1`);
  if (row?.source === "manual") return null;
  const id = row?.id ?? (await q1<{ id: number }>("INSERT INTO investment_accounts (name, kind, currency, liquid) VALUES ('הדירה', 'real_estate', 'ILS', false) RETURNING id"))!.id;
  return writeSnapshot(id, v.mid, "ILS", today(), source, { pulledOn, details: { low: v.low, high: v.high, method: "עסקאות דומות × שטח", confidence: v.confidence } });
}

const size = (v: unknown, max = 5000) => (typeof v === "number" && v > 0 && v <= max ? v : null);

/** Adds facts and comparables from an agent's pull. Comparables with the same label are replaced. */
export async function mergeHome(input: unknown, ctx: { source: string; pulledOn: string }): Promise<string | null> {
  const o = (input ?? {}) as { facts?: Record<string, unknown>; comparables?: unknown };
  const data = await homeData();
  const f = o.facts ?? {};
  for (const k of ["registeredSqm", "municipalSqm", "gardenSqm", "rooms", "parking"] as const) if (size(f[k]) !== null) data.facts[k] = size(f[k]);
  for (const k of ["storage", "elevator", "mamad", "condition", "floor", "extension", "boughtOn"] as const) if (typeof f[k] === "string") data.facts[k] = (f[k] as string).slice(0, 80);
  if (size(f.boughtFor, 1e9)) data.facts.boughtFor = f.boughtFor as number;
  if (o.comparables !== undefined) {
    if (!Array.isArray(o.comparables) || o.comparables.length > 100) return "comparables must be a list";
    for (const x of o.comparables as Record<string, unknown>[]) {
      const price = size(x.price, 1e9);
      const sizeSqm = size(x.sizeSqm);
      const perSqm = size(x.perSqm, 500_000) ?? (price && sizeSqm ? Math.round(price / sizeSqm) : null);
      if (typeof x.label !== "string" || !x.label.trim() || (!perSqm && !(x.kind === "asking" && price)) || !["deal", "area", "city", "asking"].includes(String(x.kind))) return "each comparable needs label, kind (deal, area, city or asking) and perSqm, or price with sizeSqm (an asking price may come alone)";
      const label = x.label.trim().slice(0, 120);
      const url = typeof x.url === "string" && /^https:\/\//.test(x.url) ? x.url.slice(0, 500) : null;
      data.comparables = data.comparables.filter((c) => c.label !== label);
      data.comparables.push({ label, url, kind: x.kind as Comparable["kind"], sizeSqm, price, perSqm, date: typeof x.date === "string" ? x.date.slice(0, 10) : null, checked: x.checked === true });
    }
  }
  await setSetting("home", data);
  return refreshHome("estimate", ctx.pulledOn);
}
