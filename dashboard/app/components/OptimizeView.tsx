"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, arr, errMsg, HORIZONS, num, pct, plainName } from "@/lib/engine";
import { Badge, EquityChart, ErrorBox, inputStyle, muted, PALETTE, signColor, Spinner, SpyBadge, Stat } from "./ui";
import { Sym } from "./SymbolSheet";
import { ForwardTable, fromProfile, SearchControls, START, toBody, type Search } from "./SearchControls";

const Step = ({ n, children }: { n: number; children: React.ReactNode }) => <h2 className="text-sm font-semibold flex items-center gap-2"><span className="w-5 h-5 rounded-full text-[12px] flex items-center justify-center" style={{ background: "var(--accent-glow)", color: "var(--accent-light)" }}>{n}</span>{children}</h2>;

/** One flow: set the limits, see the backtest on days the choice never saw, track what you like. */
export default function OptimizeView({ onOpen }: { onOpen: (id: number) => void }) {
  const [s, setS] = useState<Search>(START), [range, setRange] = useState({ min: 2018, max: new Date().getFullYear() - 1 }), [horizon, setHorizon] = useState(365), [usdCap, setUsd] = useState(""), [ils, setIls] = useState("");
  const [methods, setMethods] = useState<any[]>([]), [strats, setStrats] = useState<any[]>([]), [pick, setPick] = useState(""), [job, setJob] = useState<any>(null), [err, setErr] = useState<string | null>(null), [saving, setSaving] = useState<number | null>(null), [kept, setKept] = useState<Record<string, number>>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const poll = useCallback(async () => {
    try { const { job: j } = await api("optimize/status"); setJob(j); if (j?.state === "failed") setErr(j.error); if (j?.state !== "running") return; } catch (e) { setErr(errMsg(e)); }
    timer.current = setTimeout(poll, 2000);
  }, []);
  useEffect(() => {
    api("methods").then((d) => setMethods(arr(d?.methods))).catch((e) => setErr(errMsg(e)));
    api("strategies").then((d) => setStrats(arr(d?.strategies ?? d).filter((x: any) => x.key && x.status !== "retired" && x.origin !== "ensemble"))).catch(() => {});
    api("profile").then(({ profile: p, learnYears }) => { setS(fromProfile(p)); if (learnYears) setRange(learnYears); setHorizon(p.horizonDays); setUsd(String(p.capital.usd)); setIls(String(p.capital.ils)); }).catch(() => {});
    poll();
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [poll]);
  const run = async () => {
    setErr(null); setKept({});
    try {
      const { job: j } = await api("optimize", { body: { ...toBody(s), horizonDays: horizon, capital: { usd: usdCap.trim() === "" ? undefined : Number(usdCap), ils: ils.trim() === "" ? undefined : Number(ils) }, family: pick.startsWith("f:") ? pick.slice(2) : undefined, strategyKey: pick.startsWith("s:") ? pick.slice(2) : undefined } });
      setJob(j); if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(poll, 1000);
    } catch (e) { setErr(errMsg(e)); }
  };
  const track = async (c: any, i: number) => {
    setSaving(i); setErr(null);
    try { const { id } = c.id ? await api(`portfolios/${c.id}/track`, { method: "POST" }) : await api("portfolios", { body: { name: plainName(c.name).slice(0, 60), weights: c.weights, strategyKey: c.strategyKey, riskLevel: c.riskLevel } }); setKept((k) => ({ ...k, [i]: id })); }
    catch (e) { setErr(errMsg(e)); }
    setSaving(null);
  };
  const busy = job?.state === "running", r = job?.state === "done" ? job.result : null, year = r?.learnUntil?.slice(0, 4);
  const cards = r ? [{ id: r.target.id, name: r.target.explain?.strategy?.name, metrics: r.target.metrics, weights: r.target.weights, score: r.target.explain?.committee?.consensusScore, forward: arr(r.target.explain?.forward) }, ...arr(r.alternatives)] : [];
  return (
    <div className="space-y-4 fade-in">
      <h1 className="text-2xl font-semibold">Build a portfolio</h1>
      <Step n={1}>Set your limits</Step>
      <div className="card space-y-4">
        <SearchControls value={s} onChange={setS} years={range} />
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <label>Horizon<select value={horizon} onChange={(e) => setHorizon(+e.target.value)} className="w-full mt-1" style={{ ...inputStyle, background: "var(--bg-subtle)" }}>{HORIZONS.map((h) => <option key={h.days} value={h.days}>{h.label}</option>)}{!HORIZONS.some((h) => h.days === horizon) && <option value={horizon}>{horizon}d</option>}</select></label>
          <label>Strategy<select data-testid="method" value={pick} onChange={(e) => setPick(e.target.value)} className="w-full mt-1" style={{ ...inputStyle, background: "var(--bg-subtle)" }}><option value="">Best of all</option>{methods.some((m) => m.isNew) && <optgroup label="New learning models">{methods.filter((m) => m.isNew).map((m) => <option key={m.family} value={`f:${m.family}`}>{m.label}</option>)}</optgroup>}<optgroup label="Best of one method">{methods.filter((m) => !m.isNew).map((m) => <option key={m.family} value={`f:${m.family}`}>{m.label}</option>)}</optgroup><optgroup label="One strategy">{strats.map((x) => <option key={x.key} value={`s:${x.key}`}>{plainName(x.name)}</option>)}</optgroup></select></label>
          <label>Dollars<input inputMode="decimal" value={usdCap} onChange={(e) => setUsd(e.target.value)} className="w-full mt-1 mono" style={inputStyle} /></label>
          <label>Shekels<input inputMode="decimal" value={ils} onChange={(e) => setIls(e.target.value)} className="w-full mt-1 mono" style={inputStyle} /></label>
        </div>
        <button onClick={run} disabled={busy} data-testid="run-optimize" className="btn-primary w-full" style={busy ? { opacity: 0.6 } : undefined}>{busy ? <><Spinner /> {plainName(job.stage)}</> : "Run backtest"}</button>
        {busy && <div className="h-1 rounded-full" style={{ background: "var(--fill)" }}><div className="h-1 rounded-full transition-all" style={{ width: `${Math.round(job.progress * 100)}%`, background: "var(--accent)" }} /></div>}
        <p className="text-[12px] text-center" style={muted}>The daily portfolio uses these settings too.</p>
      </div>
      <ErrorBox error={err} />
      {cards.length > 0 && <>
        <Step n={2}>Backtest result{year ? `, ${Number(year) + 1} to today` : ""}</Step>
        <p className="text-xs" style={muted}>{year ? `Chosen on prices to the end of ${year}, then tested on the years after.` : "Tested on a period that played no part in choosing."} {r.tested > 1 ? `${r.tested} strategies compared.` : ""}{r.rank ? ` #1 came ${r.rank.rank} of ${r.rank.of} afterwards.` : ""}</p>
      </>}
      {cards.map((c, i) => { const m = c.metrics?.test, id = kept[i] ?? (i === 0 && r.tracked ? c.id : null); return <div key={`${i}${c.name}`} className="card space-y-3" data-testid={`result-${i + 1}`}>
        <div className="flex items-center gap-3 flex-wrap"><Badge tone={i ? "neutral" : "accent"}>#{i + 1}</Badge><span className="text-sm font-semibold min-w-0">{plainName(c.name)}</span>{c.score != null && <span className="text-xs" style={muted}>models {c.score}/10</span>}<span className="sm:ml-auto"><SpyBadge testid="result-spy" ret={m?.cagr} spy={r.spy?.cagr} /></span></div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2"><Stat label="Return / year" value={pct(m?.cagr)} color={signColor(m?.cagr)} hint={i === 0 && r.matched?.metrics ? `SPY/BND ${pct(r.matched.metrics.cagr)}` : undefined} /><Stat label="Sharpe" value={num(m?.sharpe)} /><Stat label="Volatility" value={pct(m?.vol)} /><Stat label="Worst drop" value={pct(m?.maxDrawdown)} color="var(--red)" /></div>
        {i === 0 && arr(r.unseen?.equity).length > 1 && <EquityChart height={240} series={[{ name: "Strategy", color: PALETTE[0], points: arr(r.unseen.equity) }, { name: "SPY/BND, same risk mix", color: "var(--context)", points: arr(r.matched?.equity) }]} />}
        {i === 0 && c.forward.length > 0 && <details className="text-xs" open><summary className="cursor-pointer font-semibold mb-1">Average result by holding period</summary><ForwardTable rows={c.forward} /></details>}
        <div className="flex gap-x-3 gap-y-1 flex-wrap text-xs">{Object.entries(c.weights as Record<string, number>).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([x, w]) => <span key={x}><Sym s={x} /> <span style={muted}>{pct(w, 0)}</span></span>)}</div>
        {id ? <button className="btn-outline text-xs w-full" data-testid={`open-${i + 1}`} onClick={() => onOpen(id)}>Tracked ✓ Open</button> : <button className={`${i ? "btn-outline" : "btn-primary"} text-xs w-full`} data-testid={`track-${i + 1}`} disabled={saving === i} onClick={() => track(c, i)}>{saving === i ? <Spinner /> : "Track this portfolio"}</button>}
      </div>; })}
      {cards.length > 0 && <p className="text-[12px]" style={muted}>Only companies that are in the indexes today are tested, so real results would have been lower. Nothing is saved until you press Track.</p>}
    </div>
  );
}
