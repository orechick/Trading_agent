"use client";

import { useCallback, useEffect, useState } from "react";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { api, arr, dateStr, dateTime, errMsg, HORIZONS, horizonLabel, num, pct, usd } from "@/lib/engine";
import { Badge, Empty, EquityChart, ErrorBox, inputStyle, InvestorBlock, muted, Note, PALETTE, RobustnessBlock, rowBorder, Section, signColor, Spinner, Stat, Table, Td, Th, tooltipStyle } from "./ui";

const RISK_TEXT: Record<number, string> = {
  1: "Capital preservation — at most ~28% outside bonds", 2: "Very conservative — up to ~36% outside bonds", 3: "Conservative — up to ~44% outside bonds",
  4: "Moderately conservative — up to ~52% outside bonds", 5: "Balanced — up to ~60% outside bonds", 6: "Moderate growth — up to ~68% outside bonds",
  7: "Growth — up to ~76% outside bonds", 8: "Aggressive growth — up to ~84% outside bonds", 9: "Very aggressive — up to ~92% outside bonds", 10: "Maximum growth — up to 100% outside bonds",
};

function MetricsColumn({ title, sub, m, highlight }: { title: string; sub: string; m: any; highlight?: boolean }) {
  return (
    <div className="rounded-xl p-4" style={{ background: highlight ? "rgba(124,92,252,0.08)" : "rgba(255,255,255,0.03)", border: `1px solid ${highlight ? "rgba(124,92,252,0.3)" : "var(--border)"}` }}>
      <p className="text-xs font-bold" style={{ color: highlight ? "var(--accent-light)" : "var(--text)" }}>{title}</p>
      <p className="text-[10px] mb-3" style={muted}>{m ? `${dateStr(m.start)} → ${dateStr(m.end)}` : sub}</p>
      {m ? (
        <div className="grid grid-cols-2 gap-3">
          <Stat label="Annual return" value={pct(m.cagr)} color={signColor(m.cagr)} />
          <Stat label="Volatility" value={pct(m.vol)} />
          <Stat label="Sharpe" value={num(m.sharpe)} />
          <Stat label="Max drawdown" value={pct(m.maxDrawdown)} color="var(--red)" />
        </div>
      ) : <p className="text-xs" style={muted}>Not available for this period.</p>}
    </div>
  );
}

export default function PortfolioView(_props: { onNavigate?: (v: string) => void }) {
  const [riskLevel, setRiskLevel] = useState(5);
  const [horizonDays, setHorizonDays] = useState(365);
  const [capUsd, setCapUsd] = useState("4100");
  const [capIls, setCapIls] = useState("85000");
  const [target, setTarget] = useState<any>(null);
  const [paper, setPaper] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);

  const loadSide = useCallback(async () => {
    const [p, h] = await Promise.allSettled([api("paper"), api("target/history")]);
    if (p.status === "fulfilled") setPaper(p.value);
    if (h.status === "fulfilled") setHistory(arr(h.value?.targets));
  }, []);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const [prof, t] = await Promise.all([api("profile"), api("target/latest")]);
      const p = prof?.profile;
      if (p) {
        if (typeof p.riskLevel === "number") setRiskLevel(p.riskLevel);
        if (typeof p.horizonDays === "number") setHorizonDays(p.horizonDays);
        if (typeof p.capital?.usd === "number") setCapUsd(String(p.capital.usd));
        if (typeof p.capital?.ils === "number") setCapIls(String(p.capital.ils));
      }
      setTarget(t && !t.empty ? t : null);
      await loadSide();
    } catch (e) { setError(errMsg(e)); }
    setLoading(false);
  }, [loadSide]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (busy !== "optimize") return;
    setElapsed(0);
    const t = setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [busy]);

  const optimize = async () => {
    setBusy("optimize"); setError(null); setNotice(null);
    try {
      const r = await api("optimize", { body: { riskLevel, horizonDays, capital: { usd: Number(capUsd) || 0, ils: Number(capIls) || 0 } } });
      setTarget(r?.target && !r.target.empty ? r.target : null);
      setNotice(r?.scenariosReused ? "Built from today's scenario sweep (already up to date)." : "Ran a fresh scenario sweep and built a new proposal.");
      await loadSide();
    } catch (e) { setError(errMsg(e)); }
    setBusy(null);
  };

  const approve = async () => {
    if (!target?.id) return;
    setBusy("approve"); setError(null);
    try { const t = await api(`target/${target.id}/approve`, { method: "POST", body: {} }); if (t && !t.empty) setTarget(t); setNotice("Marked as your active target. No orders were sent."); await loadSide(); }
    catch (e) { setError(errMsg(e)); }
    setBusy(null);
  };

  const plan = async () => {
    if (!target?.id) return;
    setBusy("plan"); setError(null);
    try {
      const r = await api(`target/${target.id}/plan`, { method: "POST", body: {} });
      const n = arr(r?.plan?.proposals).length, skipped = arr<string>(r?.skipped);
      setNotice(`Order plan created with ${n} order(s) for review${skipped.length ? ` (skipped, less than one whole share: ${skipped.join(", ")})` : ""}. Open the Orders tab to approve or reject each one. Nothing was sent to a broker.`);
    } catch (e) { setError(errMsg(e)); }
    setBusy(null);
  };

  const ex = target?.explain ?? {};
  const holdings = arr<any>(target?.holdings);
  const reviews = arr<any>(target?.reviews);
  const f = target?.forecast ?? {};
  const pie = holdings.filter((h) => typeof h?.weight === "number" && h.weight > 0.001).map((h) => ({ name: h.symbol, value: Math.round(h.weight * 1000) / 10 }));
  const committee = ex?.committee ?? {};
  const tilt = ex?.tilt ?? {};
  const shifts = Object.entries((tilt?.shifts ?? {}) as Record<string, number>).filter(([, v]) => typeof v === "number");
  const applied = Object.entries((committee?.applied ?? {}) as Record<string, number>).filter(([, v]) => typeof v === "number");
  const targetWeights: Record<string, number> = Object.fromEntries(holdings.map((h) => [h.symbol, h.weight]));
  const positions = arr<any>(paper?.state?.positions);
  const navSeries = arr<any>(paper?.nav).filter((n) => typeof n?.nav === "number").map((n) => ({ date: dateStr(n.date), value: n.nav }));

  return (
    <div className="space-y-6 fade-in">
      <div>
        <h2 className="text-lg font-bold">Portfolio</h2>
        <p className="text-xs" style={muted}>Set your profile, let the engine test every strategy at your risk level, and review the proposal before anything happens.</p>
      </div>

      {/* Profile */}
      <Section title="1 · Your profile" subtitle="Saved on the server. The daily cycle uses the same profile.">
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-5">
          <div className="lg:col-span-2">
            <div className="flex items-center justify-between mb-2">
              <label className="stat-label" htmlFor="risk">Risk level</label>
              <span className="mono text-sm font-bold" style={{ color: "var(--accent-light)" }} data-testid="risk-value">{riskLevel} / 10</span>
            </div>
            <input id="risk" data-testid="risk-slider" type="range" min={1} max={10} value={riskLevel} onChange={(e) => setRiskLevel(parseInt(e.target.value, 10))}
              className="w-full h-1.5 rounded-full appearance-none cursor-pointer" style={{ background: "linear-gradient(to right, var(--green) 0%, var(--yellow) 50%, var(--red) 100%)" }} />
            <p className="text-[11px] mt-2" style={muted}>{RISK_TEXT[riskLevel]}</p>
          </div>
          <div>
            <label className="stat-label">Investment horizon</label>
            <div className="grid grid-cols-3 gap-1.5 mt-1.5">
              {HORIZONS.map((h) => (
                <button key={h.days} onClick={() => setHorizonDays(h.days)} className="py-1.5 rounded-lg text-[11px] font-bold"
                  style={horizonDays === h.days ? { background: "var(--accent)", color: "#fff" } : { background: "rgba(255,255,255,0.04)", color: "var(--text-muted)" }}>{h.label}</button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="stat-label" htmlFor="capusd">Capital USD</label>
              <input id="capusd" inputMode="decimal" value={capUsd} onChange={(e) => setCapUsd(e.target.value.replace(/[^\d.]/g, ""))} className="w-full mono mt-1.5" style={inputStyle} />
            </div>
            <div>
              <label className="stat-label" htmlFor="capils">Capital ILS</label>
              <input id="capils" inputMode="decimal" value={capIls} onChange={(e) => setCapIls(e.target.value.replace(/[^\d.]/g, ""))} className="w-full mono mt-1.5" style={inputStyle} />
            </div>
          </div>
        </div>
        <div className="flex items-center gap-3 mt-5 flex-wrap">
          <button onClick={optimize} disabled={!!busy} className="btn-primary flex items-center gap-2" data-testid="optimize-btn" style={busy ? { opacity: 0.6 } : undefined}>
            {busy === "optimize" ? <><Spinner /> Working… {elapsed}s</> : "Find optimal portfolio"}
          </button>
          {busy === "optimize" && <span className="text-[11px]" style={muted}>Backtesting every strategy across risk levels, then running the review committee. This can take a minute or two.</span>}
        </div>
      </Section>

      <ErrorBox error={error} onRetry={load} />
      {notice && <Note>{notice}</Note>}

      {loading ? <div className="card flex items-center gap-2 text-xs" style={muted}><Spinner /> Loading…</div> : !target ? (
        <Section title="No proposal yet"><Empty>Press “Find optimal portfolio”, or wait for the daily cycle. A proposal needs price history in the database (see Settings → Data health).</Empty></Section>
      ) : (
        <>
          {/* Proposal header */}
          <Section
            title={`2 · Proposal #${target.id} — ${ex?.strategy?.name ?? target.strategyKey ?? "strategy"}`}
            subtitle={<>Created {dateTime(target.createdAt)} · risk {target.riskLevel}/10 · horizon {horizonLabel(target.horizonDays)} · capital {usd(target.capitalUsd)}{ex?.capital?.fx ? ` (USD/ILS ${num(ex.capital.fx, 3)})` : ""}</>}
            right={<div className="flex items-center gap-2 flex-wrap">
              <Badge tone={target.status === "active" ? "green" : "neutral"}>{String(target.status ?? "proposed")}</Badge>
              <Badge tone="accent">{String(ex?.strategy?.family ?? "—")}</Badge>
              <Badge>{ex?.strategy?.origin === "llm" ? "LLM-proposed" : ex?.strategy?.origin === "builtin" ? "built-in" : "parameter grid"}</Badge>
            </div>}>
            <p className="text-xs leading-relaxed" style={{ color: "var(--text-secondary)" }}>
              Chosen out of <b>{num(ex?.selection?.combinationsTested, 0)}</b> strategy × risk-level combinations ({num(ex?.selection?.strategiesTested, 0)} strategies), using only the past and present segments. The held-out “future” segment below was never used to choose it.
              {typeof ex?.strategy?.trust === "number" ? <> Current learned trust weight: <span className="mono">{num(ex.strategy.trust)}</span>.</> : null}
            </p>
            {ex?.strategy?.rationale && <p className="text-xs mt-2 leading-relaxed" style={muted}>Rationale: {ex.strategy.rationale}</p>}
            {ex?.capital?.note && <div className="mt-3"><Note tone="warn">{ex.capital.note}</Note></div>}
            {arr<string>(ex?.warnings).length > 0 && <div className="mt-3"><Note tone="warn">{arr<string>(ex.warnings).join(" · ")}</Note></div>}
            <div className="flex items-center gap-2 mt-4 flex-wrap">
              <button onClick={approve} disabled={!!busy || target.status === "active"} className="btn-primary" style={busy || target.status === "active" ? { opacity: 0.5 } : undefined}>
                {busy === "approve" ? "Saving…" : target.status === "active" ? "This is your active target" : "Approve as my target"}
              </button>
              <button onClick={plan} disabled={!!busy} className="btn-outline" style={busy ? { opacity: 0.5 } : undefined}>{busy === "plan" ? "Creating…" : "Create order plan for review"}</button>
              <span className="text-[11px]" style={muted}>Neither button sends anything to a broker.</span>
            </div>
          </Section>

          {/* Expected performance */}
          <Section title="3 · Expected performance (walk-forward backtest, after trading costs)" subtitle="Past and present were used to pick the strategy. Future is the honest out-of-sample check.">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <MetricsColumn title="Past (train)" sub="used to fit" m={target?.metrics?.train} />
              <MetricsColumn title="Present (validation)" sub="used to choose" m={target?.metrics?.validation} />
              <MetricsColumn title="Future (held-out test)" sub="never used for selection" m={target?.metrics?.test} highlight />
            </div>
            <div className="mt-5 rounded-xl p-4" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid var(--border)" }}>
              <p className="text-xs font-bold mb-3">Range of outcomes over {horizonLabel(f?.horizonDays ?? target.horizonDays)}</p>
              {typeof f?.p50 === "number" ? (
                <>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                    <Stat label="Weak case (1 in 10)" value={pct(f.p10, 1, true)} color={signColor(f.p10)} />
                    <Stat label="Typical (median)" value={pct(f.p50, 1, true)} color={signColor(f.p50)} />
                    <Stat label="Strong case (1 in 10)" value={pct(f.p90, 1, true)} color={signColor(f.p90)} />
                    <Stat label="Chance of a loss" value={pct(f.probLoss, 0)} hint={`${num(f.windows, 0)} historical windows`} />
                  </div>
                  <p className="text-[11px] mt-3 leading-relaxed" style={muted}>
                    These are the returns this strategy actually produced over every {horizonLabel(f.horizonDays)} window in the backtest period (worst {pct(f.worst, 1, true)}, best {pct(f.best, 1, true)}). They describe history, not a promise — the future can fall outside this range, and the best of many backtests is optimistic.
                  </p>
                </>
              ) : <p className="text-xs" style={muted}>Not enough history to measure a {horizonLabel(target.horizonDays)} outcome range for this period.</p>}
            </div>
            <div className="mt-5 space-y-5">
              <RobustnessBlock r={ex?.robustness} method={ex?.selection?.method} />
              <InvestorBlock v={ex?.investor} preTaxCagr={target?.metrics?.full?.cagr} />
            </div>
          </Section>

          {/* Holdings */}
          <Section title="4 · Holdings" subtitle="“Base” is the strategy's raw weight; “Final” includes the sentiment tilt and committee adjustments. Amounts are USD-equivalent at the latest stored close.">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div style={{ height: 260 }}>
                {pie.length ? (
                  <ResponsiveContainer>
                    <PieChart>
                      <Pie data={pie} dataKey="value" nameKey="name" innerRadius={55} outerRadius={100} paddingAngle={1} isAnimationActive={false}>
                        {pie.map((_, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} stroke="none" />)}
                      </Pie>
                      <Tooltip contentStyle={tooltipStyle} formatter={(v) => `${v}%`} />
                    </PieChart>
                  </ResponsiveContainer>
                ) : <Empty>No holdings.</Empty>}
              </div>
              <div className="lg:col-span-2">
                <Table>
                  <thead><tr style={rowBorder}><Th>Symbol</Th><Th>Name</Th><Th>Mkt</Th><Th>Class</Th><Th right>Base</Th><Th right>Final</Th><Th right>Δ</Th><Th right>Amount</Th><Th right>Shares</Th><Th right>Price date</Th></tr></thead>
                  <tbody data-testid="holdings-body">
                    {holdings.map((h, i) => {
                      const d = (h.weight ?? 0) - (h.baseWeight ?? 0);
                      return (
                        <tr key={h.symbol} style={rowBorder} data-symbol={h.symbol} data-weight={h.weight}>
                          <Td mono color="var(--text)"><span className="inline-block w-2 h-2 rounded-full mr-2" style={{ background: PALETTE[i % PALETTE.length] }} />{h.symbol}</Td>
                          <Td>{h.name}</Td><Td>{h.market ?? "—"}</Td><Td>{h.kind ?? ""}{h.assetClass ? ` / ${h.assetClass}` : ""}</Td>
                          <Td right mono>{pct(h.baseWeight)}</Td><Td right mono color="var(--text)">{pct(h.weight)}</Td>
                          <Td right mono color={Math.abs(d) < 0.0005 ? "var(--text-muted)" : signColor(d)}>{Math.abs(d) < 0.0005 ? "—" : `${d > 0 ? "+" : ""}${(d * 100).toFixed(1)}pp`}</Td>
                          <Td right mono>{usd(h.usd)}</Td><Td right mono>{num(h.shares, 2)}</Td><Td right mono>{dateStr(h.priceDate)}</Td>
                        </tr>
                      );
                    })}
                  </tbody>
                </Table>
                {!holdings.length && <Empty>No holdings in this proposal.</Empty>}
              </div>
            </div>
          </Section>

          {/* Why */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Section title="5 · Why — news and social sentiment" subtitle={<>Tilt strength <span className="mono">{num(tilt?.strength)}</span> (0 = ignore sentiment, 1 = full). Each asset can move at most ±5pp and the share outside bonds stays the same.</>}>
              {shifts.length ? (
                <div className="flex flex-wrap gap-1.5 mb-3">
                  {shifts.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).map(([s, v]) => <Badge key={s} tone={v > 0 ? "green" : "red"}>{s} {v > 0 ? "+" : ""}{(v * 100).toFixed(1)}pp</Badge>)}
                </div>
              ) : <p className="text-xs mb-3" style={muted}>Sentiment did not change any weight in this proposal.</p>}
              {arr<any>(tilt?.views).length ? (
                <div className="space-y-2">
                  {arr<any>(tilt.views).map((v) => (
                    <div key={v.symbol} className="text-xs flex items-start gap-2">
                      <span className="mono font-semibold w-16 shrink-0" style={{ color: "var(--text)" }}>{v.symbol}</span>
                      <span className="mono w-12 shrink-0" style={{ color: signColor(v.view) }}>{typeof v.view === "number" ? (v.view > 0 ? "+" : "") + v.view.toFixed(2) : "—"}</span>
                      <span style={muted}>{num(v.items, 0)} items{v.headline ? <> · {v.url ? <a href={v.url} target="_blank" rel="noreferrer" className="underline">{String(v.headline).slice(0, 110)}</a> : String(v.headline).slice(0, 110)}</> : null}</span>
                    </div>
                  ))}
                </div>
              ) : <Empty>No sentiment views for the held assets yet. See Research → Signals.</Empty>}
            </Section>

            <Section title="6 · Why — review committee" subtitle="Independent LLM reviewers score the proposal and may suggest small changes (±5pp per asset, 15pp in total, never past your risk cap).">
              {committee?.status === "reviewed" ? (
                <div className="flex items-center gap-3 mb-3 flex-wrap">
                  <Stat label="Consensus score" value={typeof committee.consensusScore === "number" ? `${committee.consensusScore.toFixed(1)} / 10` : "—"} />
                  {applied.length ? <div className="flex flex-wrap gap-1.5">{applied.map(([s, v]) => <Badge key={s} tone={v > 0 ? "green" : "red"}>{s} {v > 0 ? "+" : ""}{(v * 100).toFixed(1)}pp</Badge>)}</div> : <span className="text-xs" style={muted}>No weight changes applied.</span>}
                </div>
              ) : (
                <Note tone="warn">
                  {committee?.status === "skipped" ? "The committee review was skipped for this proposal."
                    : arr<any>(committee?.members).some((m) => m?.error) ? "The committee could not review this proposal — every reviewer returned an error (details below)."
                    : "The committee is unavailable: no LLM provider key is configured on the backend (see Settings → Keys to add in Railway). The proposal is the unreviewed model output."}
                </Note>
              )}
              <div className="space-y-3 mt-3">
                {reviews.map((r, i) => (
                  <div key={i} className="rounded-lg p-3" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid var(--border)" }}>
                    <div className="flex items-center gap-2 flex-wrap mb-1.5">
                      <span className="text-xs font-bold capitalize">{r.provider}</span>
                      <span className="text-[10px] mono" style={muted}>{r.model}</span>
                      <Badge tone={r.verdict === "approve" ? "green" : r.verdict === "reject" || String(r.verdict).startsWith("error") ? "red" : "yellow"}>{String(r.verdict ?? "—").slice(0, 80)}</Badge>
                      {typeof r.score === "number" && <span className="mono text-xs">{r.score.toFixed(1)}/10</span>}
                    </div>
                    {r.reasoning && <p className="text-xs leading-relaxed" style={{ color: "var(--text-secondary)" }}>{r.reasoning}</p>}
                    {arr<string>(r.concerns).length > 0 && <ul className="list-disc pl-4 mt-2 text-xs space-y-0.5" style={muted}>{arr<string>(r.concerns).map((c, k) => <li key={k}>{String(c)}</li>)}</ul>}
                    {arr<any>(r.adjustments).length > 0 && <div className="flex flex-wrap gap-1.5 mt-2">{arr<any>(r.adjustments).map((a, k) => <span key={k} title={a?.reason ?? ""}><Badge>{a?.symbol} {typeof a?.delta === "number" ? `${a.delta > 0 ? "+" : ""}${(a.delta * 100).toFixed(1)}pp` : ""}</Badge></span>)}</div>}
                  </div>
                ))}
              </div>
            </Section>
          </div>

          <Section title="7 · Runners-up" subtitle="The next-best strategies at this risk level. The learning loop tracks them too and shifts trust toward whichever does better in reality.">
            {arr<any>(ex?.runnersUp).length ? (
              <Table>
                <thead><tr style={rowBorder}><Th>Strategy</Th><Th right>Selection score</Th><Th right>Held-out annual return</Th></tr></thead>
                <tbody>
                  <tr style={rowBorder}><Td color="var(--accent-light)">★ {ex?.strategy?.name}</Td><Td right mono>{num(ex?.strategy?.score)}</Td><Td right mono>{pct(target?.metrics?.test?.cagr)}</Td></tr>
                  {arr<any>(ex.runnersUp).map((r) => <tr key={r.key} style={rowBorder}><Td>{r.name}</Td><Td right mono>{num(r.score)}</Td><Td right mono>{pct(r.testCagr)}</Td></tr>)}
                </tbody>
              </Table>
            ) : <Empty>No runners-up recorded.</Empty>}
          </Section>
        </>
      )}

      {/* Paper portfolio */}
      <Section title="Paper portfolio (simulation)" subtitle="A simulated account that automatically follows each new proposal at stored closing prices, so the engine can learn from real outcomes without risking money.">
        {paper?.state ? (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <Stat label="Net asset value" value={usd(paper.state.nav)} />
                <Stat label="Cash" value={usd(paper.state.cash)} />
              </div>
              <p className="text-[11px]" style={muted}>Started {dateTime(paper.state.startedAt)} · {positions.length} positions</p>
              {navSeries.length > 1 ? <EquityChart height={170} series={[{ name: "Paper NAV", color: "#7c5cfc", points: navSeries }]} /> : <p className="text-[11px]" style={muted}>The NAV chart appears after the account has been marked on at least two days.</p>}
            </div>
            <div className="lg:col-span-2">
              <Table>
                <thead><tr style={rowBorder}><Th>Symbol</Th><Th right>Shares</Th><Th right>Price</Th><Th right>Value</Th><Th right>Weight</Th><Th right>Target</Th><Th right>Drift</Th></tr></thead>
                <tbody>
                  {positions.map((p) => {
                    const tw = targetWeights[p.symbol], drift = typeof p.weight === "number" && typeof tw === "number" ? p.weight - tw : null;
                    return <tr key={p.symbol} style={rowBorder}><Td mono color="var(--text)">{p.symbol}</Td><Td right mono>{num(p.shares, 2)}</Td><Td right mono>{usd(p.price, 2)}</Td><Td right mono>{usd(p.value)}</Td><Td right mono>{pct(p.weight)}</Td><Td right mono>{pct(tw)}</Td><Td right mono color={signColor(drift)}>{drift == null ? "—" : `${drift > 0 ? "+" : ""}${(drift * 100).toFixed(1)}pp`}</Td></tr>;
                  })}
                </tbody>
              </Table>
              {!positions.length && <Empty>No positions.</Empty>}
            </div>
          </div>
        ) : <Empty>The paper account opens when the first daily cycle runs (Learning → Run full cycle now).</Empty>}
      </Section>

      <Section title="Proposal history">
        {history.length ? (
          <Table>
            <thead><tr style={rowBorder}><Th>#</Th><Th>Created</Th><Th>Strategy</Th><Th right>Risk</Th><Th right>Horizon</Th><Th right>Held-out return</Th><Th right>Committee</Th><Th>Status</Th></tr></thead>
            <tbody>
              {history.map((t) => (
                <tr key={t.id} style={rowBorder}>
                  <Td mono>{t.id}</Td><Td>{dateTime(t.created_at)}</Td><Td color="var(--text)">{t.strategy_name ?? t.strategy_key}</Td>
                  <Td right mono>{t.risk_level}</Td><Td right mono>{horizonLabel(t.horizon_days)}</Td><Td right mono>{pct(t.test_cagr)}</Td>
                  <Td right mono>{t.committee_score != null && !isNaN(Number(t.committee_score)) ? Number(t.committee_score).toFixed(1) : "—"}</Td>
                  <Td><Badge tone={t.status === "active" ? "green" : "neutral"}>{t.status}</Badge></Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : <Empty>No proposals yet.</Empty>}
      </Section>
    </div>
  );
}
