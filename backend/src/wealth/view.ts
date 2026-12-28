/**
 * One picture of everything the owner has, and what follows from it: how much hangs on the employer's shares, which
 * shares to sell first and what tax that costs, and which losses are still worth taking this year.
 */
import { q, getSetting, setSetting } from "../db.js";
import { addDays, latestUsdPrices, loadMatrix, today } from "../data/prices.js";
import { FX_SYMBOL } from "../data/universe.js";
import { riskyCap } from "../engine/strategies.js";
import type { Ibi, NetWorth, Rsu } from "./format.js";
import { accountCurve, gapOf, liveIbi, roughSaving, snapshots, symbolsOf, trusted, type Prices } from "./account.js";
import { deliveryStatus, loadDocs, netWorthHistory, type Docs } from "./store.js";
import { add, addMonths, emptyYear, extraTax, longTermFrom, lotTaxed, NOTES, realGain, rulesOf, SOURCES, taxableCapital, yearTax, type Lot, type Taxed, type Year } from "./tax.js";

export interface WealthSettings { use: boolean; limit: number }
export const wealthSettings = async (): Promise<WealthSettings> => ({ use: true, limit: 0.1, ...(await getSetting<Partial<WealthSettings>>("wealth", {})) });
export async function saveWealthSettings(b: any): Promise<WealthSettings> {
  const cur = await wealthSettings(), limit = Number(b?.limit), next = { use: typeof b?.use === "boolean" ? b.use : cur.use, limit: Number.isFinite(limit) ? Math.max(0.02, Math.min(0.5, limit)) : cur.limit };
  await setSetting("wealth", next); return next;
}
/** Older than this, the monthly picture no longer steers the picks. */
export const TOO_OLD_DAYS = 120;

const sum = <T>(l: T[], f: (x: T) => number) => l.reduce((a, x) => a + f(x), 0);
export interface Market extends Prices { priceDate?: Record<string, string>; fxOn: (day: string) => number | null; avg30: (symbol: string, day: string) => number | null; assets: Record<string, { kind: string; asset_class: string }> }

/** Prices, exchange rates and the averages before each grant, all from the app's own price store. */
export async function market(docs: Docs): Promise<Market | null> {
  const symbols = [...new Set([...(docs.rsu?.data.grants.map((g) => g.symbol) ?? []), ...(docs.ibi?.data.positions.map((p) => p.symbol).filter((s): s is string => !!s) ?? [])])];
  const fxRows = await q<{ date: string; close: number }>(`SELECT date::text AS date, close::float8 AS close FROM prices WHERE symbol = $1 ORDER BY date`, [FX_SYMBOL]);
  if (!fxRows.length) return null;
  const fxOn = (day: string) => { let lo = 0, hi = fxRows.length; while (lo < hi) { const m = (lo + hi) >> 1; if (fxRows[m].date <= day) lo = m + 1; else hi = m; } return lo ? fxRows[lo - 1].close : null; };
  const px = await latestUsdPrices(symbols), avg = new Map<string, number>(), grants = docs.rsu?.data.grants ?? [];
  for (const k of new Set(grants.filter((g) => g.plan === "102-capital" && g.avgPrice30dBeforeGrantUsd == null).map((g) => `${g.symbol}|${g.grantDate}`))) {
    const [s, d] = k.split("|"), r = await q<{ close: number }>(`SELECT close::float8 AS close FROM prices WHERE symbol = $1 AND date < $2::date AND date > $2::date - 60 ORDER BY date DESC LIMIT 30`, [s, d]);
    if (r.length >= 25) avg.set(k, sum(r, (x) => x.close) / r.length);
  }
  const assets = Object.fromEntries((await q<any>(`SELECT symbol, kind, asset_class FROM assets WHERE symbol = ANY($1)`, [symbols])).map((a) => [a.symbol, a]));
  const ibi = docs.ibi, then = ibi ? Object.fromEntries((await q<{ symbol: string; close: number }>(`SELECT DISTINCT ON (p.symbol) p.symbol, p.close::float8 / CASE WHEN a.currency = 'ILA' THEN 100 * $3::float8 ELSE 1 END AS close FROM prices p JOIN assets a USING (symbol) WHERE p.symbol = ANY($1) AND p.date <= $2::date AND p.date > $2::date - 12 ORDER BY p.symbol, p.date DESC`, [symbolsOf(ibi.data), ibi.asOf, fxOn(ibi.asOf) ?? 1])).map((r) => [r.symbol, r.close])) : {};
  return { price: Object.fromEntries(Object.entries(px).map(([s, p]) => [s, p.price])), priceDate: Object.fromEntries(Object.entries(px).map(([s, p]) => [s, p.date])), then: ibi && fxOn(ibi.asOf) ? { price: then, fx: fxOn(ibi.asOf)! } : undefined, fx: fxRows[fxRows.length - 1].close, fxOn, avg30: (s, d) => avg.get(`${s}|${d}`) ?? null, assets };
}

const vests = (r: Rsu) => r.grants.flatMap((g) => g.vests.map((v) => ({ g, v })));
const lotOf = (g: Rsu["grants"][number], v: Rsu["grants"][number]["vests"][number], shares: number, m: Market): Lot => ({ plan: g.plan, shares, avg30: g.avgPrice30dBeforeGrantUsd ?? m.avg30(g.symbol, g.grantDate), fmvVest: v.fmvUsd, fxVest: m.fxOn(v.date), longFrom: longTermFrom(g) });

/** Everything that already counts towards one tax year: salary, the IBI account, and company shares sold in it. */
export function yearState(year: number, docs: { rsu: Rsu | null; ibi: Ibi | null; networth: NetWorth | null }, m: Market) {
  const incomes = docs.networth?.income ?? [], own = incomes.find((x) => x.year === year), near = own ?? [...incomes].sort((a, b) => Math.abs(a.year - year) - Math.abs(b.year - year))[0];
  const t = docs.ibi?.taxYears.find((x) => x.year === year), rsu = { salary: 0, capital: 0, withheldOnGains: 0, unknown: 0 }, dividends = { ils: 0, foreignTax: 0 };
  for (const x of docs.rsu?.dividends ?? []) if (Number(x.date.slice(0, 4)) === year) { const fx = m.fxOn(x.date) ?? m.fx; dividends.ils += x.amountUsd * fx; dividends.foreignTax += x.usWithheldUsd * fx; }
  // without a known salary the highest bracket is assumed, so tax is not shown too low
  let y: Year = { ...emptyYear(near?.employmentTaxableIls ?? rulesOf(year).surtaxFrom), gains: t?.gainsIls ?? 0, losses: t?.lossesIls ?? 0, income: (t?.dividendsIls ?? 0) + (t?.interestIls ?? 0) + dividends.ils, carriedIn: t?.lossCarriedInIls ?? 0 };
  const by = docs.rsu ? new Map(vests(docs.rsu).map((x) => [`${x.g.grantId}|${x.v.vestId}`, x])) : new Map();
  for (const s of docs.rsu?.sales ?? []) if (Number(s.date.slice(0, 4)) === year) {
    const x = by.get(`${s.grantId}|${s.vestId}`), fx = m.fxOn(s.date), taxed = x && fx ? lotTaxed(lotOf(x.g, x.v, s.shares, m), s.priceUsd, fx, s.date) : null;
    if (!taxed) { rsu.unknown++; continue; }
    y = add(y, taxed); rsu.salary += taxed.salary; rsu.capital += taxed.capital;
    rsu.withheldOnGains += sum(s.taxWithheld.filter((w) => w.kind === "capital_gains"), (w) => w.amount * (w.currency === "ILS" ? 1 : w.currency === "USD" ? fx! : 0));
  }
  return { state: y, baseSalary: near?.employmentTaxableIls ?? rulesOf(year).surtaxFrom, salary: own ? (own.estimated ? "estimated" : "known") : near ? "estimated" : "assumed", ibi: t ?? null, rsu, dividends } as const;
}

export interface Step { when: "now" | string; symbol: string; grantId: string; vestId: string; shares: number; valueIls: number; taxIls: number; netIls: number; rate: number; why: "lowest_tax" | "long_term_first" | "next_year" }

/** Company shares: every lot with its tax today and later, and the cheapest way back under the limit. */
export function rsuView(r: Rsu, m: Market, day: string, thisYear: Year, limit: number, financialIls: number | null, nextSalary = thisYear.salary) {
  const year = Number(day.slice(0, 4)), now = rulesOf(year), later = rulesOf(year + 1), c = taxableCapital(thisYear);
  const nextYear: Year = { ...emptyYear(nextSalary), carriedIn: c.carryLeft + c.unusedLoss };
  const lots = vests(r).filter(({ g, v }) => v.status === "vested" && v.sharesHeld > 0 && m.price[g.symbol] != null).map(({ g, v }) => {
    const price = m.price[g.symbol], lot = lotOf(g, v, v.sharesHeld, m), value = v.sharesHeld * price * m.fx, taxed = lotTaxed(lot, price, m.fx, day), waiting = !!lot.longFrom && lot.longFrom > day;
    const long = waiting ? lotTaxed(lot, price, m.fx, lot.longFrom!) : taxed, taxNow = taxed ? extraTax(thisYear, taxed, now) : null, taxLong = long ? extraTax(nextYear, long, later) : null;
    return { symbol: g.symbol, grantId: g.grantId, vestId: v.vestId, vestedOn: v.date, plan: g.plan, shares: v.sharesHeld, valueIls: value, longFrom: lot.longFrom, waiting, taxNow, rateNow: taxNow == null ? null : taxNow / value,
      waitSaves: waiting && taxNow != null && taxLong != null ? Math.max(0, taxNow - taxLong) : 0, averageEstimated: g.plan === "102-capital" && g.avgPrice30dBeforeGrantUsd == null && lot.avg30 != null,
      missing: taxed ? null : g.plan === "unknown" ? "tax track" : g.plan === "102-capital" ? "average price before the grant" : "value on the vesting day", lot };
  });
  const companies = [...new Set(r.grants.map((g) => g.symbol))].map((symbol) => {
    const price = m.price[symbol] ?? null, all = vests(r).filter((x) => x.g.symbol === symbol), held = sum(all, (x) => (x.v.status === "vested" ? x.v.sharesHeld : 0)), unvested = sum(all, (x) => (x.v.status === "scheduled" ? x.v.shares : 0));
    const soon = sum(all, (x) => (x.v.status === "scheduled" && x.v.date <= addMonths(day, 12) ? x.v.shares : 0)), value = price == null ? null : held * price * m.fx;
    return { symbol, price, held, unvested, valueIls: value, unvestedIls: price == null ? null : unvested * price * m.fx, share: value != null && financialIls ? value / financialIls : null, withNextYear: price != null && financialIls ? ((held + soon) * price * m.fx) / financialIls : null };
  });

  const steps: Step[] = [], daysLeft = (Date.parse(`${year}-12-31`) - Date.parse(day)) / 86400_000; let a = thisYear, b = nextYear, left = 0;
  if (financialIls) for (const co of companies) {
    if (co.valueIls == null || !co.price || co.valueIls <= limit * financialIls) continue;
    let need = Math.min(co.held, Math.ceil((co.valueIls - limit * financialIls) / (co.price * m.fx)));
    const order = lots.filter((l) => l.symbol === co.symbol && !l.missing).sort((x, z) => Number(x.waiting) - Number(z.waiting) || (x.waiting ? x.longFrom!.localeCompare(z.longFrom!) : x.rateNow! - z.rateNow!));
    for (const l of order) {
      if (need <= 0) break;
      const n = Math.min(need, l.shares), part = { ...l.lot, shares: n }, value = n * co.price * m.fx, sellOn = l.waiting ? l.longFrom! : day, taxed = lotTaxed(part, co.price, m.fx, sellOn);
      if (!taxed) continue;
      const here = l.waiting && Number(sellOn.slice(0, 4)) > year ? Infinity : extraTax(a, taxed, now), there = extraTax(b, taxed, later);
      // the turn of the year is close enough to wait for only when it saves something real
      const next = here === Infinity || (daysLeft <= 60 && here - there > 0.01 * value);
      const taxIls = next ? there : here; if (next) b = add(b, taxed); else a = add(a, taxed);
      steps.push({ when: next && sellOn < `${year + 1}-01-01` ? `${year + 1}-01-01` : l.waiting ? sellOn : "now", symbol: co.symbol, grantId: l.grantId, vestId: l.vestId, shares: n, valueIls: value, taxIls, netIls: value - taxIls, rate: taxIls / value, why: l.waiting ? "long_term_first" : next ? "next_year" : "lowest_tax" });
      need -= n;
    }
    left += need;
  }
  const everything = lots.filter((l) => !l.missing).reduce<Taxed>((t, l) => { const x = lotTaxed(l.lot, m.price[l.symbol], m.fx, day)!; return { salary: t.salary + x.salary, capital: t.capital + x.capital }; }, { salary: 0, capital: 0 });
  const upcoming = vests(r).filter((x) => x.v.status === "scheduled" && x.v.date >= day).sort((x, z) => x.v.date.localeCompare(z.v.date));
  return {
    companies, steps, notPlaced: left, lots: lots.map(({ lot, ...l }) => l).sort((x, z) => z.valueIls - x.valueIls),
    taxIfAllSoldNow: lots.some((l) => l.missing) && !lots.some((l) => !l.missing) ? null : extraTax(thisYear, everything, now), lotsWithoutTax: lots.filter((l) => l.missing).length,
    upcoming: upcoming.slice(0, 12).map(({ g, v }) => ({ date: v.date, symbol: g.symbol, shares: v.shares, valueIls: m.price[g.symbol] == null ? null : v.shares * m.price[g.symbol] * m.fx, taxedAtVest: g.plan === "102-no-trustee" || g.plan === "other" })),
    unpriced: companies.filter((x) => x.price == null).map((x) => x.symbol),
  };
}

/** The IBI account: gains and losses not taken yet, and which losses would still lower this year's tax. */
export function ibiView(d: Ibi, m: Market, thisYear: Year, year: number) {
  const r = rulesOf(year), positions = d.positions.map((p) => {
    const known = p.costBasis != null && p.costBasisIls != null && p.costBasis > 0;
    const fxNow = p.currency === "ILS" ? 1 : p.currency === "USD" ? m.fx : null, gain = !known ? null : p.currency === "ILS" || fxNow == null ? p.marketValueIls - p.costBasisIls! : realGain(p.costBasis!, p.marketValueIls / fxNow, p.costBasisIls! / p.costBasis!, fxNow);
    return { name: p.name, symbol: p.symbol, kind: p.kind, valueIls: p.marketValueIls, gainIls: gain, currencyChecked: p.currency === "ILS" || fxNow != null };
  });
  let y = thisYear;
  const losses = positions.filter((p) => p.gainIls != null && p.gainIls < -1).sort((a, b) => a.gainIls! - b.gainIls!).map((p) => {
    const t = { salary: 0, capital: p.gainIls! }, saves = -extraTax(y, t, r), before = taxableCapital(y).taxable; y = add(y, t);
    return { ...p, saves, usedNow: before - taxableCapital(y).taxable };
  });
  return { positions: positions.sort((a, b) => b.valueIls - a.valueIls), losses, taxableNow: taxableCapital(thisYear).taxable, savesTotal: sum(losses, (l) => l.saves) };
}

/** The figures an annual return needs, and how the tax withheld compares with the tax due on investments. */
export function returnFor(year: number, docs: Parameters<typeof yearState>[1], m: Market) {
  const s = yearState(year, docs, m), r = rulesOf(year), c = taxableCapital(s.state), tax = yearTax(s.state, r), t = s.ibi;
  const foreignCredit = Math.min((t?.foreignTaxIls ?? 0) + s.dividends.foreignTax, r.capital * ((t?.dividendsIls ?? 0) + s.dividends.ils)), withheld = (t?.taxOnGainsIls ?? 0) + (t?.taxOnIncomeIls ?? 0) + s.rsu.withheldOnGains;
  // without the broker's tax figures and without any sale of company shares there is nothing to work out, and zeros would mislead
  const known = !!t || Object.values(s.rsu).some((x) => x !== 0) || s.dividends.ils !== 0, shownLoss = !t && (docs.ibi?.realized ?? []).some((x) => x.year === year && x.net < 0);
  return { year, known, shownLoss, status: t?.status ?? null, through: t?.through ?? null, gains: s.state.gains, losses: s.state.losses, income: s.state.income, carriedIn: s.state.carriedIn, carriedInKnown: t?.lossCarriedInIls != null, shareSales: s.rsu,
    taxable: c.taxable, due: tax.capitalTax, withheld, foreignCredit, balance: withheld + foreignCredit - tax.capitalTax, surtax: tax.surtax, salary: s.salary, carriedOut: c.unusedLoss + c.carryLeft, saleProceeds: t?.saleProceedsIls ?? null, settled: r.settled };
}

type Bucket = "employer" | "shares" | "safe" | "unknown" | "property";
/** Assets with the detailed accounts in place of their single line, split by the kind of risk they carry. */
export function overview(docs: { rsu: Rsu | null; ibi: Ibi | null; networth: NetWorth | null }, m: Market) {
  const employer = new Set(docs.rsu?.grants.map((g) => g.symbol) ?? []), b: Record<Bucket, number> = { employer: 0, shares: 0, safe: 0, unknown: 0, property: 0 }, split = (v: number, equity: number | null) => { if (equity == null) b.unknown += v; else { b.shares += v * equity; b.safe += v * (1 - equity); } };
  const rsuValue = docs.rsu ? sum(vests(docs.rsu), ({ g, v }) => (v.status === "vested" ? v.sharesHeld * (m.price[g.symbol] ?? 0) * m.fx : 0)) : null, rsuPriced = !!docs.rsu && [...employer].every((s) => m.price[s] != null);
  const live = { rsu: rsuPriced ? rsuValue : null, ibi: docs.ibi?.totalValueIls ?? null }, used = new Set<string>();
  const account = (k: "rsu" | "ibi") => {
    if (k === "rsu") { b.employer += live.rsu!; return; }
    for (const p of docs.ibi!.positions) {
      const a = p.symbol ? m.assets[p.symbol] : undefined;
      if (p.symbol && employer.has(p.symbol)) b.employer += p.marketValueIls;
      else split(p.marketValueIls, p.equityShare ?? (p.kind === "stock" ? 1 : p.kind === "bond" || p.kind === "money_market" ? 0 : a ? Number(["equity", "reit"].includes(a.asset_class)) : null));
    }
    b.safe += sum(docs.ibi!.cash, (c) => c.amountIls); b.unknown += Math.max(0, gapOf(docs.ibi!));
  };
  const assets = (docs.networth?.assets ?? []).map((x) => {
    const own = x.covers && !used.has(x.covers) ? live[x.covers] : null;
    if (x.covers) { if (used.has(x.covers)) return { ...x, valueIls: 0, live: false }; if (own != null) { used.add(x.covers); account(x.covers); return { ...x, valueIls: own, live: true }; } }
    if (x.category === "home" || x.category === "real_estate" || x.category === "vehicle" || x.category === "other") b.property += x.valueIls;
    else if (x.category === "employer_shares") b.employer += x.valueIls;
    else split(x.valueIls, x.category === "cash" || x.category === "deposit" ? 0 : x.equityShare);
    return { ...x, live: false };
  });
  for (const k of ["rsu", "ibi"] as const) if (docs[k] && !used.has(k) && live[k] != null && !docs.networth?.assets.some((x) => x.covers === k)) { account(k); assets.push({ id: k, name: k === "rsu" ? "Company shares" : "IBI", category: k === "rsu" ? "employer_shares" : "brokerage", valueIls: live[k]!, valuedOn: "", method: "market", covers: k, equityShare: null, foreignCurrencyShare: null, availableFrom: null, live: true }); }
  const total = sum(assets, (a) => a.valueIls), debts = sum(docs.networth?.liabilities ?? [], (l) => l.balanceIls), financial = total - b.property;
  return { full: !!docs.networth, assets: assets.sort((x, z) => z.valueIls - x.valueIls), liabilities: docs.networth?.liabilities ?? [], total, debts, netWorth: docs.networth ? total - debts : null, delivered: docs.networth?.totals.netWorthIls ?? null, buckets: b, financial, sharesPart: financial > 0 ? (b.employer + b.shares) / financial : null, unknownPart: financial > 0 ? b.unknown / financial : null };
}

/** What the nightly picks have to respect. Null while there is no recent full picture, or when it is switched off. */
export interface WealthRule { avoid: string[] }
export async function wealthRule(day = today()): Promise<WealthRule | null> {
  const s = await wealthSettings(); if (!s.use) return null;
  const docs = await loadDocs(); if (!docs.rsu || !docs.networth || docs.networth.asOf < addDays(day, -TOO_OLD_DAYS)) return null;
  const m = await market(docs); if (!m) return null;
  const ibi = docs.ibi ? liveIbi(docs.ibi.data, m) : null, o = overview({ rsu: docs.rsu.data, ibi, networth: docs.networth.data }, m); if (o.financial <= 0) return null;
  const v = rsuView(docs.rsu.data, m, day, emptyYear(), s.limit, o.financial);
  const elsewhere = (x: string) => sum(ibi?.positions.filter((p) => p.symbol === x) ?? [], (p) => p.marketValueIls) / o.financial;
  return { avoid: v.companies.filter((c) => c.withNextYear != null && c.withNextYear + elsewhere(c.symbol) >= s.limit).map((c) => c.symbol).sort() };
}

export async function wealthView(profile: { riskLevel: number }, day = today()) {
  const [docs, settings, delivery] = await Promise.all([loadDocs(), wealthSettings(), deliveryStatus()]), any = docs.rsu || docs.ibi || docs.networth;
  const head = { settings, delivery: delivery.datasets, sources: SOURCES, notes: NOTES };
  if (!any) return { ready: false, ...head };
  const m = await market(docs); if (!m) return { ready: false, ...head, error: "No dollar rate is stored yet." };
  const d = { rsu: docs.rsu?.data ?? null, ibi: docs.ibi ? liveIbi(docs.ibi.data, m) : null, networth: docs.networth?.data ?? null }, year = Number(day.slice(0, 4)), s = yearState(year, d, m), o = overview(d, m), rule = await wealthRule(day);
  const years = [...new Set([...(d.ibi?.taxYears.map((t) => t.year) ?? []), ...(d.ibi?.realized ?? []).map((r) => r.year), year])].sort((a, b) => b - a).slice(0, 4);
  return {
    ready: true, ...head, day, account: await accountView(day, docs, m), fx: m.fx, overview: o, history: await netWorthHistory(), risk: { level: profile.riskLevel, allows: riskyCap(profile.riskLevel), have: o.sharesPart }, rule,
    ruleOff: !settings.use ? "off" : !docs.rsu ? "no_rsu" : !docs.networth ? "no_networth" : docs.networth.asOf < addDays(day, -TOO_OLD_DAYS) ? "too_old" : null,
    rsu: d.rsu ? rsuView(d.rsu, m, day, s.state, settings.limit, o.full ? o.financial : null, s.baseSalary) : null,
    ibi: d.ibi ? ibiView(d.ibi, m, s.state, year) : null, returns: d.ibi || d.rsu ? years.map((y) => returnFor(y, d, m)) : [], salary: s.salary, year,
  };
}

/** The real account as Home, Wealth and the comparison show it. Null until it was delivered once. */
export async function accountView(day = today(), given?: Docs, market_?: Market | null) {
  const docs = given ?? (await loadDocs()), doc = docs.ibi; if (!doc) return null;
  const m = market_ ?? (await market({ ...docs, rsu: null })); if (!m) return null;
  const d = liveIbi(doc.data, m), gap = gapOf(doc.data), snaps = await snapshots(), year = Number(day.slice(0, 4));
  const matrix = await loadMatrix({ start: addDays(snaps[0].asOf, -20), symbols: [...new Set([...snaps.flatMap((s) => symbolsOf(s.data)), "SPY"])], includeInactive: true }), c = accountCurve(matrix, snaps), spy = matrix.prices.SPY, T = matrix.dates.length - 1;
  const positions = d.positions.map((p, i) => {
    const live = trusted(doc.data.positions[i], m), rate = p.currency === "ILS" ? 1 : p.currency === "USD" ? m.fx : null;
    const value = rate ? p.marketValueIls / rate : p.marketValue ?? null, gain = value != null && p.costBasis != null ? value - p.costBasis : null;
    return { symbol: p.symbol, name: p.name, kind: p.kind, currency: p.currency, quantity: p.quantity, cost: p.costBasis, value, valueIls: p.marketValueIls, gain, ret: gain != null && p.costBasis! > 0 ? gain / p.costBasis! : null, live, priceDate: live ? m.priceDate?.[p.symbol!] ?? null : doc.asOf };
  }).sort((a, b) => b.valueIls - a.valueIls);
  const days = c?.moved ? c.equity.length - 1 : 0;
  return {
    name: "IBI account", asOf: doc.asOf, receivedAt: doc.receivedAt, source: doc.source, verifiedBy: doc.verifiedBy, complete: doc.complete && !gap, fx: m.fx,
    reportedIls: doc.data.totalValueIls, valueIls: d.totalValueIls, listedIls: d.totalValueIls - gap, gapIls: gap, cash: d.cash, positions, realized: [...(d.realized ?? [])].sort((a, b) => b.year - a.year),
    since: { start: c ? matrix.dates[c.from] : null, days, ret: days ? c!.equity[c!.equity.length - 1] - 1 : 0, spy: days && spy?.[c!.from] && spy[T] ? spy[T]! / spy[c!.from]! - 1 : null },
    saving: roughSaving(d, m.fx, year), priceDate: positions.map((p) => p.priceDate).filter((x): x is string => !!x).sort()[0] ?? null,
  };
}

/** Told once, and without amounts, because a notification can show on a locked phone. */
export async function wealthAlerts(day = today()): Promise<{ kind: "tax" | "stale"; symbol: string; day: string; title: string; detail: string }[]> {
  const docs = await loadDocs(), out: { kind: "tax" | "stale"; symbol: string; day: string; title: string; detail: string }[] = [];
  for (const g of docs.rsu?.data.grants ?? []) { const d = longTermFrom(g); if (d && d <= day && d > addDays(day, -7) && g.vests.some((v) => v.status === "vested" && v.sharesHeld > 0)) out.push({ kind: "tax", symbol: g.symbol, day: d, title: `${g.symbol} shares reached the lower tax rate`, detail: "Their 24 months are over. See Wealth, Company shares" }); }
  for (const d of (await deliveryStatus()).datasets) if (d.asOf && d.late) out.push({ kind: "stale", symbol: `wealth-${d.dataset}`, day: d.asOf, title: "Your wealth data is getting old", detail: `${{ rsu: "Company shares", ibi: "The IBI account", networth: "Net worth" }[d.dataset]}: last update ${d.asOf}` });
  return out;
}
