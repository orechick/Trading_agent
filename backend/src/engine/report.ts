/**
 * Scheduled research report: a plain-language digest written after every cycle from what is
 * stored in the database (nothing here is generated from memory or invented). It is kept in
 * the `reports` table, shown in the dashboard, and sent to Telegram when a bot is configured.
 */
import { q, q1 } from "../db.js";
import { SWITCH_RULE } from "./switching.js";
import { dataHealth } from "../data/prices.js";
import { currentViews } from "./signals.js";
import { paperState } from "./learning.js";

const pct = (x: unknown, d = 1) => (typeof x === "number" && Number.isFinite(x) ? `${(x * 100).toFixed(d)}%` : "n/a");

export async function generateReport(kind: "daily" | "manual" = "daily"): Promise<{ id: number; title: string; body: string }> {
  const targets = await q<any>(`SELECT id, risk_level, horizon_days, weights, metrics, forecast, explain, created_at FROM portfolio_targets WHERE NOT draft ORDER BY id DESC LIMIT 2`);
  const step = (await q1<{ detail: any }>(`SELECT detail FROM learning_log WHERE kind = 'daily_portfolio' ORDER BY id DESC LIMIT 1`))?.detail?.decision;
  const [t, prev] = targets;
  const health = await dataHealth();
  const views = await currentViews();
  const paper = await paperState();
  const nav = await q<{ date: string; nav: number }>(`SELECT date, nav FROM paper_nav ORDER BY date DESC LIMIT 31`);
  const learned = await q<{ kind: string; detail: any; ts: string }>(`SELECT kind, detail, ts FROM learning_log WHERE ts > now() - interval '26 hours' ORDER BY id DESC LIMIT 12`);
  const graded = await q1<{ n: number; hit: number; err: number }>(
    `SELECT count(*)::int AS n, avg((sign(predicted_return) = sign(realized_return))::int)::float AS hit, avg(abs(predicted_return - realized_return))::float AS err
     FROM forecasts WHERE realized_return IS NOT NULL`);

  const L: string[] = [];
  const day = new Date().toISOString().slice(0, 10);
  const title = `Portfolio report — ${day}`;

  L.push(`## Data`);
  L.push(`Prices: ${health.summary.fresh} of ${health.summary.total} symbols are up to date (last expected session ${health.expectedSession}).`);
  if (health.summary.stale.length) L.push(`Stale: ${health.summary.stale.slice(0, 12).join(", ")}${health.summary.stale.length > 12 ? ` and ${health.summary.stale.length - 12} more` : ""}.`);
  if (health.summary.noData.length) L.push(`No history: ${health.summary.noData.join(", ")}.`);
  const working = health.providers.filter((p) => p.successes48h > 0).map((p) => p.name);
  L.push(working.length ? `Working price sources in the last 48h: ${working.join(", ")}.` : `No price source delivered data in the last 48h — the proposal below is based on older closes.`);

  if (step) L.push(``, `## Tonight`, `${step.action === "keep" ? "Kept" : step.action === "update" ? "Updated" : "Switched to"} ${step.strategy}: ${step.reason}.${step.candidate && step.action === "keep" ? ` The new pick was ${step.candidate}${step.sure != null ? `, better with ${pct(step.sure, 0)} confidence (${pct(SWITCH_RULE.sure, 0)} is needed)` : ""}.` : ""}${step.turnover != null ? ` ${step.action === "keep" ? "Moving would have traded" : "This traded"} ${pct(step.turnover, 0)} of the money, for about $${Math.round((step.costUsd ?? 0) + (step.taxUsd ?? 0))} with tax.` : ""}`);

  if (t) {
    const ex = t.explain ?? {}, m = t.metrics ?? {};
    L.push(``, `## Proposal #${t.id} (risk ${t.risk_level}/10, horizon ${t.horizon_days}d)`);
    L.push(`Strategy: ${ex.strategy?.name ?? "n/a"}${ex.selection?.method === "ensemble" ? " (blend of the top three)" : ""}, chosen from ${ex.selection?.combinationsTested ?? "?"} combinations.`);
    L.push(`Held-out test: ${pct(m.test?.cagr)} a year, worst drop ${pct(m.test?.maxDrawdown)}. Typical ${t.horizon_days}-day outcome: ${pct(t.forecast?.p10)} to ${pct(t.forecast?.p90)}, median ${pct(t.forecast?.p50)}.`);
    const r = ex.robustness;
    if (r) L.push(`Overfitting check: ${r.verdict} — deflated Sharpe ${pct(r.deflatedSharpe, 0)}, overfitting probability ${pct(r.pbo, 0)}, luck-adjusted return ${pct(r.adjustedCagr)}.`);
    const inv = ex.investor;
    if (inv) L.push(`For you: ${pct(inv.afterTaxCagr)} a year after ${pct(inv.taxRate, 0)} capital-gains tax (tax costs ${pct(inv.taxDrag)} a year)${inv.ils ? `; in shekels ${pct(inv.ils.cagr)} a year, worst drop ${pct(inv.ils.maxDrawdown)}` : ""}.`);
    const top = Object.entries(t.weights as Record<string, number>).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([s, w]) => `${s} ${pct(w)}`);
    L.push(`Largest holdings: ${top.join(", ")}.`);
    if (prev) {
      const keys = new Set([...Object.keys(t.weights), ...Object.keys(prev.weights)]);
      const moves = [...keys].map((s) => ({ s, d: (t.weights[s] ?? 0) - (prev.weights[s] ?? 0) })).filter((x) => Math.abs(x.d) >= 0.01).sort((a, b) => Math.abs(b.d) - Math.abs(a.d)).slice(0, 8);
      L.push(moves.length ? `Changes since proposal #${prev.id}: ${moves.map((x) => `${x.s} ${x.d > 0 ? "+" : ""}${(x.d * 100).toFixed(1)}pp`).join(", ")}.` : `No holding moved by a full percentage point since proposal #${prev.id}.`);
    }
    const c = ex.committee;
    if (c?.status === "reviewed") L.push(`Committee: score ${c.consensusScore ?? "n/a"}/10 from ${(c.members ?? []).map((x: any) => x.provider).join(" + ") || "n/a"}; adjustments ${Object.keys(c.applied ?? {}).length ? Object.entries(c.applied).map(([s, d]) => `${s} ${(d as number) > 0 ? "+" : ""}${((d as number) * 100).toFixed(1)}pp`).join(", ") : "none"}.`);
    else if (c) L.push(`Committee: not available this run.`);
  } else L.push(``, `## Proposal`, `No proposal has been produced yet.`);

  const strong = views.filter((v) => Math.abs(v.view) >= 0.1).sort((a, b) => b.view - a.view);
  L.push(``, `## Sentiment`);
  if (strong.length) {
    L.push(`Most positive: ${strong.filter((v) => v.view > 0).slice(0, 5).map((v) => `${v.symbol} ${v.view.toFixed(2)} (${v.items})`).join(", ") || "none"}.`);
    L.push(`Most negative: ${strong.slice(-5).reverse().filter((v) => v.view < 0).map((v) => `${v.symbol} ${v.view.toFixed(2)} (${v.items})`).join(", ") || "none"}.`);
  } else L.push(`No asset has a strong sentiment reading right now.`);

  L.push(``, `## Paper portfolio and learning`);
  if (paper && nav.length) {
    const first = nav[nav.length - 1], last = nav[0];
    L.push(`Paper value ${Math.round(paper.nav).toLocaleString("en-US")} USD${nav.length > 1 ? `, ${pct(last.nav / first.nav - 1)} since ${String(first.date).slice(0, 10)}` : ""}.`);
  } else L.push(`The paper portfolio has not started yet.`);
  L.push(graded?.n ? `Forecasts graded so far: ${graded.n}; direction right ${pct(graded.hit, 0)} of the time; average miss ${pct(graded.err)}.` : `No forecast has reached its evaluation date yet, so nothing has been learned from real outcomes so far.`);
  for (const e of learned.slice(0, 5)) L.push(`- ${e.kind}: ${JSON.stringify(e.detail).slice(0, 160)}`);

  const body = L.join("\n");
  const row = await q1<{ id: number }>(`INSERT INTO reports (kind, title, body, data) VALUES ($1,$2,$3,$4) RETURNING id`,
    [kind, title, body, JSON.stringify({ targetId: t?.id ?? null, fresh: health.summary.fresh, total: health.summary.total })]);
  await sendTelegram(`${title}\n\n${body.replace(/^## /gm, "")}`);
  return { id: row!.id, title, body };
}

async function sendTelegram(text: string): Promise<boolean> {
  const token = process.env.TELEGRAM_BOT_TOKEN, chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) return false;
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text: text.slice(0, 3900) }), signal: AbortSignal.timeout(15000) });
    return r.ok;
  } catch { return false; }
}
