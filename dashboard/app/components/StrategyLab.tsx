"use client";

import { useCallback, useEffect, useState } from "react";
import { CartesianGrid, LabelList, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api, arr, dateStr, dateTime, errMsg, HORIZONS, horizonLabel, num, pct } from "@/lib/engine";
import { Badge, Empty, EquityChart, ErrorBox, inputStyle, InvestorBlock, muted, Note, RobustnessBlock, VerdictBadge, rowBorder, Section, signColor, Spinner, Stat, Table, Td, Th, tooltipStyle, WeightsBars } from "./ui";

const SEG_LABEL: Record<string, string> = { train: "Past (train)", validation: "Present (validation)", test: "Future (held-out test)" };
const yearsAgo = (y: number) => new Date(Date.now() - y * 365.25 * 86400000).toISOString().slice(0, 10);

function useTimer(active: boolean) {
  const [s, setS] = useState(0);
  useEffect(() => {
    if (!active) return;
    setS(0);
    const t = setInterval(() => setS((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, [active]);
  return s;
}

function Sweep() {
  const [result, setResult] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [start, setStart] = useState(yearsAgo(10));
  const [end, setEnd] = useState("");
  const [horizonDays, setHorizonDays] = useState(365);
  const [selected, setSelected] = useState<number | null>(null);
  const secs = useTimer(running);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const r = await api("scenarios/latest");
      if (r && !r.empty) { setResult(r); if (typeof r.horizonDays === "number") setHorizonDays(r.horizonDays); if (r.period?.requestedStart) setStart(dateStr(r.period.requestedStart)); }
    } catch (e) { setError(errMsg(e)); }
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  const run = async () => {
    setRunning(true); setError(null);
    try { setResult(await api("scenarios/run", { body: { start, ...(end ? { end } : {}), horizonDays } })); setSelected(null); }
    catch (e) { setError(errMsg(e)); }
    setRunning(false);
  };

  const levels = arr<any>(result?.levels);
  const segments = arr<any>(result?.segments);
  const bench = result?.benchmark;
  const frontier = levels.filter((l) => typeof l?.best?.metrics?.test?.vol === "number" && typeof l?.best?.metrics?.test?.cagr === "number")
    .map((l) => ({ level: l.riskLevel, vol: Math.round(l.best.metrics.test.vol * 1000) / 10, cagr: Math.round(l.best.metrics.test.cagr * 1000) / 10, name: l.best.name }));
  const sel = levels.find((l) => l.riskLevel === selected) ?? null;

  return (
    <Section title="Scenario sweep — every strategy × every risk level"
      subtitle="Each combination is backtested walk-forward over the period you choose, after trading costs. The period is split in time: the past fits, the present chooses, the future is held out as the honest estimate.">
      <div className="flex items-end gap-3 flex-wrap mb-4">
        <div><label className="stat-label" htmlFor="sw-start">Start date</label><br /><input id="sw-start" type="date" value={start} onChange={(e) => setStart(e.target.value)} style={inputStyle} className="mono mt-1" /></div>
        <div><label className="stat-label" htmlFor="sw-end">End date (optional)</label><br /><input id="sw-end" type="date" value={end} onChange={(e) => setEnd(e.target.value)} style={inputStyle} className="mono mt-1" /></div>
        <div>
          <label className="stat-label">Horizon</label>
          <div className="flex gap-1 mt-1">{HORIZONS.map((h) => <button key={h.days} onClick={() => setHorizonDays(h.days)} className="px-2.5 py-1.5 rounded-lg text-[12px] font-bold"
            style={horizonDays === h.days ? { background: "var(--accent)", color: "#fff" } : { background: "rgba(255,255,255,0.04)", color: "var(--text-muted)" }}>{h.label}</button>)}</div>
        </div>
        <button onClick={run} disabled={running} className="btn-primary flex items-center gap-2" data-testid="sweep-btn" style={running ? { opacity: 0.6 } : undefined}>{running ? <><Spinner /> Running… {secs}s</> : "Run sweep"}</button>
      </div>
      {running && <Note>Backtesting the whole strategy pool at ten risk levels. This usually takes 30–90 seconds; keep this tab open.</Note>}
      <ErrorBox error={error} />

      {loading ? <div className="text-xs flex items-center gap-2" style={muted}><Spinner /> Loading latest sweep…</div> : !result ? <Empty>No sweep has been run yet. Choose a period and press “Run sweep”.</Empty> : (
        <div className="space-y-5 mt-4">
          <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
            <Stat label="Strategies tested" value={num(result.strategiesTested, 0)} />
            <Stat label="Combinations" value={num(result.combinationsTested, 0)} />
            <Stat label="Period" value={<span className="text-xs">{dateStr(result.period?.start)} → {dateStr(result.period?.end)}</span>} hint={`${num(result.period?.sessions, 0)} trading days`} />
            <Stat label="Assets with data" value={num(result.universe?.symbols, 0)} hint={arr(result.universe?.missing).length ? `missing: ${arr<string>(result.universe.missing).join(", ")}` : undefined} />
            <Stat label="Trading cost" value={`${num(result.costBps, 0)} bps`} hint={result.finishedAt ? `run ${dateTime(result.finishedAt)}` : undefined} />
          </div>
          <div className="flex gap-2 flex-wrap">
            {segments.map((s) => <Badge key={s.name} tone={s.name === "test" ? "accent" : "neutral"}>{SEG_LABEL[s.name] ?? s.name}: {dateStr(s.start)} → {dateStr(s.end)}</Badge>)}
          </div>
          {arr<string>(result.warnings).length > 0 && <Note tone="warn">{arr<string>(result.warnings).join(" · ")}</Note>}

          <Table>
            <thead><tr style={rowBorder}>
              <Th>Risk</Th><Th>Best strategy</Th><Th right>Future return/yr</Th><Th right>Future max DD</Th><Th right>Future Sharpe</Th><Th right>Present return/yr</Th><Th right>After tax/yr</Th><Th>Luck check</Th>
              <Th right>{horizonLabel(result.horizonDays)} weak</Th><Th right>{horizonLabel(result.horizonDays)} typical</Th><Th right>{horizonLabel(result.horizonDays)} strong</Th><Th right>Chance of loss</Th>
            </tr></thead>
            <tbody>
              {levels.map((l) => {
                const t = l?.best?.metrics?.test, v = l?.best?.metrics?.validation, f = l?.forecast;
                return (
                  <tr key={l.riskLevel} style={{ ...rowBorder, cursor: "pointer", background: selected === l.riskLevel ? "rgba(124,92,252,0.08)" : undefined }} onClick={() => setSelected(selected === l.riskLevel ? null : l.riskLevel)} data-testid={`level-${l.riskLevel}`}>
                    <Td mono color="var(--accent-light)">{l.riskLevel}</Td><Td color="var(--text)">{l?.best?.name ?? "—"}</Td>
                    <Td right mono color={signColor(t?.cagr)}>{pct(t?.cagr)}</Td><Td right mono color="var(--red)">{pct(t?.maxDrawdown)}</Td><Td right mono>{num(t?.sharpe)}</Td>
                    <Td right mono color={signColor(v?.cagr)}>{pct(v?.cagr)}</Td>
                    <Td right mono color={signColor(l?.investor?.afterTaxCagr)}>{pct(l?.investor?.afterTaxCagr)}</Td><Td><VerdictBadge r={l?.robustness} /></Td>
                    <Td right mono color={signColor(f?.p10)}>{pct(f?.p10, 1, true)}</Td><Td right mono color={signColor(f?.p50)}>{pct(f?.p50, 1, true)}</Td><Td right mono color={signColor(f?.p90)}>{pct(f?.p90, 1, true)}</Td><Td right mono>{pct(f?.probLoss, 0)}</Td>
                  </tr>
                );
              })}
              {bench?.metrics && (
                <tr style={rowBorder}>
                  <Td mono>—</Td><Td>Benchmark: {bench.symbol} buy &amp; hold (whole period)</Td>
                  <Td right mono color={signColor(bench.metrics.cagr)}>{pct(bench.metrics.cagr)}</Td><Td right mono color="var(--red)">{pct(bench.metrics.maxDrawdown)}</Td><Td right mono>{num(bench.metrics.sharpe)}</Td>
                  <Td right>—</Td><Td right>—</Td><Td>—</Td><Td right>—</Td><Td right>—</Td><Td right>—</Td><Td right>—</Td>
                </tr>
              )}
            </tbody>
          </Table>
          <p className="text-[12px]" style={muted}>Click a risk level for its weights, runners-up and equity curve. “Weak / typical / strong” are the 10th / 50th / 90th percentile of historical {horizonLabel(result.horizonDays)} returns.</p>

          {sel && (
            <div className="rounded-xl p-4 space-y-4" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid var(--border)" }}>
              <p className="text-sm font-semibold">Risk level {sel.riskLevel} — {sel.best?.name}</p>
              <EquityChart series={[
                { name: sel.best?.name ?? "Strategy", color: "#7c5cfc", points: arr(sel.equity) },
                ...(bench ? [{ name: `${bench.symbol} buy & hold`, color: "#64748b", points: arr<any>(bench.equity) }] : []),
              ]} />
              <RobustnessBlock r={sel.robustness} method={sel.method} />
              <InvestorBlock v={sel.investor} preTaxCagr={sel.best?.metrics?.full?.cagr} />
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div><p className="stat-label mb-2">Weights if rebalanced today</p><WeightsBars weights={sel.weights} /></div>
                <div>
                  <p className="stat-label mb-2">Runners-up</p>
                  <Table>
                    <thead><tr style={rowBorder}><Th>Strategy</Th><Th right>Score</Th><Th right>Future return/yr</Th><Th right>Future max DD</Th></tr></thead>
                    <tbody>{arr<any>(sel.runnersUp).map((r) => <tr key={r.key} style={rowBorder}><Td>{r.name}</Td><Td right mono>{num(r.score)}</Td><Td right mono>{pct(r?.metrics?.test?.cagr)}</Td><Td right mono>{pct(r?.metrics?.test?.maxDrawdown)}</Td></tr>)}</tbody>
                  </Table>
                </div>
              </div>
            </div>
          )}

          <div>
            <p className="stat-label mb-2">Risk / return frontier on the held-out future segment (labels = risk level)</p>
            {frontier.length > 1 ? (
              <div style={{ width: "100%", height: 260 }}>
                <ResponsiveContainer>
                  <LineChart data={[...frontier].sort((a, b) => a.vol - b.vol)} margin={{ top: 16, right: 20, left: 0, bottom: 16 }}>
                    <CartesianGrid stroke="rgba(255,255,255,0.05)" />
                    <XAxis type="number" dataKey="vol" domain={["auto", "auto"]} tick={{ fontSize: 10, fill: "#8b8fa3" }} label={{ value: "Volatility % / yr", position: "insideBottom", offset: -8, fontSize: 10, fill: "#8b8fa3" }} />
                    <YAxis type="number" dataKey="cagr" domain={["auto", "auto"]} tick={{ fontSize: 10, fill: "#8b8fa3" }} width={44} label={{ value: "Return % / yr", angle: -90, position: "insideLeft", fontSize: 10, fill: "#8b8fa3" }} />
                    <Tooltip contentStyle={tooltipStyle} formatter={(v, n) => [`${v}%`, n === "cagr" ? "Return / yr" : String(n)]} labelFormatter={(v) => `Volatility ${v}%`} />
                    <Line type="linear" dataKey="cagr" stroke="#7c5cfc" strokeWidth={0} dot={{ r: 5, fill: "#7c5cfc", stroke: "none" }} activeDot={{ r: 6 }} isAnimationActive={false}>
                      <LabelList dataKey="level" position="top" style={{ fontSize: 10, fill: "#b8b8cc" }} />
                    </Line>
                  </LineChart>
                </ResponsiveContainer>
              </div>
            ) : <Empty>Not enough held-out data to draw the frontier.</Empty>}
          </div>
        </div>
      )}
    </Section>
  );
}

function Sandbox({ strategies }: { strategies: any[] }) {
  const [key, setKey] = useState("");
  const [riskLevel, setRiskLevel] = useState(5);
  const [start, setStart] = useState(yearsAgo(8));
  const [end, setEnd] = useState("");
  const [res, setRes] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (!key && strategies.length) setKey(strategies[0].key); }, [strategies, key]);

  const run = async () => {
    setBusy(true); setError(null);
    try { setRes(await api("backtest/run", { body: { strategyKey: key, riskLevel, start, ...(end ? { end } : {}) } })); }
    catch (e) { setError(errMsg(e)); setRes(null); }
    setBusy(false);
  };
  const m = res?.metrics, f = res?.forecast;

  return (
    <Section title="Backtest sandbox" subtitle="Test one strategy at one risk level over any period. The result changes with the period — that is the point.">
      <div className="flex items-end gap-3 flex-wrap mb-4">
        <div className="min-w-[240px] flex-1">
          <label className="stat-label" htmlFor="sb-strategy">Strategy</label><br />
          <select id="sb-strategy" data-testid="sandbox-strategy" value={key} onChange={(e) => setKey(e.target.value)} style={{ ...inputStyle, width: "100%" }} className="mt-1">
            {strategies.map((s) => <option key={s.key} value={s.key} style={{ background: "#14161f" }}>{s.name}</option>)}
          </select>
        </div>
        <div><label className="stat-label" htmlFor="sb-risk">Risk level</label><br />
          <select id="sb-risk" value={riskLevel} onChange={(e) => setRiskLevel(parseInt(e.target.value, 10))} style={inputStyle} className="mt-1">{[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((l) => <option key={l} value={l} style={{ background: "#14161f" }}>{l}</option>)}</select></div>
        <div><label className="stat-label" htmlFor="sb-start">Start</label><br /><input id="sb-start" data-testid="sandbox-start" type="date" value={start} onChange={(e) => setStart(e.target.value)} style={inputStyle} className="mono mt-1" /></div>
        <div><label className="stat-label" htmlFor="sb-end">End (optional)</label><br /><input id="sb-end" type="date" value={end} onChange={(e) => setEnd(e.target.value)} style={inputStyle} className="mono mt-1" /></div>
        <button onClick={run} disabled={busy || !key} className="btn-primary flex items-center gap-2" data-testid="sandbox-run" style={busy || !key ? { opacity: 0.6 } : undefined}>{busy ? <><Spinner /> Running…</> : "Run backtest"}</button>
      </div>
      <ErrorBox error={error} />
      {!strategies.length && <Empty>No strategies loaded.</Empty>}
      {res && m && (
        <div className="space-y-4" data-testid="sandbox-result">
          <p className="text-xs" style={muted}>{res.strategy?.name} · risk {res.riskLevel} · {dateStr(res.period?.start)} → {dateStr(res.period?.end)} ({num(res.period?.sessions, 0)} trading days, {num(res.rebalances, 0)} rebalances)</p>
          <div className="grid grid-cols-2 md:grid-cols-6 gap-4">
            <Stat label="Annual return" value={pct(m.cagr)} color={signColor(m.cagr)} />
            <Stat label="Total return" value={pct(m.totalReturn)} color={signColor(m.totalReturn)} />
            <Stat label="Volatility" value={pct(m.vol)} />
            <Stat label="Sharpe" value={num(m.sharpe)} />
            <Stat label="Max drawdown" value={pct(m.maxDrawdown)} color="var(--red)" />
            <Stat label="Positive months" value={pct(m.winRateMonthly, 0)} />
          </div>
          {res.benchmark?.metrics && <p className="text-xs" style={muted}>Benchmark {res.benchmark.symbol} over the same period: {pct(res.benchmark.metrics.cagr)} / yr, max drawdown {pct(res.benchmark.metrics.maxDrawdown)}, Sharpe {num(res.benchmark.metrics.sharpe)}.</p>}
          {f && typeof f.p50 === "number" && <p className="text-xs" style={muted}>Historical {horizonLabel(f.horizonDays)} outcomes: weak {pct(f.p10, 1, true)}, typical {pct(f.p50, 1, true)}, strong {pct(f.p90, 1, true)}, chance of loss {pct(f.probLoss, 0)}.</p>}
          <EquityChart series={[
            { name: res.strategy?.name ?? "Strategy", color: "#7c5cfc", points: arr(res.equity) },
            ...(res.benchmark ? [{ name: `${res.benchmark.symbol} buy & hold`, color: "#64748b", points: arr<any>(res.benchmark.equity) }] : []),
          ]} />
          <InvestorBlock v={res.investor} preTaxCagr={m.cagr} />
          <div><p className="stat-label mb-2">Weights if rebalanced today</p><WeightsBars weights={res.currentWeights} /></div>
        </div>
      )}
    </Section>
  );
}

function Pool({ strategies, reload, error }: { strategies: any[]; reload: () => void; error: string | null }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "info" | "warn"; text: string } | null>(null);
  const propose = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await api("strategies/propose", { method: "POST", body: {} });
      const added = arr<any>(r?.added);
      if (r?.skipped) setMsg({ tone: "warn", text: `No candidates were added: ${r.skipped}` });
      else if (!added.length) setMsg({ tone: "warn", text: `The model (${r?.model ?? "unknown"}) proposed nothing new that passed validation.` });
      else setMsg({ tone: "info", text: `Added ${added.length} candidate(s) from ${r?.model ?? "the model"}: ${added.map((a) => a.name).join("; ")}. They are simulation-only and will be scored in the next sweep.` });
      reload();
    } catch (e) { setMsg({ tone: "warn", text: errMsg(e) }); }
    setBusy(false);
  };
  return (
    <Section title={`Strategy pool (${strategies.length})`} subtitle="Built-in rules, a parameter grid, and candidates proposed by the LLM from recent research. “Trust” is learned from how each strategy's forecasts compared with reality."
      right={<button onClick={propose} disabled={busy} className="btn-outline flex items-center gap-2" style={busy ? { opacity: 0.6 } : undefined}>{busy ? <><Spinner /> Asking…</> : "Ask the LLM for new candidates"}</button>}>
      <ErrorBox error={error} onRetry={reload} />
      {msg && <div className="mb-3"><Note tone={msg.tone}>{msg.text}</Note></div>}
      {strategies.length ? (
        <div style={{ maxHeight: 460, overflowY: "auto" }}>
          <Table>
            <thead><tr style={rowBorder}><Th>Name</Th><Th>Family</Th><Th>Origin</Th><Th>Status</Th><Th right>Trust</Th><Th right>Present fitness</Th><Th right>Future return/yr</Th><Th>Rationale / source</Th></tr></thead>
            <tbody>
              {strategies.map((s) => (
                <tr key={s.key} style={rowBorder} title={s.key}>
                  <Td color="var(--text)">{s.name}</Td><Td>{s.family}</Td>
                  <Td><Badge tone={s.origin === "llm" ? "accent" : "neutral"}>{s.origin}</Badge></Td>
                  <Td><Badge tone={s.status === "active" ? "green" : s.status === "candidate" ? "yellow" : "neutral"}>{s.status}</Badge></Td>
                  <Td right mono>{num(s.meta_weight)}</Td><Td right mono>{num(s.validation_fitness)}</Td><Td right mono color={signColor(s.test_cagr)}>{pct(s.test_cagr)}</Td>
                  <Td>{s.rationale || s.source_ref ? <span title={`${s.rationale ?? ""}\n${s.source_ref ?? ""}`}>{String(s.rationale ?? s.source_ref).slice(0, 90)}{String(s.rationale ?? s.source_ref).length > 90 ? "…" : ""}</span> : <span style={muted}>—</span>}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      ) : !error && <Empty>No strategies yet.</Empty>}
    </Section>
  );
}

export default function StrategyLab() {
  const [strategies, setStrategies] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try { setStrategies(arr((await api("strategies"))?.strategies)); } catch (e) { setError(errMsg(e)); }
  }, []);
  useEffect(() => { load(); }, [load]);

  return (
    <div className="space-y-6 fade-in">
      <div>
        <h2 className="text-lg font-bold">Strategy lab</h2>
        <p className="text-xs" style={muted}>Where the engine compares many portfolios and scenarios. Nothing here uses random numbers: the same inputs always give the same result.</p>
      </div>
      <Sweep />
      <Sandbox strategies={strategies} />
      <Pool strategies={strategies} reload={load} error={error} />
    </div>
  );
}
