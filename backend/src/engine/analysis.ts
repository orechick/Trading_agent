/** Everything shown when a portfolio is opened: spread, risk, news, accounts, hedge cost and a written overview. */
import { cleanNews } from "../data/newsFilter.js";
import { q } from "../db.js";
import { addDays, latestUsdPrices, loadMatrix, today } from "../data/prices.js";
import { sectorOf, type Asset } from "../data/universe.js";
import { covariance, dailyReturns } from "./strategies.js";
import { normCdf } from "./robustness.js";
import { getFundamentals, type Fundamentals } from "../services/fundamentals.js";
import { analyzeWithGeminiGrounded } from "../services/llm.js";
import { callLLM } from "./llmRouter.js";
import { portfolioRow } from "./portfolios.js";

const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);

export function spreadOf(weights: Record<string, number>, assets: Record<string, Asset>) {
  const group = (f: (a: Asset) => string) => {
    const o: Record<string, number> = {}; for (const [s, w] of Object.entries(weights)) { const k = assets[s] ? f(assets[s]) : "Unknown"; o[k] = (o[k] ?? 0) + w; }
    return Object.entries(o).sort((a, b) => b[1] - a[1]).map(([name, weight]) => ({ name, weight }));
  };
  const w = Object.values(weights);
  return { sectors: group(sectorOf), classes: group((a) => a.asset_class), markets: group((a) => (a.market === "IL" ? "Israel" : "US-listed")), effectiveHoldings: 1 / sum(w.map((x) => x * x)), largest: Math.max(...w) };
}

/** European put value and the yearly cost of keeping a put on the index. Volatility is an estimate, so the price is too. */
export function putPrice(spot: number, strike: number, years: number, vol: number, rate = 0.04): number {
  const sd = vol * Math.sqrt(years), d1 = (Math.log(spot / strike) + (rate + (vol * vol) / 2) * years) / sd, d2 = d1 - sd;
  return strike * Math.exp(-rate * years) * normCdf(-d2) - spot * normCdf(-d1);
}
export function hedgeQuote(spy: number, beta: number, capital: number, realizedVol: number) {
  const vol = Math.max(0.13, realizedVol + 0.04), strike = Math.round(spy * 0.95), years = 0.25, price = putPrice(spy, strike, years, vol);
  const exposure = Math.max(0, beta) * capital, contracts = exposure / (spy * 100);
  return { index: "SPY", spot: spy, strike, months: 3, impliedVolUsed: vol, pricePerContract: price * 100, exposure, contractsNeeded: contracts, yearlyCostPct: capital > 0 ? (contracts * price * 100 * 4) / capital : null,
    practical: contracts >= 0.8, oneContractCostPct: capital > 0 ? (price * 100 * 4) / capital : null };
}

/** Filings of companies with several share classes report only the first class, so the count must agree with profit / EPS. */
export function marketCapOf(price: number, f: { shares?: number | null; netIncome?: number | null; eps?: number | null }): number | null {
  const implied = f.eps && f.netIncome && f.netIncome / f.eps > 0 ? f.netIncome / f.eps : null;
  if (!implied) return null;
  return price * (f.shares && Math.abs(f.shares / implied - 1) < 0.25 ? f.shares : implied);
}

export async function analyzePortfolio(id: number) {
  const row = await portfolioRow(id);
  if (!row) return null;
  const weights = row.weights as Record<string, number>, symbols = Object.keys(weights);
  const m = await loadMatrix({ start: addDays(today(), -400), symbols: [...new Set([...symbols, "SPY"])], includeInactive: true });
  const spread = spreadOf(weights, m.assets);
  const T = m.dates.length - 1, from = Math.max(0, T - 252), usable = symbols.filter((s) => m.prices[s]?.[from] != null && m.prices[s]?.[T] != null);
  let risk: any = null, hedge: any = null;
  if (usable.length && T - from > 60) {
    const cols = usable.includes("SPY") || m.prices.SPY?.[from] == null || m.prices.SPY?.[T] == null ? usable : [...usable, "SPY"];
    const prices = m.dates.slice(from).map((_, i) => cols.map((s) => m.prices[s][from + i] as number));
    const rets = dailyReturns(prices, 252), cov = covariance(rets, 0), sd = cov.map((r, i) => Math.sqrt(r[i]) || 1e-9);
    const w = cols.map((s) => (usable.includes(s) ? weights[s] : 0)), Sw = cov.map((r) => sum(r.map((v, j) => v * w[j]))), variance = sum(w.map((x, i) => x * Sw[i])), vol = Math.sqrt(variance * 252);
    const pairs: { a: string; b: string; corr: number }[] = []; let cs = 0, cw = 0;
    for (let i = 0; i < usable.length; i++) for (let j = i + 1; j < usable.length; j++) { const c = cov[i][j] / (sd[i] * sd[j]); pairs.push({ a: usable[i], b: usable[j], corr: c }); cs += c * w[i] * w[j]; cw += w[i] * w[j]; }
    const spy = cols.indexOf("SPY"), beta = spy >= 0 ? Sw[spy] / cov[spy][spy] : null;
    const port = rets.map((r) => sum(r.map((v, i) => v * w[i]))).sort((a, b) => a - b), tail = port.slice(0, Math.max(1, Math.floor(port.length * 0.05)));
    risk = {
      vol, beta, averageCorrelation: cw > 0 ? cs / cw : null, diversificationRatio: vol > 0 ? (sum(w.map((x, i) => x * sd[i])) * Math.sqrt(252)) / vol : null,
      badDay: sum(tail) / tail.length, contributions: usable.map((s, i) => ({ symbol: s, weight: weights[s], share: variance > 0 ? (w[i] * Sw[i]) / variance : 0 })).sort((a, b) => b.share - a.share),
      similar: pairs.filter((p) => p.corr > 0.85).sort((a, b) => b.corr - a.corr).slice(0, 5), coverage: sum(usable.map((s) => weights[s])),
    };
    if (spy >= 0 && beta != null) hedge = hedgeQuote(m.prices.SPY[T] as number, beta, row.capital_usd, sd[spy] * Math.sqrt(252));
  }
  const [px, stored, funds] = await Promise.all([
    latestUsdPrices(symbols),
    q<any>(`SELECT symbol, title, url, source, score, confidence, published FROM (
              SELECT *, row_number() OVER (PARTITION BY symbol ORDER BY confidence * abs(score) DESC, published DESC) AS rn FROM signals
              WHERE symbol = ANY($1) AND title IS NOT NULL AND published > now() - interval '21 days') t WHERE rn <= 12 ORDER BY published DESC`, [symbols]),
    (async () => { const out: Fundamentals[] = [], todo = [...symbols]; await Promise.all(Array.from({ length: 4 }, async () => { for (let s = todo.shift(); s; s = todo.shift()) out.push(await getFundamentals(s, m.assets[s]?.kind)); })); return out; })(),
  ]);
  const count: Record<string, number> = {}, news = cleanNews(stored).filter((n) => (count[n.symbol] = (count[n.symbol] ?? 0) + 1) <= 4).slice(0, 60);
  const byF = new Map(funds.map((f) => [f.symbol, f]));
  const securities = symbols.sort((a, b) => weights[b] - weights[a]).map((s) => {
    const f = byF.get(s)!, a = m.assets[s], local = s.endsWith(".TA") ? null : px[s]?.price ?? null, usdAccounts = f.currency === "USD" || !f.available;
    return { symbol: s, name: a?.name ?? s, kind: a?.kind, sector: a ? sectorOf(a) : "Unknown", weight: weights[s], fundamentals: { ...f, pe: usdAccounts && local && f.eps && f.eps > 0 ? local / f.eps : null, marketCap: usdAccounts && local ? marketCapOf(local, f) : null } };
  });
  const scored = news.filter((n) => n.confidence > 0), sw = sum(scored.map((n) => n.confidence * (weights[n.symbol] ?? 0)));
  const flags: { level: "good" | "watch"; text: string }[] = [];
  const pc = (x: number) => `${Math.round(x * 100)}%`, narrow = spread.sectors.find((s) => s.weight > 0.3 && !["Broad equity", "Bonds"].includes(s.name));
  if (narrow) flags.push({ level: "watch", text: `${pc(narrow.weight)} is in ${narrow.name}` });
  if (spread.effectiveHoldings < 5) flags.push({ level: "watch", text: `Behaves like only ${spread.effectiveHoldings.toFixed(1)} equal holdings` });
  const singles = securities.filter((s) => s.kind === "stock" && s.weight > 0.1); if (singles.length) flags.push({ level: "watch", text: `Single stocks above 10%: ${singles.map((s) => s.symbol).join(", ")}` });
  if (risk?.contributions[0]?.share > 0.35) flags.push({ level: "watch", text: `${risk.contributions[0].symbol} carries ${pc(risk.contributions[0].share)} of the risk` });
  if (risk?.similar.length) flags.push({ level: "watch", text: `${risk.similar[0].a} and ${risk.similar[0].b} move almost together` });
  const losing = securities.filter((s) => (s.fundamentals.netIncome ?? 0) < 0); if (losing.length) flags.push({ level: "watch", text: `Losing money over the last year: ${losing.map((s) => s.symbol).join(", ")}` });
  if (!flags.length) flags.push({ level: "good", text: "No concentration, overlap or loss-making holdings stand out" });
  return { id, spread, risk, hedge, flags, news, sentiment: sw > 0 ? sum(scored.map((n) => n.score * n.confidence * (weights[n.symbol] ?? 0))) / sw : null, securities, overview: row.overview ?? null, asOf: m.dates[T] ?? null };
}

/** A written opinion on the whole portfolio, from live Google results when available, else from the stored analysis. */
export async function writeOverview(id: number, force = false) {
  const row = await portfolioRow(id);
  if (!row) return null;
  if (!force && row.overview && Date.now() - Date.parse(row.overview.ts) < 20 * 3600000) return row.overview;
  const list = Object.entries(row.weights as Record<string, number>).sort((a, b) => b[1] - a[1]).map(([s, w]) => `${s} ${(w * 100).toFixed(1)}%`).join(", ");
  const ask = `Give a balanced overview of this portfolio in at most 220 words of plain text with no markdown: ${list}.\nCover: what it is really betting on, how well it is spread, the current outlook and valuation of the largest holdings, upcoming events that matter, and the main risk. State figures only if a source supports them. Do not tell the reader to buy or sell.`;
  let overview: any = null, why = "no Gemini key";
  if (process.env.GOOGLE_AI_API_KEY) {
    const r = await analyzeWithGeminiGrounded(`Use Google Search, preferring Google Finance pages. ${ask}`, "You are a careful financial analyst who cites current sources.");
    if (r.model !== "mock" && !/^Gemini grounded API error/.test(r.response)) overview = { text: r.response, sources: (r.sources ?? []).slice(0, 8), mode: "google" };
    else why = /429/.test(r.response) ? "Google Search quota used up" : "Google Search failed";
  }
  if (!overview) {
    const a = await analyzePortfolio(id);
    const facts = JSON.stringify({ sectors: a!.spread.sectors, risk: a!.risk && { vol: a!.risk.vol, beta: a!.risk.beta, top: a!.risk.contributions.slice(0, 5) }, flags: a!.flags, accounts: a!.securities.slice(0, 12).map((s) => ({ s: s.symbol, name: s.name, w: s.weight, pe: s.fundamentals.pe, growth: s.fundamentals.revenueGrowth, margin: s.fundamentals.netMargin })), headlines: a!.news.slice(0, 15).map((n) => `${n.symbol}: ${n.title}`) });
    const r = await callLLM("complex", `${ask}\nUse ONLY this data:\n${facts}`, { maxTokens: 900 });
    overview = { text: r.text, sources: [], mode: "stored", note: `${why}; written from this system's own data.` };
  }
  overview.ts = new Date().toISOString();
  await q(`UPDATE portfolio_targets SET overview = $2 WHERE id = $1`, [id, JSON.stringify(overview)]);
  return overview;
}
