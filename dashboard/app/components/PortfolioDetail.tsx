"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, arr, dateStr, dateTime, errMsg, num, pct, plainName, usd } from "@/lib/engine";
import { Badge, Empty, EquityChart, ErrorBox, Fresh, inputStyle, muted, PALETTE, rowBorder, Section, signColor, Skeleton, Spinner, SpyBadge, Stat, Table, Td, Th } from "./ui";
import { Menu } from "./Shell";
import BuyList from "./BuyList";
import { big, Sym } from "./SymbolSheet";
import { Periods } from "./PortfoliosView";
import { useDelete, useStop } from "./Safety";
import { useChange } from "./Autopilot";
import WeightEditor from "./WeightEditor";
import { ForwardTable } from "./SearchControls";

const signed = (x: number) => `${x > 0 ? "+" : ""}${usd(x, Math.abs(x) < 10 ? 2 : 0)}`;
const TABS = ["Overview", "Analysis", "Accounts", "News"] as const;
const Bars = ({ rows }: { rows: { name: string; weight: number }[] }) => <div className="space-y-1.5">{rows.slice(0, 9).map((r, i) => <div key={r.name} className="flex items-center gap-2 text-xs"><span className="w-28 truncate" title={r.name}>{r.name}</span><div className="flex-1 h-2 rounded-full" style={{ background: "var(--fill)" }}><div className="h-2 rounded-full" style={{ width: `${Math.max(0, (r.weight / Math.max(...rows.map((x) => x.weight), 1e-9)) * 100)}%`, background: PALETTE[i % PALETTE.length] }} /></div><span className="mono w-12 text-right">{pct(r.weight, 0)}</span></div>)}</div>;

export default function PortfolioDetail({ id, onBack, onOpen, onCheck }: { id: number; onBack: () => void; onOpen: (id: number) => void; onCheck: (w: Record<string, number>) => void }) {
  const [auto, setAuto] = useState<number | null>(null), { propose } = useChange(), stop = useStop();
  const [t, setT] = useState<any>(null), [perf, setPerf] = useState<any>(null), [an, setAn] = useState<any>(null), [anErr, setAnErr] = useState<string | null>(null), [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number]>("Overview"), [edit, setEdit] = useState(false), [buy, setBuy] = useState(false), [rename, setRename] = useState<string | null>(null), [over, setOver] = useState<any>(null), [overBusy, setOverBusy] = useState(false);
  const loadPerf = useCallback((y?: number) => { setPerf((p: any) => (p ? { ...p, years: y ?? p.years, busy: true } : null)); api(`portfolios/${id}/performance${y ? `?years=${y}` : ""}`).then(setPerf).catch((e) => setErr(errMsg(e))); }, [id]);
  const loadAn = useCallback(() => { setAnErr(null); api(`portfolios/${id}/analysis`).then((a) => { setAn(a); setOver((o: any) => o ?? a.overview); }).catch((e) => setAnErr(errMsg(e))); }, [id]);
  useEffect(() => { setT(null); setPerf(null); setAn(null); setOver(null); setErr(null); api(`portfolios/${id}`).then(setT).catch((e) => setErr(errMsg(e))); api("autopilot").then((a) => setAuto(a.following?.id ?? null)).catch(() => {}); loadPerf(); loadAn(); }, [id, loadPerf, loadAn]);
  const [rev, setRev] = useState<{ busy: boolean; note?: string }>({ busy: false }), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const review = async () => {
    setErr(null); setRev({ busy: true });
    try {
      let { job } = await api(`portfolios/${id}/review`, { method: "POST" });
      while (job?.state === "running") { await new Promise((r) => setTimeout(r, 2000)); if (!alive.current) return; job = (await api("reviews/status")).job; }
      if (!job || job.state === "failed") throw new Error(job?.error ?? "The review stopped. Try again.");
      if (job.result.targetId) return onOpen(job.result.targetId);
      setRev({ busy: false, note: job.result.view.summary || "Nothing new that justifies a change." });
    } catch (e) { setErr(errMsg(e)); setRev({ busy: false }); }
  };
  const remove = useDelete();
  const act = async (path: string, init?: any, back = false) => { setErr(null); try { await api(path, init); if (back) onBack(); else setT(await api(`portfolios/${id}`)); } catch (e) { setErr(errMsg(e)); } };
  const overview = async (force: boolean) => { setOverBusy(true); try { setOver(await api(`portfolios/${id}/overview`, { body: { force } })); } catch (e) { setErr(errMsg(e)); } setOverBusy(false); };
  if (!t) return <div className="space-y-4"><button onClick={onBack} className="text-xs" style={muted}>← Home</button><ErrorBox error={err} />{!err && <Skeleton rows={4} height={120} />}</div>;
  const b = perf?.backtest, $m = t.money, com = t.explain?.committee, an0 = t.explain?.analyst, by = an0?.provider === "claude" ? "Claude" : "Gemini";
  const drift = $m.days ? Math.max(0, ...$m.holdings.map((h: any) => Math.abs(h.value / $m.value - h.weight))) : 0, moved = [...$m.holdings].filter((h: any) => h.ret != null).sort((x: any, y: any) => y.contribution - x.contribution), top = Math.max(...moved.map((h: any) => Math.abs(h.contribution)), 1e-9);
  return (
    <div className="space-y-4 fade-in" data-testid="portfolio-detail">
      <button onClick={onBack} className="text-xs hover:underline" style={muted}>← Home</button>
      <div className="flex items-start gap-3 flex-wrap">
        <div className="min-w-0">
          {rename === null ? <h1 className="text-2xl font-semibold flex items-center gap-2 flex-wrap">{t.name}{auto === id ? <Badge tone="accent">Autopilot</Badge> : t.archivedAt ? <Badge tone="yellow">Archived</Badge> : <Badge>Watching</Badge>}<button aria-label="Rename" className="text-xs font-normal" style={muted} onClick={() => setRename(t.name)}>✎</button></h1>
            : <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); act(`portfolios/${id}`, { method: "PATCH", body: { name: rename } }); setRename(null); }}><input autoFocus aria-label="New name" value={rename} maxLength={60} onChange={(e) => setRename(e.target.value)} style={inputStyle} /><button className="btn-primary text-xs">Save</button></form>}
          <p className="text-xs" style={muted}>{plainName(t.explain?.strategy?.name)} · risk {t.riskLevel} · {dateStr(t.createdAt)}</p>
          {t.archiveReason && <p className="text-xs mt-1" style={{ color: "var(--yellow)" }}>{t.archiveReason}</p>}
        </div>
        <div className="flex gap-2 flex-wrap items-center sm:ml-auto text-xs">
          <button className="btn-primary text-xs" data-testid="what-to-buy" onClick={() => setBuy(true)}>What to buy</button>
          {auto !== id && !t.archivedAt && <button className="btn-outline text-xs" data-testid="switch-autopilot" onClick={async () => { const n = await propose({ targetId: id }, `Switch Autopilot to “${t.name}”`, "Switch Autopilot"); if (n) onOpen(n); }}>Switch Autopilot to this</button>}
          <button className="btn-outline text-xs" data-testid="edit" onClick={() => setEdit(true)}>{t.origin === "custom" && auto !== id ? "Edit" : "Edit a copy"}</button>
          {rev.busy && <span style={muted}><Spinner /> Reading news and reports</span>}
          <Menu items={[
            { label: "Review today’s news", testid: "review", onClick: () => { if (!rev.busy) review(); } },
            { label: "Check against my plan", testid: "check", onClick: () => onCheck(t.weights) },
            ...(auto === id ? [] : t.archivedAt ? [{ label: "Watch again", testid: "restore", onClick: () => { act(`portfolios/${id}/restore`, { method: "POST" }); } }, { label: "Delete", danger: true, testid: "delete", onClick: async () => { try { if (await remove(id, t.name, () => onOpen(id))) onBack(); } catch (e) { setErr(errMsg(e)); } } }]
              : [{ label: "Stop watching", testid: "stop", onClick: async () => { try { if (await stop(id, t.name, () => onOpen(id))) onBack(); } catch (e) { setErr(errMsg(e)); } } }]),
          ]} />
        </div>
      </div>
      <ErrorBox error={err} />
      {rev.note && <div className="card !p-4 text-xs" data-testid="review-note"><b>No change.</b> {rev.note}</div>}
      {an0 && <Section title={arr(an0.changes).length ? `What ${by} changed` : `${by} changed nothing`} right={t.parentId && <button className="text-xs underline" style={{ color: "var(--accent-light)" }} onClick={() => onOpen(t.parentId)}>Strategy only</button>}>
        <div data-testid="analyst"><p className="text-xs leading-relaxed mb-3" style={{ color: "var(--text-secondary)" }}>{an0.summary}</p>
          <div className="space-y-3">{arr(an0.changes).map((c: any) => <div key={c.symbol} className="text-xs"><Sym s={c.symbol} /> <span className="mono" style={{ color: signColor(c.to - c.from) }}>{pct(c.from)} → {pct(c.to)}</span> {c.reason}{arr(c.evidence).filter((e: any) => /^https?:/.test(e.url ?? "")).map((e: any) => <a key={e.id} href={e.url} target="_blank" rel="noreferrer" className="block underline truncate mt-0.5" style={muted}>{e.date} · {e.text}</a>)}</div>)}</div>
          <p className="text-[12px] mt-3" style={muted}>Read {an0.read.news} headlines, {an0.read.filings} new filings and the accounts of {an0.read.accounts} companies · {an0.provider === "claude" ? "daily Claude session" : an0.model} · {dateTime(an0.ts)}</p></div>
      </Section>}
      <div className="seg max-w-full overflow-x-auto" role="tablist" aria-label="Portfolio pages">{TABS.map((x) => <button key={x} role="tab" aria-selected={tab === x} onClick={() => setTab(x)}>{x}</button>)}</div>

      {tab === "Overview" && <>
        <Section title="Since added" right={<span className="flex items-center gap-2 flex-wrap justify-end"><SpyBadge testid="saved-spy" ret={$m.days ? $m.ret : null} spy={$m.spy} unit="" /><Fresh at={$m.updatedAt} day={$m.priceDate} /></span>}>
          <div data-testid="since-saved"><div className="grid grid-cols-2 sm:grid-cols-4 gap-3"><Stat label="Value" value={usd($m.value)} hint={`started at ${usd($m.invested)}`} /><Stat label="Gain" value={$m.days ? signed($m.gain) : usd(0)} color={signColor($m.days ? $m.gain : null)} /><Stat label="Return" value={$m.days ? pct($m.ret, 2, true) : "0.00%"} color={signColor($m.days ? $m.ret : null)} hint={`${$m.days} ${$m.days === 1 ? "session" : "sessions"} from ${dateStr($m.start)}`} /><Stat label="SPY and bonds" value={$m.days ? pct($m.benchmark, 2, true) : "0.00%"} hint="same share of bonds" /></div>
          {moved.length === 0 ? <p className="text-xs mt-3" style={muted}>The first result arrives after the next close.</p> : <div className="mt-4 space-y-1.5" data-testid="attribution"><p className="text-xs font-semibold">What helped and what hurt</p>{moved.map((h: any) => <div key={h.symbol} className="flex items-center gap-2 text-xs"><Sym s={h.symbol} className="w-28 shrink-0" /><div className="flex-1 flex h-2"><div className="w-1/2 flex justify-end">{h.contribution < 0 && <div className="h-2 rounded-l-full" style={{ width: `${(-h.contribution / top) * 100}%`, background: "var(--red)" }} />}</div><div className="w-1/2" style={{ borderLeft: "1px solid var(--border-hover)" }}>{h.contribution > 0 && <div className="h-2 rounded-r-full" style={{ width: `${(h.contribution / top) * 100}%`, background: "var(--green)" }} />}</div></div><span className="mono w-14 text-right" style={muted} title="The holding’s own return">{pct(h.ret, 1, true)}</span><span className="mono w-16 text-right" style={{ color: signColor(h.gain) }}>{signed(h.gain)}</span></div>)}</div>}</div>
        </Section>
        <Section title="Same weights in the past" right={<Periods value={perf?.years ?? 3} onChange={loadPerf} />}>
          {!perf ? <Skeleton rows={1} height={260} /> : !b ? <Empty>Not enough price history for this period.</Empty> : <div style={{ opacity: perf.busy ? 0.5 : 1 }}>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-3"><Stat label="Return / year" value={pct(b.metrics.cagr)} color={signColor(b.metrics.cagr)} hint={b.benchmark ? `same risk in SPY and bonds ${pct(b.benchmark.cagr)}` : undefined} /><Stat label="Sharpe" value={num(b.metrics.sharpe)} /><Stat label="Volatility" value={pct(b.metrics.vol)} /><Stat label="Worst drop" value={pct(b.metrics.maxDrawdown)} color="var(--red)" /></div>
            <EquityChart series={[{ name: "Portfolio", color: PALETTE[0], points: arr(b.equity) }, { name: "SPY and bonds, same risk", color: "var(--context)", points: arr(b.benchmarkEquity) }]} />
            <p className="text-[12px] mt-2" style={muted}>Today’s weights replayed on the past, so it flatters: they were chosen knowing it. “Since added” is the clean test.{b.missing.length > 0 && ` No history for ${b.missing.join(", ")}: ${pct(b.coverage, 0)} of the portfolio is tested.`}</p>
          </div>}
        </Section>
        {arr(t.explain?.rules).length > 0 && <Section title="Changed by your rules"><div data-testid="by-rules" className="space-y-1.5 text-xs">{t.explain.rules.map((x: any) => <p key={x.symbol}><Sym s={x.symbol} /> <span className="mono">{pct(x.from)} → {pct(x.to)}</span> <span style={muted}>{x.rule}</span></p>)}</div></Section>}
        {arr(t.explain?.wealth).length > 0 && <Section title="Changed because of what you own elsewhere"><div data-testid="own-elsewhere" className="space-y-1.5 text-xs">{t.explain.wealth.map((x: any) => <p key={x.symbol}><Sym s={x.symbol} /> <span className="mono">{pct(x.from)} → {pct(x.to)}</span> <span style={muted}>{x.kind === "owned" ? "you already hold a lot of it" : `moves with ${x.because}`}</span></p>)}</div></Section>}
        {arr(t.explain?.forward).length > 0 && <Section title="The strategy on days it never saw" subtitle={t.explain.selection?.learnUntil ? `Chosen on prices to ${t.explain.selection.learnUntil}` : undefined} right={<SpyBadge testid="unseen-spy" ret={t.metrics?.test?.cagr} spy={t.explain.spy?.cagr} />}><ForwardTable rows={t.explain.forward} /></Section>}
        {drift > 0.05 && <div className="card !p-3 text-xs" style={{ borderColor: "var(--yellow)" }}>A holding has drifted {pct(drift, 0)} from its target. Consider rebalancing.</div>}
        <Section title={`${t.holdings.length} holdings`} right={<span className="text-xs" style={muted}>{usd($m.value)}</span>}>
          <Table><thead><tr style={rowBorder}><Th>Security</Th><Th wide>Sector</Th><Th right>Weight</Th><Th right>Since added</Th><Th right>Value</Th><Th right wide>Shares</Th></tr></thead><tbody>{t.holdings.map((x: any) => <tr key={x.symbol} style={rowBorder}><td className="px-1.5 sm:px-3 py-2.5 text-xs"><Sym s={x.symbol} /><span className="block text-[11px] truncate max-w-[104px] sm:max-w-[180px]" style={muted}>{x.name}</span></td><Td wide>{x.sector}</Td><Td right mono>{pct(x.weight)}</Td><Td right mono color={signColor(x.ret)}>{x.ret == null ? "—" : pct(x.ret, 2, true)}</Td><Td right mono>{usd(x.usd)}</Td><Td right mono wide>{num(x.shares, 1)}</Td></tr>)}</tbody></Table>
        </Section>
      </>}

      {tab !== "Overview" && (anErr ? <ErrorBox error={anErr} onRetry={loadAn} /> : !an && <><p className="text-xs" style={muted}>Reading company reports…</p><Skeleton rows={3} height={110} /></>)}

      {tab === "Analysis" && an && <>
        <div className="card !p-4 space-y-1 text-xs">{arr(an.flags).map((f: any) => <p key={f.text}><span style={{ color: f.level === "good" ? "var(--green)" : "var(--yellow)" }}>●</span> {f.text}</p>)}</div>
        <Section title={over?.mode === "stored" ? "Overview" : "Google overview"} right={<button className="btn-outline text-xs" data-testid="overview-btn" disabled={overBusy} onClick={() => overview(!!over)}>{overBusy ? <Spinner /> : over ? "Refresh" : "Get opinion"}</button>}>
          {over ? <div className="text-xs leading-relaxed" style={{ color: "var(--text-secondary)" }}><p className="whitespace-pre-wrap" style={{ overflowWrap: "anywhere" }}>{over.text}</p><p className="mt-2" style={muted}>{over.mode === "google" ? "Gemini with live Google Search" : over.note} · {dateTime(over.ts)}{arr(over.sources).map((s: any, i: number) => <a key={i} className="underline ml-2" href={s.uri} target="_blank" rel="noreferrer">{s.title}</a>)}</p></div> : <p className="text-xs" style={muted}>A written opinion on the whole portfolio from current Google results.</p>}
          {com?.consensusScore != null && <p className="text-xs mt-2">Model committee: <b>{com.consensusScore}/10</b></p>}
        </Section>
        <div className="grid sm:grid-cols-2 gap-4"><Section title="Sectors"><Bars rows={an.spread.sectors} /></Section><Section title="Where the risk comes from">{an.risk ? <Bars rows={arr(an.risk.contributions).map((c: any) => ({ name: c.symbol, weight: c.share }))} /> : <Empty>Not enough history.</Empty>}</Section></div>
        <div className="card grid grid-cols-2 sm:grid-cols-4 gap-4"><Stat label="Acts like" value={`${num(an.spread.effectiveHoldings, 1)}`} hint="equal holdings" /><Stat label="Correlation" value={num(an.risk?.averageCorrelation)} hint="average between holdings" /><Stat label="Beta to S&P 500" value={num(an.risk?.beta)} /><Stat label="A bad day" value={pct(an.risk?.badDay)} color="var(--red)" hint="average of the worst 5%" />{an.spread.markets.map((x: any) => <Stat key={x.name} label={x.name} value={pct(x.weight, 0)} />)}{an.spread.classes.slice(0, 2).map((x: any) => <Stat key={x.name} label={x.name.replace(/_/g, " ")} value={pct(x.weight, 0)} />)}</div>
        {arr(an.risk?.similar).length > 0 && <Section title="Nearly the same bet">{an.risk.similar.map((p: any) => <p key={p.a + p.b} className="text-xs py-0.5"><Sym s={p.a} /> <span style={muted}>and</span> <Sym s={p.b} /> <span className="mono" style={muted}>{num(p.corr)}</span></p>)}</Section>}
        {an.hedge && <Section title="Insurance with options"><div className="grid grid-cols-2 sm:grid-cols-4 gap-3"><Stat label="SPY put" value={num(an.hedge.strike, 0)} hint={`${an.hedge.months} months, 5% below`} /><Stat label="Per contract" value={usd(an.hedge.pricePerContract)} hint="model estimate" /><Stat label="Contracts needed" value={num(an.hedge.contractsNeeded)} /><Stat label="Cost / year" value={pct(an.hedge.yearlyCostPct)} hint="at that exact amount" /></div><p className="text-[12px] mt-2" style={muted}>{an.hedge.practical ? "One contract covers 100 shares; round to whole contracts." : `Not practical at this size: one contract covers ${usd(an.hedge.spot * 100)} of stock and rolling it costs about ${pct(an.hedge.oneContractCostPct)} a year. More bonds do the same job cheaper.`}</p></Section>}
      </>}

      {tab === "Accounts" && an && <Section title="Company accounts" subtitle="Last twelve months, from SEC filings. Empty means not reported.">
        <Table><thead><tr style={rowBorder}><Th>Security</Th><Th right>Revenue</Th><Th right>Growth</Th><Th right>Net margin</Th><Th right>P/E</Th><Th right>ROE</Th><Th right>Debt/eq.</Th><Th right>Free cash</Th><Th>Reports</Th></tr></thead><tbody>{an.securities.map((s: any) => { const f = s.fundamentals; return <tr key={s.symbol} style={rowBorder}><td className="px-3 py-2.5 text-xs"><Sym s={s.symbol} /></td>{f.available ? <><Td right mono>{big(f.revenue)}</Td><Td right mono color={signColor(f.revenueGrowth)}>{pct(f.revenueGrowth, 0, true)}</Td><Td right mono>{pct(f.netMargin, 0)}</Td><Td right mono>{num(f.pe, 1)}</Td><Td right mono>{pct(f.roe, 0)}</Td><Td right mono>{num(f.debtToEquity)}</Td><Td right mono>{big(f.freeCashFlow)}</Td><td className="px-2 text-[12px] whitespace-nowrap">{arr(f.filings).slice(0, 2).map((x: any) => <a key={x.url} href={x.url} target="_blank" rel="noreferrer" className="underline mr-2" style={{ color: "var(--accent-light)" }}>{x.form}</a>)}</td></> : <td colSpan={8} className="px-2 text-[12px]" style={muted}>{f.note}</td>}</tr>; })}</tbody></Table>
      </Section>}

      {tab === "News" && an && <Section title="News on your holdings" right={an.sentiment != null && <Badge tone={an.sentiment > 0.1 ? "green" : an.sentiment < -0.1 ? "red" : "neutral"}>{an.sentiment > 0.1 ? "Positive" : an.sentiment < -0.1 ? "Negative" : "Neutral"}</Badge>}>
        {arr(an.news).length === 0 ? <Empty>No stored news on these holdings in the last three weeks.</Empty> : <div className="space-y-2">{an.news.map((n: any, i: number) => <div key={i} className="flex gap-2 text-xs"><span style={{ color: signColor(n.score) }}>●</span><Sym s={n.symbol} className="w-28 shrink-0" /><a href={n.url || undefined} target="_blank" rel="noreferrer" className="hover:underline flex-1" style={{ color: "var(--text-secondary)" }}>{n.title} <span style={muted}>· {n.kind === "News" ? n.publisher : `${n.kind} post`} · {dateStr(n.published)}</span></a></div>)}</div>}
      </Section>}

      {buy && <BuyList id={id} name={t.name} onClose={() => setBuy(false)} />}
      {edit && <WeightEditor title={t.origin === "custom" ? "Edit portfolio" : "Edit a copy"} name={t.origin === "custom" ? t.name : `${t.name}, edited`} weights={t.weights} parentId={id} onClose={() => setEdit(false)} onSaved={(n) => { setEdit(false); onOpen(n); }} />}
    </div>
  );
}
