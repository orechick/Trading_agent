"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, arr, errMsg, HORIZONS, num, pct } from "@/lib/engine";
import { Badge, ErrorBox, inputStyle, muted, signColor, Spinner, Stat } from "./ui";
import { Sym } from "./SymbolSheet";
import { ForwardTable, fromProfile, SearchControls, START, toBody, type Search } from "./SearchControls";

export default function OptimizeView({ onOpen }: { onOpen: (id: number) => void }) {
  const [s, setS] = useState<Search>(START), [range, setRange] = useState({ min: 2018, max: new Date().getFullYear() - 1 }), [horizon, setHorizon] = useState(365), [usdCap, setUsd] = useState(""), [ils, setIls] = useState("");
  const [methods, setMethods] = useState<any[]>([]), [family, setFamily] = useState(""), [job, setJob] = useState<any>(null), [err, setErr] = useState<string | null>(null), [saving, setSaving] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const poll = useCallback(async () => {
    try { const { job: j } = await api("optimize/status"); setJob(j); if (j?.state === "failed") setErr(j.error); if (j?.state !== "running") return; } catch (e) { setErr(errMsg(e)); }
    timer.current = setTimeout(poll, 2000);
  }, []);
  useEffect(() => {
    api("methods").then((d) => setMethods(arr(d?.methods))).catch((e) => setErr(errMsg(e)));
    api("profile").then(({ profile: p, learnYears }) => { setS(fromProfile(p)); if (learnYears) setRange(learnYears); setHorizon(p.horizonDays); setUsd(String(p.capital.usd)); setIls(String(p.capital.ils)); }).catch(() => {});
    poll();
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [poll]);
  const run = async () => {
    setErr(null);
    try { const { job: j } = await api("optimize", { body: { ...toBody(s), horizonDays: horizon, capital: { usd: usdCap.trim() === "" ? undefined : Number(usdCap), ils: ils.trim() === "" ? undefined : Number(ils) }, family: family || undefined } }); setJob(j); if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(poll, 1000); }
    catch (e) { setErr(errMsg(e)); }
  };
  const track = async (a: any) => { setSaving(a.strategyKey); try { const d = await api("portfolios", { body: { name: a.name.slice(0, 60), weights: a.weights, strategyKey: a.strategyKey, riskLevel: a.riskLevel } }); onOpen(d.id); } catch (e) { setErr(errMsg(e)); } setSaving(""); };
  const busy = job?.state === "running", r = job?.state === "done" ? job.result : null;
  const cards = r ? [{ id: r.target.id, name: r.target.explain?.strategy?.name, metrics: r.target.metrics, weights: r.target.weights, score: r.target.explain?.committee?.consensusScore }, ...arr(r.alternatives)] : [];
  return (
    <div className="space-y-4 fade-in">
      <h1 className="text-lg font-extrabold">Optimize</h1>
      <div className="card space-y-4">
        <SearchControls value={s} onChange={setS} years={range} />
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <label>Horizon<select value={horizon} onChange={(e) => setHorizon(+e.target.value)} className="w-full mt-1" style={{ ...inputStyle, background: "var(--bg-subtle)" }}>{HORIZONS.map((h) => <option key={h.days} value={h.days}>{h.label}</option>)}{!HORIZONS.some((h) => h.days === horizon) && <option value={horizon}>{horizon}d</option>}</select></label>
          <label>Method<select data-testid="method" value={family} onChange={(e) => setFamily(e.target.value)} className="w-full mt-1" style={{ ...inputStyle, background: "var(--bg-subtle)" }}><option value="">Best of all</option>{methods.map((m) => <option key={m.family} value={m.family}>{m.label}{m.isNew ? " · new" : ""}</option>)}</select></label>
          <label>Dollars<input inputMode="decimal" value={usdCap} onChange={(e) => setUsd(e.target.value)} className="w-full mt-1 mono" style={inputStyle} /></label>
          <label>Shekels<input inputMode="decimal" value={ils} onChange={(e) => setIls(e.target.value)} className="w-full mt-1 mono" style={inputStyle} /></label>
        </div>
        <button onClick={run} disabled={busy} data-testid="run-optimize" className="btn-primary w-full" style={busy ? { opacity: 0.6 } : undefined}>{busy ? <><Spinner /> {job.stage}</> : "Find my portfolio"}</button>
        {busy && <div className="h-1 rounded-full" style={{ background: "rgba(255,255,255,0.06)" }}><div className="h-1 rounded-full transition-all" style={{ width: `${Math.round(job.progress * 100)}%`, background: "var(--accent)" }} /></div>}
      </div>
      <ErrorBox error={err} />
      {cards.map((c, i) => <div key={c.name} className="card" data-testid={`result-${i + 1}`}>
        <div className="flex items-center gap-3 mb-3 flex-wrap"><Badge tone={i ? "neutral" : "accent"}>#{i + 1}</Badge><span className="text-sm font-bold min-w-0">{c.name}</span>{c.score != null && <span className="text-xs" style={muted}>models {c.score}/10</span>}
          {i === 0 ? <button className="btn-primary text-xs ml-auto" onClick={() => onOpen(c.id)}>Open</button> : <button className="btn-outline text-xs ml-auto" disabled={saving === c.strategyKey} onClick={() => track(c)}>{saving === c.strategyKey ? <Spinner /> : "Track"}</button>}</div>
        <div className="grid grid-cols-4 gap-2 mb-3"><Stat label="Return / year" value={pct(c.metrics?.test?.cagr)} color={signColor(c.metrics?.test?.cagr)} /><Stat label="Sharpe" value={num(c.metrics?.test?.sharpe)} /><Stat label="Volatility" value={pct(c.metrics?.test?.vol)} /><Stat label="Worst drop" value={pct(c.metrics?.test?.maxDrawdown)} color="var(--red)" /></div>
        <div className="flex gap-x-3 gap-y-1 flex-wrap text-xs">{Object.entries(c.weights as Record<string, number>).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([s, w]) => <span key={s}><Sym s={s} /> <span style={muted}>{pct(w, 0)}</span></span>)}</div>
        {i === 0 && arr(r.target.explain?.forward).length > 0 && <details className="mt-3 text-xs" open><summary className="cursor-pointer font-semibold mb-1">On days it never saw{r.target.explain.selection?.learnUntil ? `, after ${r.target.explain.selection.learnUntil.slice(0, 4)}` : ""}</summary><ForwardTable rows={r.target.explain.forward} /></details>}
      </div>)}
      {cards.length > 0 && <p className="text-[11px]" style={muted}>Figures come from the test period, which played no part in choosing. #1 is saved already; Track saves the others.</p>}
    </div>
  );
}
