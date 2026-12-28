"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, arr, dateTime, errMsg, num, pct, plainName, usd } from "@/lib/engine";
import { Badge, EquityChart, ErrorBox, inputStyle, muted, Note, PALETTE, rowBorder, Seg, signColor, Skeleton, Spinner, SpyBadge, Stat, Table, Td, Th } from "./ui";
import { Sym } from "./SymbolSheet";
import { useSafety } from "./Safety";
import BuildRuns, { isOlder, points, settingsText } from "./BuildRuns";
import { ForwardTable, isPlan, planBody, PlanFields, planFrom, planKey, select, type Plan } from "./SearchControls";
import MixEditor, { CheckResult, fromRows, toRows, totalOf, type Rows } from "./MixEditor";

/** Everything on the form. It is saved as it changes, so it survives leaving the page. */
interface Form extends Plan { pick: string; own?: Rows; ownName?: string }
const isForm = (x: any): x is Form => isPlan(x) && typeof (x as any).pick === "string";

/** Where you are: finished steps are ticked, the current one is lit. */
function Steps({ names, at, running, go }: { names: readonly string[]; at: number; running: boolean; go?: (i: number) => void }) {
  return <ol className="flex items-center gap-2" data-testid="steps" aria-label="Steps">{names.map((t, i) => { const done = i < at, now = i === at; return <li key={t} className="flex items-center gap-2 min-w-0" style={{ flex: i < 2 ? 1 : undefined }} aria-current={now ? "step" : undefined} data-state={done ? "done" : now ? "current" : "next"}>
    <button type="button" onClick={() => go?.(i)} className="flex items-center gap-2 text-xs font-semibold" style={{ color: now ? "var(--text)" : "var(--text-muted)" }}><span className="w-6 h-6 rounded-full text-[12px] flex items-center justify-center shrink-0" style={now ? { background: "var(--accent)", color: "#fff" } : done ? { background: "var(--accent-glow)", color: "var(--accent-light)" } : { background: "var(--fill)" }}>{done ? "✓" : now && running ? <Spinner /> : i + 1}</span>{t}</button>
    {i < 2 && <span className="h-px flex-1" style={{ background: done ? "var(--accent)" : "var(--border)" }} />}</li>; })}</ol>;
}
const Head = ({ n, title, children }: { n: number; title: string; children?: React.ReactNode }) => <div className="flex items-baseline gap-x-3 gap-y-1 flex-wrap"><h2 className="text-base font-semibold">{n} · {title}</h2>{children}</div>;
const span = (x: any) => (x ? `${x.start.slice(0, 4)}–${x.end.slice(2, 4)}` : "");
/** "about 4 minutes left" */
const left = (sec: number | null | undefined) => (sec == null ? null : sec < 50 ? "less than a minute left" : `about ${Math.round(sec / 60)} ${Math.round(sec / 60) === 1 ? "minute" : "minutes"} left`);

/** The published score: one order, and the numbers it is made of. */
function Ranking({ run, score }: { run: any; score: any }) {
  const rows = arr(run.ranking), [early, late] = arr(run.segments), trust = rows.some((x: any) => Math.abs(x.parts.trust) > 1e-6), p = (x: number) => `${Math.round(x * 100)}%`, after = run.learnUntil ? `Since ${Number(run.learnUntil.slice(0, 4)) + 1}` : "Afterwards";
  if (!score) return null;
  if (!rows.length) return <p className="text-xs" style={muted} data-testid="no-ranking">This backtest was made before scores were kept. Run it again to see the full ranking.</p>;
  return <details className="card !p-4" data-testid="ranking"><summary className="cursor-pointer text-sm font-semibold px-1">{run.tested > rows.length ? `How the first ${rows.length} of ${run.tested} strategies were ranked` : `How all ${rows.length} strategies were ranked`}</summary><div className="space-y-3 mt-3">
    <p className="text-xs px-1" data-testid="formula"><b>Score = {p(score.early)} of {span(early)} + {p(score.late)} of {span(late)} − gap penalty</b>{trust ? " + trust earned in earlier forecasts" : ""}. The gap penalty is {p(score.uneven)} of the difference between the two periods.</p>
    <Table><thead><tr style={rowBorder}><Th>#</Th><Th>Strategy</Th><Th right>Score</Th><Th right>{span(early)}</Th><Th right>{span(late)}</Th><Th right>Gap penalty</Th>{trust && <Th right>Trust</Th>}<Th right>{after}, a year</Th><Th right>vs SPY</Th></tr></thead>
      <tbody>{rows.map((x: any) => { const gap = x.after && run.spy ? x.after.cagr - run.spy.cagr : null; return <tr key={x.key} data-testid={`rank-${x.place}`} style={{ ...rowBorder, background: arr(run.options).some((o: any) => o.place === x.place) ? "var(--fill)" : undefined }}><Td mono>{x.place}</Td><Td color="var(--text)">{plainName(x.name)}</Td><Td right mono color="var(--text)"><b>{points(x.score)}</b></Td><Td right mono>{points(x.marks.early)}</Td><Td right mono>{points(x.marks.late)}</Td><Td right mono>{points(x.parts.uneven)}</Td>{trust && <Td right mono>{points(x.parts.trust)}</Td>}
        <Td right mono>{pct(x.after?.cagr)}</Td><Td right mono color={signColor(gap)}>{gap == null ? "—" : `${gap > 0 ? "+" : ""}${(gap * 100).toFixed(1)}`}</Td></tr>; })}</tbody></Table>
    <p className="text-[12px] px-1" style={muted}>The two right columns play no part in the order, so a lower place can show a higher return there. Ranking by them would be choosing with hindsight.</p>
    <details className="text-xs px-1"><summary className="cursor-pointer font-semibold">What a period’s mark is made of</summary><p className="mt-1 leading-relaxed" style={{ color: "var(--text-secondary)" }}>{score.marks.sharpe} × Sharpe + {score.marks.calmar} × return per worst drop + {score.marks.consistency} × 5 × share of rising months above half + {score.marks.returnPref} × risk/10 × return − {score.marks.ddPenalty} × any drop deeper than your limit ({pct(run.dropLimit, 0)} at risk {run.settings.riskLevel}). Returns from single stocks are first cut by {Math.round(score.marks.stockBiasHaircut * 100)} points a year, because prices of some companies that left the index are missing. Shown times 100.</p></details></div></details>;
}

/** The owner's own mix, or anyone's suggestion: enter it, check it, watch it. */
function OwnMix({ rows, name, change, onOpen }: { rows: Rows; name: string; change: (p: { own?: Rows; ownName?: string }) => void; onOpen: (id: number) => void }) {
  const [c, setC] = useState<any>(null), [busy, setBusy] = useState(""), [err, setErr] = useState<string | null>(null), { ask } = useSafety(), total = totalOf(rows);
  const check = async () => { setBusy("check"); setErr(null); try { setC(await api("check", { body: { weights: fromRows(rows) } })); } catch (e) { setErr(errMsg(e)); } setBusy(""); };
  const watch = async () => { if (!(await ask({ title: "Watch this mix?", body: "It is added to Watching on Home, on paper, from the latest closing prices. Autopilot stays as it is.", action: "Watch", safe: true }))) return; setBusy("watch"); setErr(null); try { const r = await api("portfolios", { body: { name: name.trim() || undefined, weights: fromRows(rows) } }); change({ own: [], ownName: "" }); onOpen(r.id); } catch (e) { setErr(errMsg(e)); setBusy(""); } };
  return <div className="space-y-5" data-testid="own-mix"><Steps names={["Mix", "Check", "Watch"]} at={c ? 2 : 0} running={busy === "check"} />
    <div className="card space-y-3"><p className="text-xs" style={muted}>Your own idea, or one you read somewhere. The check compares it with your plan, your rules and Autopilot. It saves nothing.</p><MixEditor rows={rows} setRows={(own) => { change({ own }); setC(null); }} /><ErrorBox error={err} />
      <button className="btn-primary text-xs w-full" data-testid="check-mix" disabled={!!busy || total <= 0} style={busy || total <= 0 ? { opacity: 0.5 } : undefined} onClick={check}>{busy === "check" ? <><Spinner /> Checking</> : "Check it"}</button></div>
    {c && <div className="card space-y-4"><CheckResult c={c} onFix={() => { change({ own: toRows(c.fixed) }); setC(null); }} />
      <div className="flex gap-2 flex-wrap"><input aria-label="Portfolio name" value={name} maxLength={60} placeholder="Name" onChange={(e) => change({ ownName: e.target.value })} style={{ ...inputStyle, flex: 1, minWidth: 140 }} /><button className="btn-primary text-xs" data-testid="watch-mix" disabled={!!busy} onClick={watch}>{busy === "watch" ? <Spinner /> : "Watch it"}</button></div></div>}
  </div>;
}

/** Try a plan and see which portfolio fits it, or check your own mix. Nothing here changes Autopilot. */
/** The pick beside its parts and the plain alternatives, on the years it learned from and on the years after. */
function Fair({ run }: { run: any }) {
  const c = run.core, rows = arr(run.fair), same = rows.find((r: any) => r.what === "same")?.test, m = rows[0]?.test, cell = (x: any) => <><Td right mono>{pct(x?.cagr)}</Td><Td right mono>{pct(x?.maxDrawdown, 0)}</Td></>;
  return <div className="card space-y-3" data-testid="fair"><p className="text-sm font-semibold">Is it better than the index?</p>
    <p className="text-xs" style={muted} data-testid="core-why">{!c ? "" : c.extra ? `${pct(c.share, 0)} is in ${plainName(c.extra.name)}: it beat index funds with the same risk in both halves of the learning years${c.share < 0.3 ? `, but after ${c.tried} tries that may be luck, so it gets half of the possible 30%` : ""}.` : c.passed ? `No extra part. ${c.passed} of ${c.tried} strategies beat index funds with the same risk in both halves of the learning years, but not clearly enough.` : `No extra part. None of ${c.tried} strategies beat index funds with the same risk in both halves of the learning years.`}{m && same ? ` In the tested years the pick earned ${pct(m.cagr)} a year, and SPY and bonds with the same risk ${pct(same.cagr)}.` : ""}</p>
    <Table><thead><tr style={rowBorder}><Th /><Th right>Learned</Th><Th right>Worst fall</Th><Th right>Tested</Th><Th right>Worst fall</Th></tr></thead><tbody>{rows.map((r: any) => <tr key={r.what} data-testid={`fair-${r.what}`} style={{ ...rowBorder, ...(r.what === "pick" ? { background: "var(--fill)" } : {}) }}><td className="px-3 py-2.5 text-xs" style={{ minWidth: 130 }}><b>{r.what === "pick" ? "This portfolio" : plainName(r.name)}</b></td>{cell(r.learn)}{cell(r.test)}</tr>)}</tbody></Table>
    <p className="text-[12px]" style={muted}>Return a year. Stock prices start in December 2014, so before that the strategies could only choose funds.</p></div>;
}

export default function BuildView({ onOpen, incoming, onTaken, own: ownFirst }: { onOpen: (id: number) => void; incoming: { weights: Record<string, number>; replace: boolean } | null; onTaken: () => void; own: boolean }) {
  const [view, setView] = useState<"find" | "own">(ownFirst ? "own" : "find"), [page, setPage] = useState<any>(null), [f, setF] = useState<Form | null>(null), [run, setRun] = useState<any>(null), [job, setJob] = useState<any>(null), [err, setErr] = useState<string | null>(null), [saving, setSaving] = useState<number | null>(null), [draft, setDraft] = useState<"" | "saving" | "saved">("");
  const [methods, setMethods] = useState<any[]>([]), [strats, setStrats] = useState<any[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null), draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null), mine = useRef(false), at = [useRef<HTMLElement>(null), useRef<HTMLElement>(null), useRef<HTMLElement>(null)];
  const { ask } = useSafety();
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
    load().then((d) => { setF(isForm(d.draft?.value) ? d.draft.value : { ...planFrom(d.nightly), pick: "" }); if (d.runs[0]) open(d.runs[0].id, false); }).catch((e) => setErr(errMsg(e)));
    poll();
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [load, open, poll]);
  const change = useCallback((p: Partial<Form>) => setF((old) => {
    if (!old) return old; const next = { ...old, ...p }; setDraft("saving"); if (draftTimer.current) clearTimeout(draftTimer.current);
    draftTimer.current = setTimeout(() => { api("build/draft", { method: "PUT", body: next }).then(() => setDraft("saved")).catch(() => setDraft("")); }, 500); return next;
  }), []);
  // a stock added from its page, or a mix sent from Ideas or a portfolio
  useEffect(() => { if (!incoming || !f) return; setView("own"); const add = toRows(incoming.weights), have = incoming.replace ? [] : f.own ?? []; change({ own: [...have, ...add.filter((r) => !have.some((h) => h.s === r.s))], ...(incoming.replace ? { ownName: "" } : {}) }); onTaken(); }, [incoming, f, change, onTaken]);
  const start = async () => {
    setErr(null);
    try { const { job: j } = await api("optimize", { body: { ...planBody(f!), family: f!.pick.startsWith("f:") ? f!.pick.slice(2) : undefined, strategyKey: f!.pick.startsWith("s:") ? f!.pick.slice(2) : undefined } }); mine.current = true; setJob(j); if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(poll, 1000); }
    catch (e) { setErr(errMsg(e)); }
  };
  const watch = async (o: any) => {
    if (!(await ask({ title: `Watch “${plainName(o.name)}”?`, body: "It is added to Watching on Home, on paper, from the latest closing prices. Autopilot stays as it is.", action: "Watch", safe: true }))) return;
    setSaving(o.place); setErr(null); try { const { id } = await api(`build/${run.id}/track`, { body: { place: o.place } }); setRun((r: any) => ({ ...r, tracked: { ...r.tracked, [o.place]: id } })); await load(); } catch (e) { setErr(errMsg(e)); } setSaving(null);
  };
  const busy = job?.state === "running", tracked = run && Object.keys(run.tracked ?? {}).length > 0, step = busy ? 1 : !run ? 0 : tracked ? 3 : 2, options = arr(run?.options), top = options[0], m = top?.metrics, year = run?.learnUntil?.slice(0, 4), nightly = page && planFrom(page.nightly), differs = nightly && f && planKey(f) !== planKey(nightly), behind = m && run.spy && m.cagr < run.spy.cagr;
  return <div className="space-y-5 fade-in">
    <div className="flex items-center gap-x-4 gap-y-3 flex-wrap"><h1 className="text-2xl font-semibold">Build</h1><Seg label="What to build" value={view} onChange={setView} testid={(v) => `build-${v}`} options={[["find", "Find one for me"], ["own", "My own mix"]] as const} /></div>
    <p className="text-xs !mt-2" style={muted}>A place to try things. Nothing here changes Autopilot.</p>
    {view === "own" ? !f ? <Skeleton rows={2} height={90} /> : <OwnMix rows={f.own ?? []} name={f.ownName ?? ""} change={change} onOpen={onOpen} /> : <>
    <Steps names={["Plan", "Backtest", "Watch"]} at={step} running={busy} go={go} />
    <ErrorBox error={err} />
    <section ref={at[0]} className="space-y-3 scroll-mt-20" data-testid="step-1"><Head n={1} title="Plan"><span className="text-[12px]" style={muted} data-testid="draft-state">{draft === "saving" ? "Saving…" : draft === "saved" ? "Draft saved" : "Saved as you go"}</span>{differs && <button className="text-[12px] underline ml-auto" style={muted} data-testid="reset-plan" onClick={() => change(nightly)}>Start from Autopilot’s plan</button>}</Head>
      {!f ? <Skeleton rows={2} height={90} /> : <div className="card space-y-4">
        <PlanFields value={f} onChange={(p) => change(p)} years={page?.learnYears ?? { min: 2018, max: new Date().getFullYear() - 1 }}>
          <label className="font-semibold">Strategy<select data-testid="method" value={f.pick} onChange={(e) => change({ pick: e.target.value })} className="w-full mt-1" style={select}><option value="">Compare them all (recommended)</option>{methods.some((x) => x.isNew) && <optgroup label="Learning models">{methods.filter((x) => x.isNew).map((x) => <option key={x.family} value={`f:${x.family}`}>{x.label}</option>)}</optgroup>}<optgroup label="Best of one method">{methods.filter((x) => !x.isNew).map((x) => <option key={x.family} value={`f:${x.family}`}>{x.label}</option>)}</optgroup><optgroup label="One strategy">{strats.map((x) => <option key={x.key} value={`s:${x.key}`}>{plainName(x.name)}</option>)}</optgroup></select></label>
        </PlanFields>
        <button onClick={start} disabled={busy} data-testid="run-optimize" className="btn-primary w-full" style={busy ? { opacity: 0.6 } : undefined}>{busy ? <><Spinner /> Working</> : "Run backtest"}</button>
        {busy && <div data-testid="wait"><div className="h-1.5 rounded-full" role="progressbar" aria-label="Backtest" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(job.progress * 100)} style={{ background: "var(--fill)" }}><div className="h-1.5 rounded-full transition-all" style={{ width: `${Math.max(1, Math.round(job.progress * 100))}%`, background: "var(--accent)" }} /></div>
          <p className="text-[12px] mt-2 flex gap-x-3 flex-wrap" style={muted}><b style={{ color: "var(--text)" }}>{Math.round(job.progress * 100)}%{left(job.etaSec) ? ` · ${left(job.etaSec)}` : ""}</b><span>{plainName(job.stage)}</span><span>You can leave this page. The result is saved here.</span></p></div>}
      </div>}
    </section>

    <section ref={at[1]} className="space-y-3 scroll-mt-20" data-testid="step-2"><Head n={2} title="Backtest">{run && <span className="text-[12px]" style={muted} data-testid="run-info">{dateTime(run.createdAt)} · {settingsText(run.settings)} <button className="underline ml-1" data-testid="reuse" onClick={() => { change({ ...planFrom({ ...run.settings, capital: run.settings.capital ?? page?.nightly.capital, learnUntilYear: run.settings.learnUntilYear ?? undefined }), pick: run.settings.pick ?? "" }); go(0); }}>Use this plan again</button></span>}</Head>
      {!run ? <div className="card text-xs text-center !py-8" style={muted}>{busy ? "Working on it." : "The strategy is chosen on the early years and tested on the years after, which the choice never saw."}</div> : <>
        <p className="text-xs" style={muted}>{year ? `Chosen on prices to the end of ${year}, then tested on the years after.` : "Tested on a period that played no part in choosing."}{run.tested > 1 ? ` ${run.tested} strategies compared.` : ""}{run.rank && run.rank.of > 2 ? ` By Sharpe in the tested years the pick came ${run.rank.rank} of ${run.rank.of}.` : ""}</p>
        {isOlder(run.createdAt) && <Note tone="warn"><b>Made with an older method, so the returns are too high.</b> It could buy today’s index members years before they joined. Run it again for a fair result.</Note>}
        {behind && !run.core && <Note tone="warn"><b>It did not beat SPY.</b> In the tested years it earned {pct(m.cagr)} a year against {pct(run.spy.cagr)}. {m.maxDrawdown > run.spy.maxDrawdown ? `Its worst fall was smaller: ${pct(-m.maxDrawdown, 0)} against ${pct(-run.spy.maxDrawdown, 0)}.` : ""}</Note>}
        {run.looks >= 4 && <div data-testid="looks"><Note tone="warn">You have tried {run.looks} plans on these same test years. The more you try, the more likely the best one is only lucky. Results since you added a portfolio are the clean test.</Note></div>}
        {run.robustness?.verdict === "fragile" && <Note tone="warn">The gap between the best strategies is small, so the first place may be luck.</Note>}
        <div className="card space-y-3" data-testid="top-result"><div className="flex items-center gap-3 flex-wrap"><Badge tone="accent">{top.place ? `#${top.place}` : "Pick"}</Badge><span className="text-sm font-semibold min-w-0">{plainName(top.name)}</span>{top.score != null && <span className="text-xs" style={muted}>score {points(top.score)}</span>}<span className="sm:ml-auto"><SpyBadge testid="result-spy" ret={m?.cagr} spy={run.spy?.cagr} /></span></div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2"><Stat label="Return / year" value={pct(m?.cagr)} color={signColor(m?.cagr)} hint={run.matched?.metrics ? `same risk in SPY and bonds ${pct(run.matched.metrics.cagr)}` : undefined} /><Stat label="Worst drop" value={pct(m?.maxDrawdown)} color="var(--red)" /><Stat label="Volatility" value={pct(m?.vol)} /><Stat label="Sharpe" value={num(m?.sharpe)} /></div>
          {arr(run.unseen?.equity).length > 1 && <EquityChart height={240} series={[{ name: "Strategy", color: PALETTE[0], points: arr(run.unseen.equity) }, { name: "SPY and bonds, same risk", color: "var(--context)", points: arr(run.matched?.equity) }]} />}
          {arr(run.forward).length > 0 && <details className="text-xs"><summary className="cursor-pointer font-semibold mb-1">Average result by holding period</summary><ForwardTable rows={run.forward} /></details>}</div>
        {arr(run.fair).length > 0 && <Fair run={run} />}
        <Ranking run={run} score={page?.score} />
        <p className="text-[12px]" style={muted}>A US stock is used only from the day it joined its index. Prices of some companies that later disappeared are missing, and Tel Aviv has no such history, so real results would still have been somewhat lower.</p>
      </>}
    </section>

    <section ref={at[2]} className="space-y-3 scroll-mt-20" data-testid="step-3"><Head n={3} title="Watch">{run && <span className="text-[12px]" style={muted}>{options.length > 1 ? "The best strategy, and the best of other methods. " : ""}On paper only.</span>}</Head>
      {!run ? <div className="card text-xs text-center !py-8" style={muted}>Then watch the one you like against SPY.</div> : <div className={`grid gap-3 ${options.length > 1 ? "md:grid-cols-3" : ""}`}>{options.map((o: any, i: number) => { const id = run.tracked?.[o.place], move = run.moves?.[i], cost = move ? move.costUsd + move.taxUsd : 0, w = Object.entries(o.weights as Record<string, number>).sort((a, b) => b[1] - a[1]);
        return <div key={o.key} className="card !p-4 flex flex-col gap-3 text-xs" data-testid={`result-${i + 1}`}>
          <div className="flex items-start gap-2"><Badge tone={i ? "neutral" : "accent"}>{o.place ? `#${o.place}` : "Pick"}</Badge><b className="min-w-0">{plainName(o.name)}</b></div>
          <div className="flex items-center gap-x-3 gap-y-1 flex-wrap"><span className="mono text-base font-semibold">{pct(o.metrics?.cagr)}</span><span style={muted}>a year</span><SpyBadge ret={o.metrics?.cagr} spy={run.spy?.cagr} /></div>
          <p style={muted}>Worst drop {pct(o.metrics?.maxDrawdown)}{o.score != null ? ` · score ${points(o.score)}` : ""}{o.models != null ? ` · models ${o.models}/10` : ""}</p>
          <div className="flex gap-x-3 gap-y-1 flex-wrap">{w.slice(0, 8).map(([x, y]) => <span key={x} className="whitespace-nowrap"><Sym s={x} /> <span style={muted}>{pct(y, 0)}</span></span>)}{w.length > 8 && <span style={muted}>+{w.length - 8}</span>}</div>
          {move && <p className="text-[12px]" style={muted} data-testid={`move-${i + 1}`}>Switching Autopilot here would trade {pct(move.turnover, 0)} of it, for about {usd(cost)}.</p>}
          <div className="mt-auto">{id ? <button className="btn-outline text-xs w-full" data-testid={`open-${i + 1}`} onClick={() => onOpen(id)}>Watching ✓ Open</button> : <button className={`${i ? "btn-outline" : "btn-primary"} text-xs w-full`} data-testid={`track-${i + 1}`} disabled={saving !== null} onClick={() => watch(o)}>{saving === o.place ? <Spinner /> : "Watch"}</button>}</div>
        </div>; })}</div>}
    </section>
    {arr(page?.runs).length > 0 && <BuildRuns runs={page.runs} openId={run?.id ?? null} onOpen={open} />}</>}
  </div>;
}
