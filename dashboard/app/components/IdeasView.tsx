"use client";

import { useSafety } from "./Safety";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ago, api, arr, dateStr, errMsg, pct, usd } from "@/lib/engine";
import { Badge, Empty, ErrorBox, inputStyle, muted, rowBorder, Seg, signColor, Skeleton, Spinner, Table, Td, Th } from "./ui";
import { Modal, Sym } from "./SymbolSheet";
import WeightEditor from "./WeightEditor";

const term = (m: number) => (m < 12 ? `${m}m` : `${m / 12}y`);
const shortDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
const gap = (ret: unknown, spy: unknown) => (typeof ret === "number" && typeof spy === "number" ? ret - spy : null), pts = (x: number) => `${x > 0 ? "+" : ""}${(x * 100).toFixed(1)} pts`;
/** A return, and under it how far that is ahead of or behind SPY over the same days. */
function Versus({ ret, spy, same }: { ret: number | null | undefined; spy: number | null | undefined; same?: number | null }) {
  return <td className="px-3 py-2.5 text-right mono text-xs whitespace-nowrap"><span className="font-semibold" style={{ color: "var(--text)" }}>{pct(ret, 1, true)}</span>{gap(ret, spy) != null && <span className="block text-[11px]" data-testid="gap" title={`SPY ${pct(spy, 1, true)}`} style={{ color: signColor(gap(ret, spy)) }}>{pts(gap(ret, spy)!)}</span>}{gap(ret, same) != null && <span className="block text-[11px]" style={muted} title={`SPY and bonds with the same risk ${pct(same, 1, true)}`}>{pts(gap(ret, same)!)} same risk</span>}</td>;
}
const Point = ({ c }: { c: any }) => (c?.reached ? <Versus ret={c.ret} spy={c.spy} /> : <td className="px-3 py-2.5 text-right text-[11px] whitespace-nowrap" style={muted}>{c ? `due ${shortDate(c.due)}` : "—"}</td>);
const Source = ({ url, children }: { url?: string | null; children: React.ReactNode }) => (/^https?:/.test(url ?? "") ? <a href={url!} target="_blank" rel="noreferrer" className="underline">{children}</a> : <>{children}</>);

/** One mix on a phone: the same figures as the table row, without scrolling sideways. */
function MixCard({ r, months, onOpen, busy, adopt, remove, onCheck }: { r: any; months: number[]; onOpen: (id: number) => void; busy: number | null; adopt: (r: any) => void; remove: (r: any) => void; onCheck: (w: Record<string, number>) => void }) {
  const cell = (label: string, c: any) => <div key={label}><p className="text-[11px]" style={muted}>{label}</p>{c?.reached === false || !c ? <p className="text-xs" style={muted}>{c?.due ? `due ${shortDate(c.due)}` : "—"}</p> : <><p className="mono text-xs font-semibold">{pct(c.ret, 1, true)}</p>{gap(c.ret, c.spy) != null && <p className="mono text-[11px]" style={{ color: signColor(gap(c.ret, c.spy)) }}>{pts(gap(c.ret, c.spy)!)}</p>}</>}</div>;
  return <div className="card !p-4 text-xs"><div className="flex items-start gap-2"><span className="mono" style={muted}>{r.place ?? "—"}</span><div className="min-w-0 flex-1"><p className="font-semibold">{r.name}</p><p className="flex gap-x-2 flex-wrap text-[12px]">{Object.entries(r.weights as Record<string, number>).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([s, w]) => <span key={s} className="whitespace-nowrap"><Sym s={s} /> <span style={muted}>{pct(w, 0)}</span></span>)}</p></div>
    {r.adoptedId ? <button className="underline" style={{ color: "var(--accent-light)" }} onClick={() => onOpen(r.adoptedId)}>Open</button> : <button className="btn-outline text-xs" disabled={busy !== null} onClick={() => adopt(r)}>{busy === r.id ? <Spinner /> : "Watch"}</button>}{r.kind === "candidate" && <><button className="underline" style={muted} onClick={() => onCheck(r.weights)}>Check</button><button aria-label={`Remove ${r.name}`} className="px-1" style={muted} onClick={() => remove(r)}>✕</button></>}</div>
    <div className="grid grid-cols-3 gap-x-3 gap-y-2 mt-3">{cell("Since 2024", r.toDate && { ...r.toDate, reached: true })}{months.map((m, i) => cell(`First ${term(m)}`, r.checkpoints[i]))}<div><p className="text-[11px]" style={muted}>Worst drop</p><p className="mono text-xs">{pct(r.maxDrawdown)}</p></div></div>
    {r.missing.length > 0 && <p className="text-[11px] mt-2" style={{ color: "var(--yellow)" }}>Not ranked: no price at the start for {r.missing.slice(0, 3).join(", ")}</p>}</div>;
}

function Mixes({ onOpen, onCheck }: { onOpen: (id: number) => void; onCheck: (w: Record<string, number>) => void }) {
  const [d, setD] = useState<any>(null), [err, setErr] = useState<string | null>(null), [add, setAdd] = useState(false), [busy, setBusy] = useState<number | null>(null), [all, setAll] = useState(false);
  const { ask } = useSafety();
  const load = useCallback(() => { setErr(null); return api("board").then(setD).catch((e) => setErr(errMsg(e))); }, []);
  useEffect(() => { load(); }, [load]);
  const adopt = async (r: any) => { if (!(await ask({ title: `Watch “${r.name}”?`, body: "It is added to Watching on Home, on paper, from the latest closing prices. Autopilot stays as it is.", action: "Watch", safe: true }))) return; setBusy(r.id); setErr(null); try { onOpen((await api(`board/${r.id}/adopt`, { method: "POST" })).portfolioId); } catch (e) { setErr(errMsg(e)); setBusy(null); } };
  const remove = async (r: any) => { if (!(await ask({ title: `Remove “${r.name}”?`, body: "It leaves this list. A portfolio you already watch from it stays.", action: "Remove" }))) return; try { await api(`board/${r.id}`, { method: "DELETE" }); await load(); } catch (e) { setErr(errMsg(e)); } };
  // ranks are recounted over what is shown
  let n = 0; const rows = arr(d?.rows).filter((r: any) => all || r.kind === "candidate").map((r: any) => ({ ...r, place: r.rank ? ++n : null }));
  return <div className="space-y-3">
    <div className="flex items-center gap-4 flex-wrap text-xs">
      {d && <span style={muted}>Mixes suggested by others, all bought on {d.start}. Prices to {d.end}.</span>}
      <label className="flex gap-2 items-center"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} style={{ accentColor: "var(--accent)" }} />Compare with my portfolios</label>
      <button className="btn-primary text-xs ml-auto" data-testid="add-mix" onClick={() => setAdd(true)}>+ Add a mix</button>
    </div>
    <ErrorBox error={err} onRetry={load} />
    {!d && !err ? <Skeleton rows={4} height={64} /> : d && (rows.length === 0 ? <Empty>No mixes yet.</Empty> : <><div className="sm:hidden space-y-3" data-testid="board-cards">{rows.map((r: any) => <MixCard key={r.key} r={r} months={arr<number>(d.months)} onOpen={onOpen} busy={busy} adopt={adopt} remove={remove} onCheck={onCheck} />)}</div><div className="card !p-3 hidden sm:block" data-testid="board"><Table>
      <thead><tr style={rowBorder}><Th>#</Th><Th>Mix</Th><Th right>Since 2024</Th>{arr<number>(d.months).map((m) => <Th key={m} right>First {term(m)}</Th>)}<Th right>Worst drop</Th><Th /></tr></thead>
      <tbody>{d.spy && <tr data-testid="spy-row" style={{ ...rowBorder, background: "var(--fill)" }}><Td>—</Td><td className="px-3 py-2.5 text-xs"><Sym s="SPY" /> <span style={muted}>the yardstick</span></td><Td right mono color="var(--text)">{pct(d.spy.toDate?.ret, 1, true)}</Td>{arr<number>(d.months).map((m, i) => { const c = d.spy.checkpoints[i]; return c?.reached ? <Td key={m} right mono color="var(--text)">{pct(c.ret, 1, true)}</Td> : <Point key={m} c={c} />; })}<Td right mono>{pct(d.spy.maxDrawdown)}</Td><Td /></tr>}
      {rows.map((r: any) => <tr key={r.key} data-testid={`mix-${r.key}`} style={rowBorder}>
        <Td mono>{r.place ?? "—"}</Td>
        <td className="px-3 py-2.5 text-xs" style={{ minWidth: 190 }}><span className="flex items-center gap-2 flex-wrap"><b>{r.name}</b>{r.kind === "tracked" ? <Badge>Mine</Badge> : r.source && <Badge tone="accent"><Source url={r.url}>{r.source}</Source></Badge>}</span>
          <span className="flex gap-x-2 flex-wrap text-[12px] mt-0.5">{Object.entries(r.weights as Record<string, number>).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([s, w]) => <span key={s} className="whitespace-nowrap"><Sym s={s} /> <span style={muted}>{pct(w, 0)}</span></span>)}{Object.keys(r.weights).length > 4 && <span style={muted}>+{Object.keys(r.weights).length - 4}</span>}</span>
          {r.missing.length > 0 && <span className="block text-[11px] mt-0.5" style={{ color: "var(--yellow)" }}>Not ranked: no price at the start for {r.missing.slice(0, 3).join(", ")}{r.missing.length > 3 ? ` +${r.missing.length - 3}` : ""}</span>}</td>
        <Versus ret={r.toDate?.ret} spy={r.toDate?.spy} same={r.toDate?.same} />{arr<number>(d.months).map((m, i) => <Point key={m} c={r.checkpoints[i]} />)}<Td right mono>{pct(r.maxDrawdown)}</Td>
        <td className="px-3 py-2.5 text-right text-xs whitespace-nowrap">{r.adoptedId ? <button className="underline" style={{ color: "var(--accent-light)" }} onClick={() => onOpen(r.adoptedId)}>Open</button> : <button className="btn-outline text-xs" data-testid={`adopt-${r.id}`} disabled={busy !== null} onClick={() => adopt(r)}>{busy === r.id ? <Spinner /> : "Watch"}</button>}
          {r.kind === "candidate" && <button className="underline ml-3" style={muted} data-testid={`check-${r.id}`} onClick={() => onCheck(r.weights)}>Check</button>}{r.kind === "candidate" && <button aria-label={`Remove ${r.name}`} className="ml-2 px-1" style={muted} onClick={() => remove(r)}>✕</button>}</td>
      </tr>)}</tbody></Table></div></>)}
    <p className="text-[12px]" style={muted}>“First 3m” is the result three months after the start; “due” means that day has not come yet. The small figure is the gap to SPY in percentage points: green is ahead, red is behind. “Same risk” is the gap to SPY and bonds mixed to swing as much as the mix did. Each mix is bought at the start and rebalanced monthly, in dollars with dividends. Mixes chosen after the window began already knew part of it, so their rank flatters them.</p>
    {add && <WeightEditor title="Add a mix someone suggested" hint="For your own idea, use Build, My own mix." weights={{}} onSubmit={async (b) => { await api("board", { body: b }); setAdd(false); await load(); }} onClose={() => setAdd(false)} />}
  </div>;
}

const BLANK = { symbol: "", analyst: "", firm: "", url: "", recommendedOn: "", note: "" };
function PickForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const today = new Date().toISOString().slice(0, 10), [f, setF] = useState({ ...BLANK, recommendedOn: today }), [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const save = async (e: FormEvent) => { e.preventDefault(); setBusy(true); setErr(null); try { await api("picks", { body: f }); onSaved(); } catch (x) { setErr(errMsg(x)); setBusy(false); } };
  const field = (k: keyof typeof BLANK, label: string, p: object = {}) => <label className="block text-xs font-semibold">{label}<input name={k} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} style={{ ...inputStyle, width: "100%", marginTop: 4 }} {...p} /></label>;
  return <Modal title="Log a recommendation" onClose={onClose}><form onSubmit={save} className="space-y-3" data-testid="pick-form">
    <div className="grid grid-cols-2 gap-3">{field("symbol", "Ticker", { required: true, maxLength: 15, placeholder: "NVDA, LUMI.TA", autoFocus: true })}{field("recommendedOn", "Recommended on", { type: "date", required: true, max: today })}{field("analyst", "Analyst", { maxLength: 80 })}{field("firm", "Firm", { maxLength: 80 })}</div>
    {field("url", "Link", { type: "url", required: true, placeholder: "https://" })}{field("note", "Note", { maxLength: 500 })}
    <ErrorBox error={err} /><button className="btn-primary text-xs w-full" disabled={busy}>{busy ? <Spinner /> : "Save"}</button></form></Modal>;
}

const Hit = ({ s }: { s: any }) => <td className="px-3 py-2.5 text-right mono text-xs whitespace-nowrap">{s?.of ? <><b>{pct(s.hits / s.of, 0)}</b> <span style={muted}>{s.hits}/{s.of}</span><span className="block text-[11px]" style={{ color: signColor(s.excess) }}>{pct(s.excess, 1, true)}</span></> : <span style={muted}>—</span>}</td>;

const RATING = { buy: ["Buy", "green"], hold: ["Hold", "neutral"], sell: ["Sell", "red"] } as const, ACTION: Record<string, string> = { new: "started coverage", up: "upgraded", down: "downgraded" };
/** Where the log comes from, and what it cannot cover, in plain words. */
function Feed({ feed, busy, onRefresh }: { feed: any; busy: boolean; onRefresh: () => void }) {
  const none = arr<string>(feed?.none), other = none.filter((s) => !s.endsWith(".TA")), late = feed?.newest && Date.now() - Date.parse(feed.newest) > 10 * 86400000;
  return <div className="card !p-4 text-xs space-y-1.5" data-testid="feed"><div className="flex items-center gap-3 flex-wrap"><b>Filled every night</b>{feed && <span style={muted}>{ago(feed.at)}</span>}<button className="underline ml-auto" style={muted} data-testid="feed-refresh" disabled={busy} onClick={onRefresh}>{busy ? <Spinner /> : "Update now"}</button></div>
    {!feed ? <p style={{ color: "var(--text-secondary)" }}>The first update has not run yet.</p> : <ul className="space-y-1.5" style={{ color: "var(--text-secondary)" }}>
      <li><b>Yahoo Finance:</b> {feed.ok ? <>ratings on the US stocks in your portfolios and the week’s picks, {feed.covered} of {feed.asked} covered.{feed.newest && <span style={late ? { color: "var(--yellow)" } : undefined}> Its latest is from {dateStr(feed.newest)}{late ? ", so it is behind" : ""}.</span>}</> : <span style={{ color: "var(--yellow)" }}>did not answer in the last update ({feed.error}). What was logged before is shown.</span>}</li>
      <li><b>News headlines:</b> any stock, when a headline names the firm and a rating or price target.</li></ul>}
    <p style={muted}>No free source lists ratings for Tel Aviv stocks or funds{other.length ? `, and Yahoo has none for ${other.slice(0, 4).join(", ")}${other.length > 4 ? ` +${other.length - 4}` : ""}` : ""}. They appear only when a headline names them, or when you add them.</p></div>;
}

function Picks() {
  const [d, setD] = useState<any>(null), [err, setErr] = useState<string | null>(null), [add, setAdd] = useState(false), [busy, setBusy] = useState(false), [show, setShow] = useState<"all" | "buy" | "sell" | "hold">("all"), [n, setN] = useState(20), [firms, setFirms] = useState(false);
  const load = useCallback(() => { setErr(null); return api("picks").then(setD).catch((e) => setErr(errMsg(e))); }, []);
  useEffect(() => { load(); }, [load]);
  const { ask } = useSafety();
  const remove = async (p: any) => { if (!(await ask({ title: `Remove this ${p.symbol} recommendation?`, body: "It will no longer count in the hit rate.", action: "Remove" }))) return; try { await api(`picks/${p.id}`, { method: "DELETE" }); await load(); } catch (e) { setErr(errMsg(e)); } };
  const refresh = async () => { setBusy(true); setErr(null); try { await api("picks/refresh", { method: "POST" }); await load(); } catch (e) { setErr(errMsg(e)); } setBusy(false); };
  const months = arr<number>(d?.months), who = (x: any) => [x.analyst, x.firm].filter(Boolean).join(", "), kind = (p: any) => (p.rating ?? (p.auto ? null : "buy")) as keyof typeof RATING | null;
  const list = arr(d?.picks).filter((p: any) => show === "all" || kind(p) === show), scored = arr(d?.analysts).filter((a: any) => a.now.of > 0 || a.at.some((x: any) => x.of > 0));
  return <div className="space-y-4">
    <div className="flex items-center gap-3 flex-wrap text-xs"><Seg label="Ratings shown" value={show} onChange={(v) => { setShow(v); setN(20); }} testid={(v) => `rating-${v}`} options={[["all", "All"], ["buy", "Buy"], ["hold", "Hold"], ["sell", "Sell"]] as const} />{d?.asOf && <span style={muted}>Prices to {d.asOf}</span>}<button className="btn-primary text-xs ml-auto" data-testid="add-pick" onClick={() => setAdd(true)}>+ Log recommendation</button></div>
    <ErrorBox error={err} onRetry={load} />
    {!d && !err ? <Skeleton rows={4} height={64} /> : d && <><Feed feed={d.feed} busy={busy} onRefresh={refresh} />{list.length === 0 ? <Empty>{d.picks.length ? "None with this rating." : "Nothing is logged yet. The next nightly run adds the ratings of the last 90 days."}</Empty> : <>
      <div className="card !p-3" data-testid="picks"><Table>
        <thead><tr style={rowBorder}><Th>Recommendation</Th><Th>Rating</Th><Th right>Entry</Th><Th right>So far</Th>{months.map((m) => <Th key={m} right>{term(m)}</Th>)}<Th /></tr></thead>
        <tbody>{list.slice(0, n).map((p: any) => { const k = kind(p), r = k && RATING[k]; return <tr key={p.id} data-testid={`pick-${p.id}`} style={rowBorder}>
          <td className="px-3 py-2.5 text-xs" style={{ minWidth: 170 }}><Sym s={p.symbol} /> <span style={muted}>{p.name !== p.symbol ? p.name : ""}</span><span className="block text-[12px]" title={p.note ?? undefined}><Source url={p.url}>{who(p)}</Source> <span style={muted}>· {dateStr(p.recommendedOn)}</span></span></td>
          <td className="px-3 py-2.5 text-xs whitespace-nowrap">{r ? <Badge tone={r[1]}>{r[0]}</Badge> : <span style={muted}>{p.grade ?? (p.target ? "Price target" : "—")}</span>}{(ACTION[p.action] || p.target) && <span className="block text-[11px] mt-1" style={muted}>{[ACTION[p.action], p.target ? `${r || p.grade ? "target " : ""}${p.targetBefore && p.targetBefore !== p.target ? `${usd(p.targetBefore)} → ` : ""}${usd(p.target)}` : null].filter(Boolean).join(" · ")}</span>}</td>
          <td className="px-3 py-2.5 text-right mono text-xs whitespace-nowrap">{p.entryPrice == null ? <span style={muted}>after the close</span> : <>{p.currency === "ILA" ? "₪" : "$"}{(p.currency === "ILA" ? p.entryPrice / 100 : p.entryPrice).toFixed(2)}<span className="block text-[11px]" style={muted}>{p.entryDate}</span></>}</td>
          {p.now ? <Versus ret={p.now.ret} spy={p.now.spy} /> : <Td right>—</Td>}{arr(p.checkpoints).map((c: any) => <Point key={c.months} c={c} />)}
          <td className="px-3 py-2.5 text-right"><button aria-label={`Remove ${p.symbol} recommendation`} className="px-1 text-xs" style={muted} onClick={() => remove(p)}>✕</button></td></tr>; })}</tbody></Table>
        {list.length > n && <button className="text-xs underline px-2 pt-2" style={muted} data-testid="more-picks" onClick={() => setN(n + 40)}>Show more ({list.length - n})</button>}
        <p className="text-[12px] px-2 pt-2" style={muted}>The small figure is the gap to SPY in percentage points. Entry is the first close after the recommendation. Returns are in dollars, with dividends.</p></div>
      {scored.length > 0 && <div className="card !p-3" data-testid="analysts"><h2 className="text-sm font-semibold px-2 pt-1 pb-2">Who was right</h2><Table>
        <thead><tr style={rowBorder}><Th>Analyst or firm</Th><Th right>Logged</Th><Th right>So far</Th>{months.map((m) => <Th key={m} right>{term(m)}</Th>)}</tr></thead>
        <tbody>{(firms ? scored : scored.slice(0, 8)).map((a: any) => <tr key={who(a)} style={rowBorder}><Td color="var(--text)">{who(a)}</Td><Td right mono>{a.picks}</Td><Hit s={a.now} />{arr(a.at).map((s: any) => <Hit key={s.months} s={s} />)}</tr>)}</tbody></Table>
        {scored.length > 8 && <button className="text-xs underline px-2 pt-2" style={muted} onClick={() => setFirms(!firms)}>{firms ? "Show fewer" : `Show all ${scored.length}`}</button>}
        <p className="text-[12px] px-2 pt-2" style={muted}>A buy is right when it beats SPY, a sell when it falls behind; a hold is not counted. Below each share is the average gap. A few weeks say little, and many of these stocks were picked by the app because they had risen, so judge by the later checkpoints.</p></div>}
    </>}</>}
    {add && <PickForm onClose={() => setAdd(false)} onSaved={() => { setAdd(false); load(); }} />}
  </div>;
}

export default function IdeasView({ onOpen, onCheck }: { onOpen: (id: number) => void; onCheck: (w: Record<string, number>) => void }) {
  const [view, setView] = useState<"mixes" | "analysts">("mixes");
  return <div className="space-y-4 fade-in">
    <div className="flex items-center gap-4 flex-wrap"><h1 className="text-2xl font-semibold">Ideas</h1>
      <Seg label="Which ideas" value={view} onChange={setView} testid={(v) => `ideas-${v}`} options={[["mixes", "Portfolios"], ["analysts", "Analysts"]] as const} /></div>
    <p className="text-xs !mt-2" style={muted}>What others recommend. An idea stays here until you press Watch.</p>
    {view === "mixes" ? <Mixes onOpen={onOpen} onCheck={onCheck} /> : <Picks />}
  </div>;
}
