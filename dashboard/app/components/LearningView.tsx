"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, arr, dateStr, dateTime, errMsg, num, pct } from "@/lib/engine";
import { Badge, Empty, ErrorBox, inputStyle, muted, Note, rowBorder, Section, signColor, Spinner, Stat, Table, Td, Th } from "./ui";

function LogEntry({ e }: { e: any }) {
  const d = e?.detail ?? {};
  let title = String(e?.kind ?? "event"), body: React.ReactNode = null;
  if (e.kind === "evaluation") {
    title = `Graded ${num(d.evaluated, 0)} forecast(s) against real prices`;
    body = (
      <>
        {arr<any>(d.best).length > 0 && <p>Best: {arr<any>(d.best).map((b) => `${b.key} (${pct(b.realized, 2, true)})`).join(" · ")}</p>}
        {arr<any>(d.worst).length > 0 && <p>Worst: {arr<any>(d.worst).map((b) => `${b.key} (${pct(b.realized, 2, true)})`).join(" · ")}</p>}
        {arr<any>(d.weightChanges).length > 0 && <p>Trust changes: {arr<any>(d.weightChanges).map((w) => `${w.key} ${num(w.from)}→${num(w.to)}`).join(" · ")}</p>}
        {typeof d.tiltStrength === "number" && <p>Sentiment tilt strength now {num(d.tiltStrength)}{typeof d.tiltEdge === "number" ? ` (tilted vs untilted: ${pct(d.tiltEdge, 2, true)})` : ""}</p>}
        {typeof d.forecastBias === "number" && <p>Forecast bias (realised − predicted, smoothed): {pct(d.forecastBias, 2, true)}</p>}
      </>
    );
  } else if (e.kind === "new_strategies") {
    title = `LLM proposed ${arr(d.added).length} new candidate strateg${arr(d.added).length === 1 ? "y" : "ies"}`;
    body = <p>{d.model ? `${d.model}: ` : ""}{arr<any>(d.added).map((a) => a.name).join(" · ")}</p>;
  } else if (e.kind === "pool_review") {
    title = "Strategy pool reviewed after a sweep";
    body = <><p>Promoted to active: {arr<string>(d.promoted).join(", ") || "none"}</p><p>Retired: {arr<string>(d.retired).join(", ") || "none"}</p></>;
  } else if (e.kind === "target_approved") {
    title = `You approved proposal #${d.targetId ?? "?"} as the active target`;
  } else {
    body = <p className="mono">{JSON.stringify(d).slice(0, 300)}</p>;
  }
  return (
    <div className="flex gap-3">
      <div className="w-1.5 h-1.5 rounded-full mt-1.5 shrink-0" style={{ background: "var(--accent)" }} />
      <div className="min-w-0">
        <p className="text-xs font-semibold" style={{ color: "var(--text)" }}>{title}</p>
        <div className="text-[11px] leading-relaxed space-y-0.5" style={{ color: "var(--text-secondary)", wordBreak: "break-word" }}>{body}</div>
        <p className="text-[10px]" style={muted}>{dateTime(e.ts)}</p>
      </div>
    </div>
  );
}

function Reports() {
  const [reports, setReports] = useState<any[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { const r = arr<any>((await api("reports"))?.reports); setReports(r); setOpen((o) => o ?? r[0]?.id ?? null); } catch (e) { setError(errMsg(e)); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const generate = async () => {
    setBusy(true); setError(null);
    try { const r = await api("reports/generate", { method: "POST", body: {} }); await load(); setOpen(r?.id ?? null); } catch (e) { setError(errMsg(e)); }
    setBusy(false);
  };
  const cur = reports.find((r) => r.id === open);
  return (
    <Section title="Reports" subtitle="A plain-language digest written after every daily cycle from what is stored in the database. It is also sent to Telegram when a bot is configured."
      right={<button onClick={generate} disabled={busy} className="btn-outline flex items-center gap-2" data-testid="report-btn" style={busy ? { opacity: 0.6 } : undefined}>{busy ? <><Spinner /> Writing…</> : "Write a report now"}</button>}>
      <ErrorBox error={error} />
      {reports.length ? (
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
          <div className="space-y-1" style={{ maxHeight: 420, overflowY: "auto" }}>
            {reports.map((r) => <button key={r.id} onClick={() => setOpen(r.id)} className="block w-full text-left rounded-lg px-3 py-2 text-xs"
              style={open === r.id ? { background: "rgba(124,92,252,0.12)", color: "var(--text)" } : { color: "var(--text-muted)" }}>{dateTime(r.created_at)}<br /><span className="text-[10px]">{r.kind}</span></button>)}
          </div>
          <div className="lg:col-span-3 text-xs leading-relaxed space-y-1" data-testid="report-body" style={{ color: "var(--text-secondary)", wordBreak: "break-word" }}>
            {String(cur?.body ?? "").split("\n").map((line, i) => line.startsWith("## ")
              ? <p key={i} className="font-bold pt-2" style={{ color: "var(--text)" }}>{line.slice(3)}</p>
              : line.trim() ? <p key={i}>{line}</p> : null)}
          </div>
        </div>
      ) : <Empty>No report yet. One is written at the end of every cycle, or press “Write a report now”.</Empty>}
    </Section>
  );
}

function MlModel() {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api("ml/explain").then(setData).catch((e) => setError(errMsg(e))); }, []);
  const coef = arr<any>(data?.coefficients), rank = arr<any>(data?.ranking);
  const maxB = Math.max(1e-9, ...coef.map((c) => Math.abs(c.beta ?? 0)));
  return (
    <Section title="Machine-learned return model" subtitle="A ridge regression refitted every month on past data only. It predicts which assets will beat their peers over the next month from six price features, and competes in the sweep like any other strategy.">
      {error ? <Empty>{error}</Empty> : !data ? <div className="text-xs flex items-center gap-2" style={muted}><Spinner /> Fitting on stored history…</div> : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div>
            <p className="stat-label mb-2">What the model currently weighs ({data.strategy?.name}, as of {dateStr(data.asOf)}, {num(data.samples, 0)} samples)</p>
            <div className="space-y-2">
              {coef.map((c) => (
                <div key={c.feature} className="flex items-center gap-3 text-xs">
                  <span className="w-40 shrink-0" style={{ color: "var(--text-secondary)" }}>{c.feature}</span>
                  <div className="flex-1 h-2 rounded-full" style={{ background: "rgba(255,255,255,0.05)" }}>
                    <div className="h-2 rounded-full" style={{ width: `${(Math.abs(c.beta) / maxB) * 100}%`, background: c.beta >= 0 ? "var(--green)" : "var(--red)" }} />
                  </div>
                  <span className="mono w-14 text-right" style={{ color: signColor(c.beta) }}>{num(c.beta, 3)}</span>
                </div>
              ))}
            </div>
            <p className="text-[11px] mt-3 leading-relaxed" style={muted}>Green: a higher value has gone with beating peers the following month. Red: with lagging them. Small numbers are normal — next-month returns are mostly noise.</p>
          </div>
          <div>
            <p className="stat-label mb-2">Predicted ranking for the coming month</p>
            <Table>
              <thead><tr style={rowBorder}><Th>Top</Th><Th right>Score</Th><Th>Bottom</Th><Th right>Score</Th></tr></thead>
              <tbody>{rank.slice(0, 6).map((r, i) => { const b = rank[rank.length - 1 - i]; return (
                <tr key={r.symbol} style={rowBorder}><Td color="var(--text)">{r.symbol}</Td><Td right mono color={signColor(r.score)}>{num(r.score, 2)}</Td><Td color="var(--text)">{b?.symbol}</Td><Td right mono color={signColor(b?.score)}>{num(b?.score, 2)}</Td></tr>); })}</tbody>
            </Table>
          </div>
        </div>
      )}
    </Section>
  );
}

function stepSummary(s: any): string {
  if (!s || typeof s !== "object") return "—";
  const parts: string[] = [];
  if (s.prices) parts.push(`prices: ${s.prices.updated ?? 0} updated, ${s.prices.upToDate ?? 0} up to date, ${arr(s.prices.failed).length} failed`);
  if (s.signals) parts.push(s.signals.error ? `signals: error` : `signals: ${s.signals.stored ?? 0} new of ${s.signals.fetched ?? 0}`);
  if (s.learning) parts.push(`graded ${s.learning.evaluated ?? 0} forecasts`);
  if (s.newStrategies) parts.push(s.newStrategies.skipped ? `new strategies skipped` : `${arr(s.newStrategies.added).length} new strategies`);
  if (s.scenarios) parts.push(`${s.scenarios.combinations ?? "?"} combinations`);
  if (s.proposal) parts.push(`proposal #${s.proposal.targetId}: ${s.proposal.strategy} (committee ${s.proposal.committee})`);
  if (s.paper) parts.push(`paper: ${s.paper.trades ?? 0} trades`);
  if (s.error) parts.push(`ERROR: ${s.error}`);
  return parts.join(" · ") || "—";
}

function Console() {
  const [schema, setSchema] = useState<any>(null);
  const [query, setQuery] = useState("");
  const [res, setRes] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showSchema, setShowSchema] = useState(false);

  useEffect(() => {
    api("sql/schema").then((s) => { setSchema(s); const first = arr<any>(s?.examples)[0]; if (first?.query) setQuery((q) => q || first.query); }).catch((e) => setError(errMsg(e)));
  }, []);

  const run = async () => {
    setBusy(true); setError(null);
    try { setRes(await api("sql", { body: { query } })); } catch (e) { setError(errMsg(e)); setRes(null); }
    setBusy(false);
  };
  const cols = arr<string>(res?.columns), rows = arr<any>(res?.rows);
  const cell = (v: unknown) => (v == null ? "—" : typeof v === "object" ? JSON.stringify(v).slice(0, 120) : String(v).slice(0, 160));

  return (
    <Section title="Research console" subtitle="Ask the database directly. Read-only: one SELECT statement, 8-second limit, first 500 rows."
      right={<button onClick={() => setShowSchema((x) => !x)} className="btn-outline">{showSchema ? "Hide tables" : "Show tables"}</button>}>
      <div className="flex flex-wrap gap-1.5 mb-3">
        {arr<any>(schema?.examples).map((ex, i) => <button key={i} onClick={() => setQuery(ex.query)} className="text-[11px] px-2.5 py-1 rounded-full" style={{ background: "rgba(255,255,255,0.05)", color: "var(--text-secondary)" }} data-testid={`sql-example-${i}`}>{ex.title}</button>)}
      </div>
      {showSchema && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3 p-3 rounded-lg" style={{ background: "rgba(255,255,255,0.02)", border: "1px solid var(--border)" }}>
          {Object.entries((schema?.tables ?? {}) as Record<string, any[]>).map(([t, c]) => (
            <div key={t}><p className="text-xs font-bold mono" style={{ color: "var(--accent-light)" }}>{t}</p>{arr<any>(c).map((x) => <p key={x.column} className="text-[10px] mono" style={muted}>{x.column} <span style={{ opacity: 0.6 }}>{x.type}</span></p>)}</div>
          ))}
        </div>
      )}
      <textarea value={query} onChange={(e) => setQuery(e.target.value)} rows={4} spellCheck={false} data-testid="sql-input" className="w-full mono" style={{ ...inputStyle, resize: "vertical" }} placeholder="SELECT ..." />
      <div className="flex items-center gap-3 mt-2 mb-3">
        <button onClick={run} disabled={busy || !query.trim()} className="btn-primary flex items-center gap-2" data-testid="sql-run" style={busy || !query.trim() ? { opacity: 0.6 } : undefined}>{busy ? <><Spinner /> Running…</> : "Run query"}</button>
        {res && <span className="text-[11px]" style={muted} data-testid="sql-rowcount">{num(res.rowCount, 0)} row(s){res.truncated ? " — truncated at 500" : ""}</span>}
      </div>
      <ErrorBox error={error} />
      {res && (rows.length ? (
        <div style={{ maxHeight: 420, overflow: "auto" }}>
          <table className="w-full" data-testid="sql-result">
            <thead><tr style={rowBorder}>{cols.map((c) => <Th key={c}>{c}</Th>)}</tr></thead>
            <tbody>{rows.map((r, i) => <tr key={i} style={rowBorder}>{cols.map((c) => <Td key={c} mono>{cell(r?.[c])}</Td>)}</tr>)}</tbody>
          </table>
        </div>
      ) : <Empty>The query returned no rows.</Empty>)}
    </Section>
  );
}

export default function LearningView() {
  const [data, setData] = useState<any>(null);
  const [cycle, setCycle] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const poll = useRef<ReturnType<typeof setInterval> | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const [l, c] = await Promise.allSettled([api("learning"), api("cycle/status")]);
    if (l.status === "fulfilled") setData(l.value); else setError(errMsg(l.reason));
    if (c.status === "fulfilled") setCycle(c.value);
    setLoading(false);
    return c.status === "fulfilled" ? !!c.value?.running : false;
  }, []);

  const startPolling = useCallback(() => {
    if (poll.current) return;
    poll.current = setInterval(async () => {
      const running = await load();
      if (!running && poll.current) { clearInterval(poll.current); poll.current = null; setNote("Cycle finished. See the latest run below."); }
    }, 5000);
  }, [load]);

  useEffect(() => {
    load().then((running) => { if (running) startPolling(); });
    return () => { if (poll.current) clearInterval(poll.current); };
  }, [load, startPolling]);

  const runCycle = async () => {
    setStarting(true); setError(null); setNote(null);
    try { await api("cycle/run", { method: "POST", body: {} }); setNote("Cycle started. This page refreshes every 5 seconds until it finishes (usually 1–3 minutes)."); setCycle((c: any) => ({ ...(c ?? {}), running: true })); startPolling(); }
    catch (e) { setError(errMsg(e)); }
    setStarting(false);
  };

  const weights = arr<any>(data?.weights), graded = arr<any>(data?.graded), log = arr<any>(data?.log), runs = arr<any>(cycle?.runs);
  const maxW = Math.max(1, ...weights.map((w) => (typeof w.meta_weight === "number" ? w.meta_weight : 0)));
  const running = !!cycle?.running;

  return (
    <div className="space-y-6 fade-in">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-lg font-bold">Learning</h2>
          <p className="text-xs" style={muted}>The engine records forecasts, compares them with what really happened, and shifts trust toward the strategies that held up. All of this runs in simulation.</p>
        </div>
        <button onClick={runCycle} disabled={starting || running} className="btn-primary flex items-center gap-2" data-testid="cycle-btn" style={starting || running ? { opacity: 0.6 } : undefined}>{running ? <><Spinner /> Cycle running…</> : starting ? "Starting…" : "Run full cycle now"}</button>
      </div>
      <ErrorBox error={error} onRetry={load} />
      {note && <Note>{note}</Note>}

      <div className="card">
        <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
          <Stat label="Forecasts graded" value={num(graded.length, 0)} hint="most recent 80" />
          <Stat label="Waiting to be graded" value={num(data?.pending?.n, 0)} hint={data?.pending?.next_due ? `next due ${dateStr(data.pending.next_due)}` : "none pending"} />
          <Stat label="Sentiment tilt strength" value={num(data?.tiltStrength)} />
          <Stat label="Forecast bias" value={pct(data?.forecastBias, 2, true)} hint="realised − predicted" />
          <Stat label="Strategies tracked" value={num(weights.length, 0)} />
        </div>
      </div>

      <Reports />

      <Section title="Daily cycle runs" subtitle="Prices → signals → grade forecasts → (weekly) new strategies → sweep → proposal → committee → paper portfolio. Runs automatically on weekdays at 22:30 UTC.">
        {runs.length ? (
          <Table>
            <thead><tr style={rowBorder}><Th>#</Th><Th>Started</Th><Th>Trigger</Th><Th>Status</Th><Th>What happened</Th></tr></thead>
            <tbody>{runs.map((r) => <tr key={r.id} style={rowBorder}><Td mono>{r.id}</Td><Td>{dateTime(r.started_at)}</Td><Td>{r.trigger ?? "—"}</Td><Td><Badge tone={r.status === "done" ? "green" : r.status === "failed" ? "red" : "yellow"}>{r.status}</Badge></Td><Td>{stepSummary(r.summary)}</Td></tr>)}</tbody>
          </Table>
        ) : <Empty>{loading ? "Loading…" : "No cycle has run yet."}</Empty>}
      </Section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Section title="What the engine learned" subtitle="Most recent first.">
          {log.length ? <div className="space-y-4" style={{ maxHeight: 460, overflowY: "auto" }}>{log.map((e) => <LogEntry key={e.id} e={e} />)}</div> : <Empty>{loading ? "Loading…" : "Nothing yet. Forecasts are graded 7–30 days after they are made, depending on your horizon."}</Empty>}
        </Section>
        <Section title="Strategy trust weights" subtitle="1.00 is neutral. Strategies that beat their peers over a graded window gain trust (max 5), the others lose it (min 0.2). Trust nudges future selection.">
          {weights.length ? (
            <div className="space-y-1.5" style={{ maxHeight: 460, overflowY: "auto" }}>
              {weights.map((w) => (
                <div key={w.key} className="flex items-center gap-2 text-xs" title={w.key}>
                  <span className="flex-1 truncate" style={{ color: "var(--text-secondary)" }}>{w.name}</span>
                  {w.origin === "llm" && <Badge tone="accent">llm</Badge>}
                  <div className="w-28 h-2 rounded-full shrink-0" style={{ background: "rgba(255,255,255,0.05)" }}><div className="h-2 rounded-full" style={{ width: `${Math.min(100, ((w.meta_weight ?? 0) / maxW) * 100)}%`, background: (w.meta_weight ?? 1) >= 1 ? "var(--green)" : "var(--red)" }} /></div>
                  <span className="mono w-10 text-right">{num(w.meta_weight)}</span>
                </div>
              ))}
            </div>
          ) : <Empty>{loading ? "Loading…" : "No strategies yet."}</Empty>}
        </Section>
      </div>

      <MlModel />

      <Section title="Graded forecasts — predicted vs realised">
        {graded.length ? (
          <div style={{ maxHeight: 360, overflowY: "auto" }}>
            <Table>
              <thead><tr style={rowBorder}><Th>Strategy</Th><Th>Made</Th><Th>Due</Th><Th right>Days</Th><Th right>Predicted</Th><Th right>Realised</Th><Th right>Error</Th></tr></thead>
              <tbody>{graded.map((g, i) => {
                const err = typeof g.realized_return === "number" && typeof g.predicted_return === "number" ? g.realized_return - g.predicted_return : null;
                return <tr key={i} style={rowBorder}><Td color="var(--text)">{String(g.strategy_key).replace("#tilted", " (after tilt + committee)")}</Td><Td mono>{dateStr(g.made_on)}</Td><Td mono>{dateStr(g.due_on)}</Td><Td right mono>{g.horizon_days}</Td><Td right mono>{pct(g.predicted_return, 2, true)}</Td><Td right mono color={signColor(g.realized_return)}>{pct(g.realized_return, 2, true)}</Td><Td right mono color={signColor(err)}>{pct(err, 2, true)}</Td></tr>;
              })}</tbody>
            </Table>
          </div>
        ) : <Empty>{loading ? "Loading…" : "No forecast has come due yet."}</Empty>}
      </Section>

      <Console />
    </div>
  );
}
