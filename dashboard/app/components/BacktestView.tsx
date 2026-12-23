"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, arr, errMsg, num, pct } from "@/lib/engine";
import { EquityChart, ErrorBox, inputStyle, muted, PALETTE, signColor, Spinner, Stat } from "./ui";
import { Periods } from "./PortfoliosView";
import { ForwardTable, fromProfile, SearchControls, START, toBody, type Search } from "./SearchControls";

/** Choose a strategy on the past only and see how it did afterwards; or replay a saved portfolio. */
export default function BacktestView() {
  const [ports, setPorts] = useState<any[]>([]), [strats, setStrats] = useState<any[]>([]), [pick, setPick] = useState("auto"), [years, setYears] = useState(3), [s, setS] = useState<Search>(START), [range, setRange] = useState({ min: 2018, max: new Date().getFullYear() - 1 });
  const [res, setRes] = useState<any>(null), [job, setJob] = useState<any>(null), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const poll = useCallback(async () => {
    try {
      const { job: j } = await api("backtest/forward/status"); setJob(j);
      if (j?.state === "failed") setErr(j.error); if (j?.state === "done") setRes({ fwd: j.result });
      if (j?.state !== "running") return;
    } catch (e) { setErr(errMsg(e)); }
    timer.current = setTimeout(poll, 1500);
  }, []);
  useEffect(() => {
    api("portfolios").then((d) => setPorts(arr(d?.portfolios))).catch((e) => setErr(errMsg(e)));
    api("strategies").then((d) => setStrats(arr(d?.strategies ?? d).filter((x: any) => x.key && x.status !== "retired" && x.origin !== "ensemble"))).catch((e) => setErr(errMsg(e)));
    api("profile").then((d) => { setS(fromProfile(d.profile)); if (d.learnYears) setRange(d.learnYears); }).catch(() => {});
    poll();
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [poll]);
  const isPort = pick.startsWith("p:"), running = busy || job?.state === "running";
  const run = async (y = years) => {
    setErr(null);
    if (!isPort) {
      try { const { job: j } = await api("backtest/forward", { body: { ...toBody(s), strategyKey: pick === "auto" ? undefined : pick.slice(2) } }); setRes(null); setJob(j); if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(poll, 700); } catch (e) { setErr(errMsg(e)); }
      return;
    }
    setBusy(true);
    try {
      const d = await api(`portfolios/${pick.slice(2)}/performance?years=${y}`), b = d.backtest; if (!b) throw new Error("Not enough price history for this period.");
      setRes({ name: ports.find((p) => `p:${p.id}` === pick)?.name ?? "Portfolio", m: b.metrics, eq: b.equity, bench: b.benchmarkEquity, bm: b.benchmark });
    } catch (e) { setErr(errMsg(e)); setRes(null); }
    setBusy(false);
  };
  const f = res?.fwd, m = f ? f.unseen?.metrics : res?.m, bm = f ? f.matched?.metrics : res?.bm, year = f?.learnUntil?.slice(0, 4);
  return (
    <div className="space-y-4 fade-in">
      <h1 className="text-lg font-extrabold">Backtest</h1>
      <div className="card space-y-4">
        <select data-testid="bt-pick" aria-label="What to test" value={pick} onChange={(e) => { setPick(e.target.value); setRes(null); }} style={{ ...inputStyle, width: "100%", background: "var(--bg-subtle)" }}>
          <option value="auto">Best strategy, chosen on the past only</option>
          <optgroup label="One strategy">{strats.map((x) => <option key={x.key} value={`s:${x.key}`}>{x.name}</option>)}</optgroup><optgroup label="My portfolios">{ports.map((p) => <option key={p.id} value={`p:${p.id}`}>{p.name}</option>)}</optgroup>
        </select>
        {isPort ? <Periods value={years} onChange={(y) => { setYears(y); if (res) run(y); }} /> : <SearchControls value={s} onChange={setS} years={range} />}
        <button onClick={() => run()} disabled={running} data-testid="bt-run" className="btn-primary w-full" style={running ? { opacity: 0.6 } : undefined}>{running ? <><Spinner /> {job?.state === "running" ? job.stage : ""}</> : "Run"}</button>
        {job?.state === "running" && <div className="h-1 rounded-full" style={{ background: "rgba(255,255,255,0.06)" }}><div className="h-1 rounded-full transition-all" style={{ width: `${Math.round(job.progress * 100)}%`, background: "var(--accent)" }} /></div>}
      </div>
      <ErrorBox error={err} />
      {res && m && <div className="space-y-4" data-testid="bt-result" style={{ opacity: running ? 0.5 : 1 }}>
        {f && <div><p className="text-sm font-bold">{f.strategy.name}</p><p className="text-xs" style={muted}>{f.auto ? `Best of ${f.tested} on prices to the end of ${year}` : `Results after ${year}`} · risk {f.riskLevel}{f.rank ? ` · came ${f.rank.rank} of ${f.rank.of} afterwards` : ""}</p></div>}
        {f && <div className="card"><h3 className="text-sm font-bold mb-2">After {year}</h3><ForwardTable rows={f.forward} /></div>}
        <div className="card grid grid-cols-2 sm:grid-cols-5 gap-3"><Stat label="Return / year" value={pct(m.cagr)} color={signColor(m.cagr)} hint={bm ? `SPY/BND ${pct(bm.cagr)}` : undefined} /><Stat label="Sharpe" value={num(m.sharpe)} /><Stat label="Volatility" value={pct(m.vol)} /><Stat label="Worst drop" value={pct(m.maxDrawdown)} color="var(--red)" /><Stat label="Months up" value={pct(m.winRateMonthly, 0)} /></div>
        <div className="card"><EquityChart height={300} series={[{ name: f ? "Strategy" : res.name, color: PALETTE[0], points: arr(f ? f.unseen?.equity : res.eq) }, { name: "SPY/BND, same risk mix", color: "#64748b", points: arr(f ? f.matched?.equity : res.bench) }]} />
          <p className="text-[11px] mt-2" style={muted}>{f ? "Only companies that are in the indexes today are tested, so real results would have been lower." : "Today’s weights replayed on the past, which flatters the result: they were chosen knowing it."}</p></div>
      </div>}
    </div>
  );
}
