/**
 * Critique of the strategy portfolio by the models the server can call. Each member independently scores the
 * proposal, lists concerns and may suggest small weight changes. Suggestions are averaged
 * and applied only inside hard bounds, so no model can take control of the portfolio.
 */
import type { Asset } from "../data/universe.js";
import { callProvider, hasProvider, parseJson, type Provider } from "./llmRouter.js";
import { MAX_STOCK, riskyCap } from "./strategies.js";

export interface Review { provider: Provider; model: string; score: number | null; verdict: string; concerns: string[]; adjustments: { symbol: string; delta: number; reason?: string }[]; reasoning: string; error?: string }
export interface CommitteeResult { reviews: Review[]; weights: Record<string, number>; applied: Record<string, number>; consensusScore: number | null; status: "reviewed" | "unavailable" }

export const MAX_ADJ_PER_ASSET = 0.05;
export const MAX_ADJ_TOTAL = 0.15;

export interface ProposalBrief {
  riskLevel: number; horizonDays: number; strategyName: string; strategyFamily: string; rationale?: string;
  weights: Record<string, number>; assets: Record<string, Asset>;
  metrics: { train: any; validation: any; test: any };
  forecast: any; runnersUp: { name: string; score: number }[];
  views: { symbol: string; view: number; items: number; headline?: string }[];
  combinationsTested: number;
  robustness?: { deflatedSharpe: number; pbo: number | null; retention: number | null; adjustedCagr: number | null; verdict: string; effectiveTrials: number } | null;
}

const pct = (x: number | null | undefined) => (x == null ? "n/a" : `${(x * 100).toFixed(1)}%`);
function seg(name: string, m: any) { return m ? `${name} (${m.start}..${m.end}): CAGR ${pct(m.cagr)}, vol ${pct(m.vol)}, Sharpe ${m.sharpe?.toFixed(2)}, max drawdown ${pct(m.maxDrawdown)}` : `${name}: n/a`; }

export function buildPrompt(b: ProposalBrief): string {
  const holdings = Object.entries(b.weights).sort((a, c) => c[1] - a[1])
    .map(([s, w]) => `${s} ${pct(w)} — ${b.assets[s]?.name ?? s} (${b.assets[s]?.kind}/${b.assets[s]?.asset_class}, ${b.assets[s]?.market})`).join("\n");
  return `You are a member of an investment committee reviewing a model-generated portfolio proposal for a private investor.
Be critical and specific. You are reviewing, not rebuilding: suggest at most a few small weight changes.

INVESTOR: risk level ${b.riskLevel}/10 (max share outside bonds for this level: ${pct(riskyCap(b.riskLevel))}), horizon ${b.horizonDays} days.
STRATEGY: ${b.strategyName} [${b.strategyFamily}]${b.rationale ? ` — ${b.rationale}` : ""}
It was chosen out of ${b.combinationsTested} strategy × risk-level combinations using train+validation only. Beware of selection bias: the best of many backtests is optimistic.
${b.robustness ? `Overfitting checks on the selection window: deflated Sharpe probability ${pct(b.robustness.deflatedSharpe)}, probability of backtest overfitting ${pct(b.robustness.pbo)}, expected share of in-sample Sharpe kept out-of-sample ${pct(b.robustness.retention)}, return after that shrinkage ${pct(b.robustness.adjustedCagr)} (verdict: ${b.robustness.verdict}, ~${b.robustness.effectiveTrials} independent trials).` : ""}

BACKTEST (walk-forward, after costs):
${seg("Past / train", b.metrics.train)}
${seg("Present / validation", b.metrics.validation)}
${seg("Future / held-out test", b.metrics.test)}
Historical ${b.horizonDays}-day outcome range: ${b.forecast ? `p10 ${pct(b.forecast.p10)}, median ${pct(b.forecast.p50)}, p90 ${pct(b.forecast.p90)}, chance of loss ${pct(b.forecast.probLoss)}` : "n/a"}
Runners-up: ${b.runnersUp.map((r) => `${r.name} (${r.score.toFixed(2)})`).join("; ") || "none"}

PROPOSED WEIGHTS:
${holdings}

RECENT SENTIMENT VIEWS (-1 bearish .. +1 bullish, from news/Reddit/StockTwits):
${b.views.length ? b.views.map((v) => `${v.symbol} ${v.view.toFixed(2)} (${v.items} items)${v.headline ? ` e.g. "${v.headline.slice(0, 110)}"` : ""}`).join("\n") : "none available"}

Return JSON only:
{"score": <0-10 overall quality>, "verdict": "approve" | "adjust" | "reject",
 "concerns": ["short concrete concern", ...max 5],
 "adjustments": [{"symbol": "<one of the held symbols>", "delta": <change in weight as a fraction, between -0.05 and 0.05>, "reason": "..."} ...max 6],
 "reasoning": "<3-6 sentences: thinking process, what you checked, what would change your mind>"}`;
}

/** Average the members' suggestions, bound them, and renormalise without breaking the risk cap or stock cap. */
export function applyAdjustments(weights: Record<string, number>, reviews: Review[], assets: Record<string, Asset>, riskLevel: number, limits = { up: MAX_ADJ_PER_ASSET, down: MAX_ADJ_PER_ASSET, total: MAX_ADJ_TOTAL }): { weights: Record<string, number>; applied: Record<string, number> } {
  const voters = reviews.filter((r) => !r.error);
  if (!voters.length) return { weights: { ...weights }, applied: {} };
  const delta: Record<string, number> = {};
  for (const r of voters) for (const a of r.adjustments) {
    if (!(a.symbol in weights) || typeof a.delta !== "number" || !Number.isFinite(a.delta)) continue;
    delta[a.symbol] = (delta[a.symbol] ?? 0) + Math.max(-limits.down, Math.min(limits.up, a.delta)) / voters.length;
  }
  const totalAbs = Object.values(delta).reduce((s, d) => s + Math.abs(d), 0);
  const scale = totalAbs > limits.total ? limits.total / totalAbs : 1;
  const total = Object.values(weights).reduce((a, b) => a + b, 0);
  const out: Record<string, number> = {};
  for (const [s, w] of Object.entries(weights)) {
    let x = Math.max(0, w + (delta[s] ?? 0) * scale);
    if (assets[s]?.kind === "stock") x = Math.min(x, Math.max(MAX_STOCK, w));
    out[s] = x;
  }
  const isBond = (s: string) => assets[s]?.asset_class === "bond";
  let sum = Object.values(out).reduce((a, b) => a + b, 0);
  for (const s of Object.keys(out)) out[s] = sum > 0 ? (out[s] / sum) * total : weights[s];
  // the committee may not push the portfolio past the investor's risk cap
  const risky = Object.keys(out).filter((s) => !isBond(s)).reduce((a, s) => a + out[s], 0);
  const cap = riskyCap(riskLevel) * total, bonds = total - risky;
  if (risky > cap + 1e-9 && bonds > 1e-9) {
    for (const s of Object.keys(out)) out[s] *= isBond(s) ? (total - cap) / bonds : cap / risky;
  } else if (risky > cap + 1e-9) {
    return { weights: { ...weights }, applied: {} };
  }
  const applied: Record<string, number> = {};
  for (const s of Object.keys(out)) if (Math.abs(out[s] - weights[s]) > 0.0005) applied[s] = out[s] - weights[s];
  sum = Object.values(out).reduce((a, b) => a + b, 0);
  return { weights: out, applied };
}

export async function reviewProposal(b: ProposalBrief): Promise<CommitteeResult> {
  const members = (["gemini"] as Provider[]).filter(hasProvider);
  if (!members.length) return { reviews: [], weights: { ...b.weights }, applied: {}, consensusScore: null, status: "unavailable" };
  const prompt = buildPrompt(b);
  const reviews = await Promise.all(members.map(async (provider): Promise<Review> => {
    try {
      const r = await callProvider(provider, prompt, { json: true, maxTokens: 3000 });
      const j = parseJson<any>(r.text);
      if (!j || typeof j !== "object") throw new Error("response was not valid JSON");
      return {
        provider, model: r.model,
        score: typeof j.score === "number" ? Math.max(0, Math.min(10, j.score)) : null,
        verdict: ["approve", "adjust", "reject"].includes(j.verdict) ? j.verdict : "adjust",
        concerns: (Array.isArray(j.concerns) ? j.concerns : []).filter((c: any) => typeof c === "string").slice(0, 5),
        adjustments: (Array.isArray(j.adjustments) ? j.adjustments : []).filter((a: any) => a && typeof a.symbol === "string" && typeof a.delta === "number").slice(0, 6),
        reasoning: typeof j.reasoning === "string" ? j.reasoning.slice(0, 2000) : "",
      };
    } catch (e) {
      return { provider, model: "", score: null, verdict: "error", concerns: [], adjustments: [], reasoning: "", error: e instanceof Error ? e.message.slice(0, 300) : String(e) };
    }
  }));
  const ok = reviews.filter((r) => !r.error);
  // a member that rejects the proposal cannot also steer it; only non-rejecting members' adjustments count
  const { weights, applied } = applyAdjustments(b.weights, ok.filter((r) => r.verdict !== "reject"), b.assets, b.riskLevel);
  const scores = ok.map((r) => r.score).filter((s): s is number => s != null);
  return { reviews, weights, applied, consensusScore: scores.length ? scores.reduce((a, c) => a + c, 0) / scores.length : null, status: ok.length ? "reviewed" : "unavailable" };
}
