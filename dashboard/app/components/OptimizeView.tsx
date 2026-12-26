"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, arr, dateTime, errMsg, HORIZONS, num, pct, plainName, usd } from "@/lib/engine";
import { Badge, EquityChart, ErrorBox, inputStyle, muted, Note, PALETTE, rowBorder, signColor, Skeleton, Spinner, SpyBadge, Stat, Table, Td, Th } from "./ui";
import { Sym } from "./SymbolSheet";
import { useSafety } from "./Safety";
import BuildRuns, { points, settingsText } from "./BuildRuns";
import { ForwardTable, fromProfile, SearchControls, START, toBody, type Search } from "./SearchControls";

/** Everything on the form. It is saved as it changes, so it survives leaving the page. */
interface Form { s: Search; horizon: number; usd: string; ils: string; pick: string }
const fromSettings = (x: any): Form => ({ s: fromProfile(x), horizon: x.horizonDays ?? 365, usd: x.capital ? String(x.capital.usd) : "", ils: x.capital ? String(x.capital.ils) : "", pick: x.pick ?? "" });
const money = (v: string) => (v.trim() === "" ? undefined : Number(v));
const bodyOf = (f: Form) => ({ ...toBody(f.s), horizonDays: f.horizon, capital: { usd: money(f.usd), ils: money(f.ils) } });
/** The part of the form the nightly run uses too, to tell whether the two differ. */
const nightlyKey = (f: Form) => JSON.stringify([f.s.riskLevel, f.s.learnUntilYear, f.s.maxStock, f.s.mix && [f.s.mix.us, f.s.mix.il, f.s.mix.world], f.horizon, Number(f.usd) || 0, Number(f.ils) || 0]);
const isForm = (x: any): x is Form => !!x && typeof x === "object" && typeof x.s?.riskLevel === "number" && typeof x.horizon === "number" && typeof x.pick === "string";

const STEPS = ["Strategy", "Backtest", "Track"] as const;
/** Where you are: finished steps are ticked, the current one is lit. */
function Steps({ at, running, go }: { at: number; running: boolean; go: (i: number) => void }) {
  return <ol className="flex items-center gap-2" data-testid="steps" aria-label="Steps">{STEPS.map((t, i) => { const done = i < at, now = i === at; return <li key={t} className="flex items-center gap-2 min-w-0" style={{ flex: i < 2 ? 1 : undefined }} aria-current={now ? "step" : undefined} data-state={done ? "done" : now ? "current" : "next"}>
    <button type="button" onClick={() => go(i)} className="flex items-center gap-2 text-xs font-semibold" style={{ color: now ? "var(--text)" : "var(--text-muted)" }}><span className="w-6 h-6 rounded-full text-[12px] flex items-center justify-center shrink-0" style={now ? { background: "var(--accent)", color: "#fff" } : done ? { background: "var(--accent-glow)", color: "var(--accent-light)" } : { background: "var(--fill)" }}>{done ? "✓" : now && running ? <Spinner /> : i + 1}</span>{t}</button>
    {i < 2 && <span className="h-px flex-1" style={{ background: done ? "var(--accent)" : "var(--border)" }} />}</li>; })}</ol>;
}
const Head = ({ n, title, children }: { n: number; title: string; children?: React.ReactNode }) => <div className="flex items-baseline gap-x-3 gap-y-1 flex-wrap"><h2 className="text-base font-semibold">{n} · {title}</h2>{children}</div>;
const span = (x: any) => (x ? `${x.start.slice(0, 4)}–${x.end.slice(2, 4)}` : "");

/** The published score: one order, and the numbers it is made of. */
function Ranking({ run, score }: { run: any; score: any }) {
  const rows = arr(run.ranking), [early, late] = arr(run.segments), trust = rows.some((x: any) => Math.abs(x.parts.trust) > 1e-6), p = (x: number) => `${Math.round(x * 100)}%`, after = run.learnUntil ? `Since ${Number(run.learnUntil.slice(0, 4)) + 1}` : "Afterwards";
  if (!score) return null;
  if (!rows.length) return <p className="text-xs" style={muted} data-testid="no-ranking">This backtest was made before scores were kept. Run it again to see the full ranking.</p>;
  return <div className="card !p-4 space-y-3" data-testid="ranking"><h3 className="text-sm font-semibold px-1">How they are ranked</h3>
    <p className="text-xs px-1" data-testid="formula"><b>Score = {p(score.early)} of {span(early)} + {p(score.late)} of {span(late)} − {p(score.uneven)} of the gap between the two</b>{trust ? " + trust earned in earlier forecasts" : ""}</p>
    <Table><thead><tr style={rowBorder}><Th>#</Th><Th>Strategy</Th><Th right>Score</Th><Th right>{span(early)}</Th><Th right>{span(late)}</Th><Th right>Gap</Th>{trust && <Th right>Trust</Th>}<Th right>{after}, a year</Th><Th right>vs SPY</Th></tr></thead>
      <tbody>{rows.map((x: any) => { const gap = x.after && run.spy ? x.after.cagr - run.spy.cagr : null; return <tr key={x.key} data-testid={`rank-${x.place}`} style={{ ...rowBorder, background: arr(run.options).some((o: any) => o.place === x.place) ? "var(--fill)" : undefined }}><Td mono>{x.place}</Td><Td color="var(--text)">{plainName(x.name)}</Td><Td right mono color="var(--text)"><b>{points(x.score)}</b></Td><Td right mono>{points(x.marks.early)}</Td><Td right mono>{points(x.marks.late)}</Td><Td right mono>{points(x.parts.uneven)}</Td>{trust && <Td right mono>{points(x.parts.trust)}</Td>}
        <Td right mono>{pct(x.after?.cagr)}</Td><Td right mono color={signColor(gap)}>{gap == null ? "—" : `${gap > 0 ? "+" : ""}${(gap * 100).toFixed(1)}`}</Td></tr>; })}</tbody></Table>
    <p className="text-[12px] px-1" style={muted}>The two right columns play no part in the order, so a lower place can show a higher return there. Ranking by them would be choosing with hindsight.</p>
    <details className="text-xs px-1"><summary className="cursor-pointer font-semibold">What a period’s mark is made of</summary><p className="mt-1 leading-relaxed" style={{ color: "var(--text-secondary)" }}>{score.marks.sharpe} × Sharpe + {score.marks.calmar} × return per worst drop + {score.marks.consistency} × 5 × share of rising months above half + {score.marks.returnPref} × risk/10 × return − {score.marks.ddPenalty} × any drop deeper than your risk level allows ({pct(run.dropLimit, 0)} at risk {run.settings.riskLevel}). Returns from single stocks are first cut by {Math.round(score.marks.stockBiasHaircut * 100)} points a year, because only companies that are still in the indexes can be tested. Shown times 100.</p></details></div>;
}

/** One flow: choose a strategy, see how it did on years the choice never saw, track what you like. */
export default function OptimizeView({ onOpen }: { onOpen: (id: number) => void }) {
  const [page, setPage] = useState<any>(null), [f, setF] = useState<Form | null>(null), [run, setRun] = useState<any>(null), [job, setJob] = useState<any>(null), [err, setErr] = useState<string | null>(null), [saving, setSaving] = useState<number | null>(null), [draft, setDraft] = useState<"" | "saving" | "saved">(""), [asking, setAsking] = useState(false);
  const [methods, setMethods] = useState<any[]>([]), [strats, setStrats] = useState<any[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null), draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null), mine = useRef(false), at = [useRef<HTMLElement>(null), useRef<HTMLElement>(null), useRef<HTMLElement>(null)];
  const { ask, toast } = useSafety();
  const go = useCallback((i: number) => at[i].current?.scrollIntoView({ behavior: "smooth", block: "start" }), []);   // eslint-disable-line react-hooks/exhaustive-deps
  const open = useCallback(async (id: number, show = true) => { try { setRun(await api(`build/${id}`)); if (show) setTimeout(() => go(1), 60); } catch (e) { setErr(errMsg(e)); } }, [go]);
  const load = useCallback(async () => { const d = await api("build"); setPage(d); return d; }, []);
  const poll = useCallback(async () => {
    try {
      const { job: j } = await api("optimize/status"); setJob(j);
      if (j?.state === "running") mine.current = true;
      else { if (mine.current && j) { mine.current = false; if (j.state === "failed") setErr(j.error); else { await load(); await open(j.result.id); } } return; }
    } catch (e) { setErr(errMsg(e)); }
    timer.current = setTimeout(poll, 2000);
  }, [load, open]);
  useEffect(() => {
    api("methods").then((d) => setMethods(arr(d?.methods))).catch(() => {});
    api("strategies").then((d) => setStrats(arr(d?.strategies ?? d).filter((x: any) => x.key && x.status !== "retired" && x.origin !== "ensemble"))).catch(() => {});
    load().then((d) => { setF(isForm(d.draft?.value) ? d.draft.value : fromSettings(d.nightly)); if (d.runs[0]) open(d.runs[0].id, false); }).catch((e) => setErr(errMsg(e)));
    poll();
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [load, open, poll]);
  const change = (p: Partial<Form>) => {
    const next = { ...f!, ...p }; setF(next); setDraft("saving"); if (draftTimer.current) clearTimeout(draftTimer.current);
    draftTimer.current = setTimeout(() => { api("build/draft", { method: "PUT", body: next }).then(() => setDraft("saved")).catch(() => setDraft("")); }, 500);
  };
  const start = async () => {
    setErr(null);
    try { const { job: j } = await api("optimize", { body: { ...bodyOf(f!), family: f!.pick.startsWith("f:") ? f!.pick.slice(2) : undefined, strategyKey: f!.pick.startsWith("s:") ? f!.pick.slice(2) : undefined } }); mine.current = true; setJob(j); if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(poll, 1000); }
    catch (e) { setErr(errMsg(e)); }
  };
  const track = async (place: number) => { setSaving(place); setErr(null); try { const { id } = await api(`build/${run.id}/track`, { body: { place } }); setRun((r: any) => ({ ...r, tracked: { ...r.tracked, [place]: id } })); await load(); } catch (e) { setErr(errMsg(e)); } setSaving(null); };
  const everyNight = async () => {
    setAsking(true); setErr(null);
    try {
      const p = await api("profile/preview", { body: bodyOf(f!) }), cost = (p.costUsd ?? 0) + (p.taxUsd ?? 0);
      const body = !p.following ? "They start with the next nightly run." : p.same ? "Your followed portfolio already fits them, so nothing is traded." : `${plainName(p.strategy)} stays, inside the new limits. ${p.turnover == null ? "" : `The next nightly run moves about ${pct(p.turnover, 0)} of the paper money, for about ${usd(cost)}${p.taxUsd >= 1 ? ` with ${usd(p.taxUsd)} tax` : ""}.`}`;
      if (await ask({ title: "Use these settings every night?", body: `${body}${f!.pick ? " The nightly run always compares all strategies." : ""}`, action: "Use every night", safe: true })) { await api("profile", { method: "PUT", body: bodyOf(f!) }); await load(); toast({ text: "The nightly run uses these settings from now on." }); }
    } catch (e) { setErr(errMsg(e)); }
    setAsking(false);
  };
  const busy = job?.state === "running", tracked = run && Object.keys(run.tracked ?? {}).length > 0, step = busy ? 1 : !run ? 0 : tracked ? 3 : 2, options = arr(run?.options), top = options[0], m = top?.metrics, year = run?.learnUntil?.slice(0, 4), differs = page && f && nightlyKey(f) !== nightlyKey(fromSettings(page.nightly));
  const select = { ...inputStyle, background: "var(--bg-subtle)" };
  return <div className="space-y-5 fade-in">
    <h1 className="text-2xl font-semibold">Build a portfolio</h1>
    <Steps at={step} running={busy} go={go} />
    <ErrorBox error={err} />
    <section ref={at[0]} className="space-y-3 scroll-mt-20" data-testid="step-1"><Head n={1} title="Strategy"><span className="text-[12px]" style={muted} data-testid="draft-state">{draft === "saving" ? "Saving…" : draft === "saved" ? "Draft saved" : "Saved as you go"}</span></Head>
      {!f ? <Skeleton rows={2} height={90} /> : <div className="card space-y-4">
        <SearchControls value={f.s} onChange={(s) => change({ s })} years={page?.learnYears ?? { min: 2018, max: new Date().getFullYear() - 1 }} />
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <label>Strategy<select data-testid="method" value={f.pick} onChange={(e) => change({ pick: e.target.value })} className="w-full mt-1" style={select}><option value="">Best of all</option>{methods.some((x) => x.isNew) && <optgroup label="New learning models">{methods.filter((x) => x.isNew).map((x) => <option key={x.family} value={`f:${x.family}`}>{x.label}</option>)}</optgroup>}<optgroup label="Best of one method">{methods.filter((x) => !x.isNew).map((x) => <option key={x.family} value={`f:${x.family}`}>{x.label}</option>)}</optgroup><optgroup label="One strategy">{strats.map((x) => <option key={x.key} value={`s:${x.key}`}>{plainName(x.name)}</option>)}</optgroup></select></label>
          <label>Horizon<select value={f.horizon} onChange={(e) => change({ horizon: +e.target.value })} className="w-full mt-1" style={select}>{HORIZONS.map((h) => <option key={h.days} value={h.days}>{h.label}</option>)}{!HORIZONS.some((h) => h.days === f.horizon) && <option value={f.horizon}>{f.horizon}d</option>}</select></label>
          <label>Dollars<input inputMode="decimal" value={f.usd} onChange={(e) => change({ usd: e.target.value })} className="w-full mt-1 mono" style={inputStyle} /></label>
          <label>Shekels<input inputMode="decimal" value={f.ils} onChange={(e) => change({ ils: e.target.value })} className="w-full mt-1 mono" style={inputStyle} /></label>
        </div>
        <button onClick={start} disabled={busy} data-testid="run-optimize" className="btn-primary w-full" style={busy ? { opacity: 0.6 } : undefined}>{busy ? <><Spinner /> {plainName(job.stage)}</> : "Run backtest"}</button>
        {busy && <div className="h-1 rounded-full" style={{ background: "var(--fill)" }}><div className="h-1 rounded-full transition-all" style={{ width: `${Math.round(job.progress * 100)}%`, background: "var(--accent)" }} /></div>}
        {busy && <p className="text-[12px]" style={muted} data-testid="wait">New limits can take up to 10 minutes. You can leave this page. The result is saved here.</p>}
        {page && <div className="flex items-center gap-x-3 gap-y-2 flex-wrap text-[12px]" style={muted} data-testid="nightly"><span>A backtest changes nothing else. Every night uses {settingsText(page.nightly)}.</span>{differs && <button className="btn-outline text-xs sm:ml-auto" data-testid="use-nightly" disabled={asking || busy} onClick={everyNight}>{asking ? <Spinner /> : "Use the settings above every night"}</button>}</div>}
      </div>}
    </section>

    <section ref={at[1]} className="space-y-3 scroll-mt-20" data-testid="step-2"><Head n={2} title="Backtest">{run && <span className="text-[12px]" style={muted} data-testid="run-info">{dateTime(run.createdAt)} · {settingsText(run.settings)} <button className="underline ml-1" data-testid="reuse" onClick={() => { change(fromSettings({ ...run.settings, capital: run.settings.capital ?? page?.nightly.capital, learnUntilYear: run.settings.learnUntilYear ?? undefined })); go(0); }}>Use these settings again</button></span>}</Head>
      {!run ? <div className="card text-xs text-center !py-8" style={muted}>{busy ? "Working on it." : "Run the backtest to see how the strategy did on years it never saw."}</div> : <>
        <p className="text-xs" style={muted}>{year ? `Chosen on prices to the end of ${year}, then tested on the years after.` : "Tested on a period that played no part in choosing."}{run.tested > 1 ? ` ${run.tested} strategies compared.` : ""}{run.rank && run.rank.of > 2 ? ` By Sharpe in the tested years the pick came ${run.rank.rank} of ${run.rank.of}.` : ""}</p>
        {run.robustness?.verdict === "fragile" && <Note tone="warn">The gap between the best strategies is small, so the first place may be luck.</Note>}
        <div className="card space-y-3" data-testid="top-result"><div className="flex items-center gap-3 flex-wrap"><Badge tone="accent">#{top.place}</Badge><span className="text-sm font-semibold min-w-0">{plainName(top.name)}</span>{top.score != null && <span className="text-xs" style={muted}>score {points(top.score)}</span>}<span className="sm:ml-auto"><SpyBadge testid="result-spy" ret={m?.cagr} spy={run.spy?.cagr} /></span></div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2"><Stat label="Return / year" value={pct(m?.cagr)} color={signColor(m?.cagr)} hint={run.matched?.metrics ? `SPY/BND ${pct(run.matched.metrics.cagr)}` : undefined} /><Stat label="Sharpe" value={num(m?.sharpe)} /><Stat label="Volatility" value={pct(m?.vol)} /><Stat label="Worst drop" value={pct(m?.maxDrawdown)} color="var(--red)" /></div>
          {arr(run.unseen?.equity).length > 1 && <EquityChart height={240} series={[{ name: "Strategy", color: PALETTE[0], points: arr(run.unseen.equity) }, { name: "SPY/BND, same risk mix", color: "var(--context)", points: arr(run.matched?.equity) }]} />}
          {arr(run.forward).length > 0 && <details className="text-xs"><summary className="cursor-pointer font-semibold mb-1">Average result by holding period</summary><ForwardTable rows={run.forward} /></details>}</div>
        <Ranking run={run} score={page?.score} />
        <p className="text-[12px]" style={muted}>Only companies that are in the indexes today are tested, so real results would have been lower.</p>
      </>}
    </section>

    <section ref={at[2]} className="space-y-3 scroll-mt-20" data-testid="step-3"><Head n={3} title="Track">{run && <span className="text-[12px]" style={muted}>{options.length > 1 ? "The best strategy, and the best of other methods." : ""} Tracking uses paper money only.</span>}</Head>
      {!run ? <div className="card text-xs text-center !py-8" style={muted}>Then follow the one you like against SPY.</div> : <div className={`grid gap-3 ${options.length > 1 ? "md:grid-cols-3" : ""}`}>{options.map((o: any, i: number) => { const id = run.tracked?.[o.place], move = run.moves?.[i], cost = move ? move.costUsd + move.taxUsd : 0, w = Object.entries(o.weights as Record<string, number>).sort((a, b) => b[1] - a[1]);
        return <div key={o.key} className="card !p-4 flex flex-col gap-3 text-xs" data-testid={`result-${i + 1}`}>
          <div className="flex items-start gap-2"><Badge tone={i ? "neutral" : "accent"}>#{o.place}</Badge><b className="min-w-0">{plainName(o.name)}</b></div>
          <div className="flex items-center gap-x-3 gap-y-1 flex-wrap"><span className="mono text-base font-semibold">{pct(o.metrics?.cagr)}</span><span style={muted}>a year</span><SpyBadge ret={o.metrics?.cagr} spy={run.spy?.cagr} /></div>
          <p style={muted}>Worst drop {pct(o.metrics?.maxDrawdown)}{o.score != null ? ` · score ${points(o.score)}` : ""}{o.models != null ? ` · models ${o.models}/10` : ""}</p>
          <div className="flex gap-x-3 gap-y-1 flex-wrap">{w.slice(0, 8).map(([x, y]) => <span key={x} className="whitespace-nowrap"><Sym s={x} /> <span style={muted}>{pct(y, 0)}</span></span>)}{w.length > 8 && <span style={muted}>+{w.length - 8}</span>}</div>
          {move && <p className="text-[12px]" style={muted} data-testid={`move-${i + 1}`}>Moving the followed portfolio here would trade {pct(move.turnover, 0)} of it, for about {usd(cost)}.</p>}
          <div className="mt-auto">{id ? <button className="btn-outline text-xs w-full" data-testid={`open-${i + 1}`} onClick={() => onOpen(id)}>Tracked ✓ Open</button> : <button className={`${i ? "btn-outline" : "btn-primary"} text-xs w-full`} data-testid={`track-${i + 1}`} disabled={saving !== null} onClick={() => track(o.place)}>{saving === o.place ? <Spinner /> : "Track this portfolio"}</button>}</div>
        </div>; })}</div>}
    </section>
    {arr(page?.runs).length > 0 && <BuildRuns runs={page.runs} openId={run?.id ?? null} onOpen={open} />}
  </div>;
}
