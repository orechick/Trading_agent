"use client";

import { useEffect, useState } from "react";
import { api, arr, errMsg, num, pct } from "@/lib/engine";
import { EquityChart, ErrorBox, inputStyle, InvestorBlock, muted, PALETTE, signColor, Spinner, Stat } from "./ui";
import { Periods } from "./PortfoliosView";

/** One picker for saved portfolios (fixed weights) and strategies (rules that trade every month). */
export default function BacktestView() {
  const [ports, setPorts] = useState<any[]>([]), [strats, setStrats] = useState<any[]>([]), [pick, setPick] = useState(""), [years, setYears] = useState(3), [risk, setRisk] = useState(5);
  const [res, setRes] = useState<any>(null), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api("portfolios").then((d) => { const l = arr(d?.portfolios); setPorts(l); if (l[0]) setPick((p) => p || `p:${l[0].id}`); }).catch((e) => setErr(errMsg(e)));
    api("strategies").then((d) => setStrats(arr(d?.strategies ?? d).filter((s: any) => s.key))).catch((e) => setErr(errMsg(e)));
  }, []);
  const isStrat = pick.startsWith("s:");
  const run = async (y = years) => {
    if (!pick) return; setBusy(true); setErr(null);
    try {
      if (isStrat) {
        const d = await api("backtest/run", { body: { strategyKey: pick.slice(2), riskLevel: risk, start: new Date(Date.now() - y * 365.25 * 864e5).toISOString().slice(0, 10), end: new Date().toISOString().slice(0, 10), horizonDays: 365 } });
        setRes({ name: d.strategy.name, m: d.metrics, eq: d.equity, bench: d.benchmark?.equity, bm: d.benchmark?.metrics, bname: "SPY", investor: d.investor, note: `Traded by its rules on ${d.rebalances} monthly dates, each using only earlier prices.` });
      } else {
        const d = await api(`portfolios/${pick.slice(2)}/performance?years=${y}`), b = d.backtest; if (!b) throw new Error("Not enough price history for this period.");
        setRes({ name: ports.find((p) => `p:${p.id}` === pick)?.name ?? "Portfolio", m: b.metrics, eq: b.equity, bench: b.benchmarkEquity, bm: b.benchmark, bname: "SPY/BND, same risk mix", note: "Today’s weights replayed on the past, which flatters the result: they were chosen knowing it." });
      }
    } catch (e) { setErr(errMsg(e)); setRes(null); }
    setBusy(false);
  };
  return (
    <div className="space-y-4 fade-in">
      <h1 className="text-lg font-extrabold">Backtest</h1>
      <div className="card space-y-3">
        <select data-testid="bt-pick" aria-label="What to test" value={pick} onChange={(e) => { setPick(e.target.value); setRes(null); }} style={{ ...inputStyle, width: "100%", background: "var(--bg-subtle)" }}>
          <optgroup label="My portfolios">{ports.map((p) => <option key={p.id} value={`p:${p.id}`}>{p.name}</option>)}</optgroup><optgroup label="Strategies">{strats.map((s) => <option key={s.key} value={`s:${s.key}`}>{s.name}</option>)}</optgroup>
        </select>
        <div className="flex items-center gap-4 flex-wrap"><Periods value={years} onChange={(y) => { setYears(y); if (res) run(y); }} />{isStrat && <label className="text-xs flex items-center gap-2">Risk {risk}<input type="range" min={1} max={10} value={risk} onChange={(e) => setRisk(+e.target.value)} style={{ accentColor: "var(--accent)" }} /></label>}<button onClick={() => run()} disabled={busy || !pick} data-testid="bt-run" className="btn-primary text-xs ml-auto">{busy ? <Spinner /> : "Run"}</button></div>
      </div>
      <ErrorBox error={err} />
      {res && <div className="space-y-4" data-testid="bt-result" style={{ opacity: busy ? 0.5 : 1 }}>
        <div className="card grid grid-cols-2 sm:grid-cols-5 gap-3"><Stat label="Return / year" value={pct(res.m.cagr)} color={signColor(res.m.cagr)} hint={res.bm ? `${res.bname} ${pct(res.bm.cagr)}` : undefined} /><Stat label="Sharpe" value={num(res.m.sharpe)} /><Stat label="Volatility" value={pct(res.m.vol)} /><Stat label="Worst drop" value={pct(res.m.maxDrawdown)} color="var(--red)" /><Stat label="Months up" value={pct(res.m.winRateMonthly, 0)} /></div>
        <div className="card"><EquityChart height={300} series={[{ name: res.name, color: PALETTE[0], points: arr(res.eq) }, { name: res.bname, color: "#64748b", points: arr(res.bench) }]} /><p className="text-[11px] mt-2" style={muted}>{res.note}</p></div>
        {res.investor && <InvestorBlock v={res.investor} preTaxCagr={res.m.cagr} />}
      </div>}
    </div>
  );
}
