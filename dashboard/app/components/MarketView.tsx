"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { api, arr, dateStr, errMsg, num, pct } from "@/lib/engine";
import { Badge, Empty, EquityChart, ErrorBox, Fresh, inputStyle, muted, rowBorder, Seg, signColor, Skeleton, Switch } from "./ui";
import { big, Logo, Star, Sym, useSymbols } from "./SymbolSheet";
import Heatmap, { SPANS, type Row, type Span } from "./Heatmap";
import { select } from "./SearchControls";

interface Series { symbol: string; name: string; group: string; members: string | null; fund: string | null; price: number | null; day: number | null; month: number | null; year: number | null; date: string | null }
interface Data { rows: Row[]; series: Series[]; updatedAt: string | null; held: string[]; members: { current?: Record<string, number>; checked?: string } }
const cash = (r: Pick<Row, "price" | "currency">) => (r.price == null ? "—" : `${r.currency === "USD" ? "$" : "₪"}${num(r.currency === "ILA" ? r.price / 100 : r.price)}`);
const INDEX: Record<string, { symbol: string; name: string }> = { sp500: { symbol: "^GSPC", name: "S&P 500" }, ndx: { symbol: "^NDX", name: "Nasdaq 100" }, il: { symbol: "TA35.TA", name: "Tel Aviv" } };
const Change = ({ x, d = 1 }: { x: number | null; d?: number }) => <span className="mono" style={{ color: signColor(x) }}>{x == null ? "—" : pct(x, d, true)}</span>;

// ---------- table ----------
type Col = "symbol" | "price" | Span | "cap" | "volume" | "pe" | "range";
const COLS: [Col, string, string][] = [["symbol", "Security", ""], ["price", "Price", ""], ["day", "Day", ""], ["week", "Week", "hidden md:table-cell"], ["month", "Month", "hidden sm:table-cell"], ["year", "Year", ""], ["cap", "Size", "hidden md:table-cell"], ["volume", "Volume", "hidden lg:table-cell"], ["pe", "P/E", "hidden lg:table-cell"], ["range", "In 52-week range", "hidden lg:table-cell"]];
const inRange = (r: Row) => (r.high != null && r.low != null && r.price != null && r.high > r.low ? Math.max(0, Math.min(1, (r.price - r.low) / (r.high - r.low))) : null);
const valueOf = (r: Row, c: Col): number | string | null => (c === "symbol" ? r.symbol : c === "range" ? inRange(r) : r[c]);
const GROUPS = [["all", "All"], ["mine", "My portfolios"], ["starred", "Starred"], ["sp500", "S&P 500"], ["ndx", "Nasdaq 100"], ["il", "Tel Aviv"], ["funds", "Funds"]] as const;
type Group = (typeof GROUPS)[number][0];

function TableView({ d, first }: { d: Data; first: Group }) {
  const { open, stars } = useSymbols(), [text, setText] = useState(""), [found, setFound] = useState<string[] | null>(null), [group, setGroup] = useState<Group>(first), [sector, setSector] = useState(""), [sort, setSort] = useState<{ c: Col; down: boolean } | null>(null), [n, setN] = useState(50), held = useMemo(() => new Set(d.held), [d.held]);
  useEffect(() => setGroup(first), [first]);
  useEffect(() => { const q = text.trim(); if (!q) { setFound(null); return; } let on = true; const t = setTimeout(() => api(`market/browse?limit=100&q=${encodeURIComponent(q)}`).then((x) => on && setFound(arr(x?.stocks).map((s: any) => s.symbol))).catch(() => on && setFound([])), 150); return () => { on = false; clearTimeout(t); }; }, [text]);
  useEffect(() => setN(50), [group, sector, found, sort]);
  const sectors = useMemo(() => [...new Set(d.rows.map((r) => r.sector))].sort(), [d.rows]);
  const rows = useMemo(() => {
    const at = found && new Map(found.map((s, i) => [s, i])), list = d.rows.filter((r) => (!at || at.has(r.symbol)) && (!sector || r.sector === sector) && (group === "all" || (group === "mine" ? held.has(r.symbol) : group === "starred" ? stars.includes(r.symbol) : group === "funds" ? r.kind === "etf" : r.index.includes(group))));
    if (at && !sort) return list.sort((a, b) => at.get(a.symbol)! - at.get(b.symbol)!);
    const s = sort ?? { c: "cap" as Col, down: true }, dir = s.down ? -1 : 1;
    return list.sort((a, b) => { const x = valueOf(a, s.c), y = valueOf(b, s.c); return x == null ? (y == null ? 0 : 1) : y == null ? -1 : x < y ? -dir : x > y ? dir : 0; });
  }, [d.rows, found, group, sector, sort, held, stars]);
  const by = (c: Col) => setSort((s) => (s?.c === c ? (s.down === (c !== "symbol") ? { c, down: !s.down } : null) : { c, down: c !== "symbol" }));
  const shown = sort ?? (found ? null : { c: "cap" as Col, down: true });   // largest first, or best match first while searching
  return <div className="space-y-3">
    <div className="flex gap-2 flex-wrap"><input aria-label="Search the market" data-testid="market-search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Name, ticker, or words such as oil or silver" style={{ ...inputStyle, flex: "1 1 220px" }} />
      <select aria-label="Sector" data-testid="sector" value={sector} onChange={(e) => setSector(e.target.value)} style={select}><option value="">All sectors</option>{sectors.map((s) => <option key={s}>{s}</option>)}</select>
      <select aria-label="Sort by" className="sm:hidden" value={sort ? `${sort.c}${sort.down ? "" : "-up"}` : ""} onChange={(e) => { const v = e.target.value; setSort(v ? { c: v.replace("-up", "") as Col, down: !v.endsWith("-up") } : null); }} style={select}><option value="">Largest first</option><option value="day">Day, best first</option><option value="day-up">Day, worst first</option><option value="month">Month, best first</option><option value="year">Year, best first</option><option value="year-up">Year, worst first</option></select></div>
    <div className="flex gap-1.5 overflow-x-auto sm:flex-wrap -mx-4 px-4 sm:mx-0 sm:px-0 pb-1">{GROUPS.map(([g, name]) => <button key={g} type="button" className="choice whitespace-nowrap" data-testid={`group-${g}`} aria-pressed={group === g} onClick={() => setGroup(g)}>{name}</button>)}</div>
    <div className="card !p-2 overflow-x-auto" data-testid="market-table">{rows.length === 0 ? <Empty>{group === "starred" && !stars.length ? "Star a security to see it here." : "Nothing found."}</Empty> : <table className="w-full"><thead><tr style={rowBorder}>{COLS.map(([c, name, hide]) => <th key={c} aria-sort={shown?.c === c ? (shown.down ? "descending" : "ascending") : undefined} className={`px-1.5 sm:px-3 py-2.5 text-[12px] whitespace-nowrap ${c === "symbol" ? "text-left" : "text-right"} ${hide}`} style={muted}><button type="button" data-testid={`sort-${c}`} onClick={() => by(c)} style={shown?.c === c ? { color: "var(--text)", fontWeight: 600 } : undefined}>{name}{shown?.c === c ? (shown.down ? " ↓" : " ↑") : ""}</button></th>)}</tr></thead>
      <tbody>{rows.slice(0, n).map((r) => { const k = inRange(r); return <tr key={r.symbol} data-testid={`row-${r.symbol}`} onClick={() => open(r.symbol)} className="cursor-pointer" style={rowBorder}>
        <td className="px-1.5 sm:px-3 py-2 text-xs"><div className="flex items-center gap-1.5 min-w-0"><span className="hidden sm:inline"><Star s={r.symbol} /></span><Logo s={r.symbol} size={28} /><div className="min-w-0"><span className="flex items-center gap-1.5"><Sym s={r.symbol} logo={false} />{held.has(r.symbol) && <span title="In my portfolios" aria-label="in my portfolios" className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: "var(--accent-light)" }} />}{r.stale ? <Badge tone="yellow">No current price</Badge> : r.viewOnly && <Badge>View only</Badge>}</span><span className="block truncate text-[12px] max-w-[104px] sm:max-w-[200px]" style={muted}>{r.name}</span></div></div></td>
        <td className="px-1.5 sm:px-3 py-2 text-xs text-right mono whitespace-nowrap" title={r.date ? `Price of ${r.date}` : undefined}>{cash(r)}</td>
        {(["day", "week", "month", "year"] as const).map((s) => <td key={s} className={`px-1.5 sm:px-3 py-2 text-xs text-right ${COLS.find(([c]) => c === s)![2]}`}><Change x={r[s]} /></td>)}
        <td className="px-3 py-2 text-xs text-right mono hidden md:table-cell">{r.cap == null ? "—" : `$${big(r.cap)}`}</td><td className="px-3 py-2 text-xs text-right mono hidden lg:table-cell" title={r.avgVolume ? `Average ${big(r.avgVolume)}` : undefined}>{big(r.volume)}</td><td className="px-3 py-2 text-xs text-right mono hidden lg:table-cell">{num(r.pe, 1)}</td>
        <td className="px-3 py-2 hidden lg:table-cell">{k != null && <span className="block relative h-1.5 w-20 ml-auto rounded-full" title={`${pct(k, 0)} of the way from the year’s low to its high`} style={{ background: "var(--fill-strong)" }}><span className="absolute w-2 h-2 -top-px rounded-full" style={{ left: `calc(${k * 100}% - 4px)`, background: "var(--text)" }} /></span>}</td></tr>; })}</tbody></table>}
      {rows.length > n && <button type="button" data-testid="more-rows" className="w-full py-3 text-xs font-semibold" style={{ color: "var(--accent-light)" }} onClick={() => setN(n + 100)}>Show more ({rows.length - n})</button>}</div>
    <p className="text-[12px]" style={muted}>{num(rows.length, 0)} shown. Size is the company’s value in dollars. View only means Autopilot does not buy it.</p>
  </div>;
}

// ---------- index page ----------
const YEARS = [[30, "1M"], [182, "6M"], [365, "1Y"], [1825, "5Y"]] as const;
function IndexPage({ d, id, go }: { d: Data; id: string; go: (h: string) => void }) {
  const ix = INDEX[id], s = d.series.find((x) => x.symbol === ix.symbol), [days, setDays] = useState<number>(365), [line, setLine] = useState<any[] | null>(null), [span, setSpan] = useState<Span>("day"), rows = useMemo(() => d.rows.filter((r) => r.index.includes(id) && !r.stale), [d.rows, id]), held = useMemo(() => new Set(d.held), [d.held]);
  useEffect(() => { let on = true; setLine(null); api(`market/history/${encodeURIComponent(ix.symbol)}?days=${days}`).then((x) => on && setLine(arr(x.points))).catch(() => on && setLine([])); return () => { on = false; }; }, [ix.symbol, days]);
  const moved = rows.filter((r) => r[span] != null).sort((a, b) => b[span]! - a[span]!), up = moved.filter((r) => r[span]! > 0).length, down = moved.filter((r) => r[span]! < 0).length;
  const list = (title: string, x: Row[]) => <div><h3 className="text-xs font-semibold mb-1">{title}</h3>{x.map((r) => <div key={r.symbol} className="flex items-center gap-2 py-1.5 text-xs" style={rowBorder}><Sym s={r.symbol} /><span className="truncate" style={muted}>{r.name}</span><span className="ml-auto"><Change x={r[span]} /></span></div>)}</div>;
  return <div className="space-y-4" data-testid={`index-${id}`}>
    <div className="card space-y-3"><div className="flex items-start gap-3 flex-wrap"><div><h2 className="text-sm font-semibold">{id === "il" ? "Tel Aviv 35" : ix.name}</h2><p className="stat-value !text-2xl">{num(s?.price, 0)}</p><p className="text-xs flex gap-3 mt-1"><span>Day <Change x={s?.day ?? null} /></span><span>Month <Change x={s?.month ?? null} /></span><span>Year <Change x={s?.year ?? null} /></span></p></div><span className="sm:ml-auto"><Seg label="Period" value={days} onChange={setDays} options={YEARS} /></span></div>
      {!line ? <Skeleton rows={1} height={220} /> : <EquityChart height={220} format={(v) => num(v, 0)} series={[{ name: ix.name, color: "var(--c1)", points: line }]} />}</div>
    <div className="card space-y-4"><div className="flex items-center gap-3 flex-wrap"><h2 className="text-sm font-semibold">{id === "il" ? `The ${rows.length} Tel Aviv stocks in the app` : `Its ${rows.length} companies`}</h2><span className="ml-auto"><Seg label="Change over" value={span} onChange={setSpan} testid={(x) => `index-span-${x}`} options={SPANS} /></span></div>
      <div data-testid="breadth"><div className="flex h-2 rounded-full overflow-hidden gap-0.5" aria-hidden="true"><span style={{ flex: up, background: "var(--green)" }} /><span style={{ flex: Math.max(0, moved.length - up - down), background: "var(--fill-strong)" }} /><span style={{ flex: down, background: "var(--red)" }} /></div><p className="flex justify-between text-xs mt-1.5"><span style={{ color: "var(--green)" }}>▲ {up} up</span><span style={{ color: "var(--red)" }}>{down} down ▼</span></p></div>
      <div className="grid sm:grid-cols-2 gap-x-8 gap-y-4">{list("Rose most", moved.slice(0, 5))}{list("Fell most", moved.slice(-5).reverse())}</div></div>
    <Heatmap rows={rows} held={held} span={span} />
    <button type="button" className="btn-outline text-xs" data-testid="index-table" onClick={() => go(`market/table/${id}`)}>See them in the table</button>
  </div>;
}

// ---------- commodities ----------
/** What one price buys. Wheat is quoted in cents. */
const UNIT: Record<string, [string, number]> = { "GC=F": ["an ounce", 1], "SI=F": ["an ounce", 1], "HG=F": ["a pound", 1], "CL=F": ["a barrel", 1], "BZ=F": ["a barrel", 1], "NG=F": ["per million BTU", 1], "ZW=F": ["a bushel", 100] };
function Commodities({ d }: { d: Data }) {
  const { open } = useSymbols(), row = (s: string) => d.rows.find((r) => r.symbol === s), own = d.series.filter((s) => s.group === "commodity"), linked = new Set(own.map((s) => s.fund)), broad = d.rows.filter((r) => r.sector === "Commodities" && r.kind === "etf" && !linked.has(r.symbol));
  const fund = (s: string) => { const r = row(s); return r && <button type="button" data-testid={`fund-${s}`} onClick={() => open(s)} className="flex items-center gap-2 w-full text-left text-xs rounded-xl px-3 py-2 hover-fill" style={{ background: "var(--fill)" }}><b>{s}</b><span className="truncate" style={muted}>{r.name}</span><span className="mono ml-auto">{cash(r)}</span><span className="w-16 text-right"><Change x={r.year} /></span></button>; };
  return <div className="space-y-4" data-testid="commodities"><p className="text-xs" style={muted}>The price of each commodity, and the fund that follows it. The two can drift far apart, because a fund has to keep renewing its contracts.</p>
    <div className="grid sm:grid-cols-2 gap-3">{own.map((s) => <div key={s.symbol} className="card !p-4 space-y-3"><div className="flex items-start gap-3"><div><h2 className="text-sm font-semibold">{s.name}</h2><p><span className="mono text-lg">${num(s.price == null ? null : s.price / (UNIT[s.symbol]?.[1] ?? 1))}</span> <span className="text-[12px]" style={muted}>{UNIT[s.symbol]?.[0]}</span></p></div><div className="ml-auto grid grid-cols-3 gap-3 text-[12px] text-right">{([["Day", s.day], ["Month", s.month], ["Year", s.year]] as const).map(([l, x]) => <span key={l}><span className="block" style={muted}>{l}</span><Change x={x} /></span>)}</div></div>{s.fund && fund(s.fund)}</div>)}</div>
    {broad.length > 0 && <div className="card !p-4 space-y-2"><h2 className="text-sm font-semibold">Baskets of several commodities</h2>{broad.map((r) => <div key={r.symbol}>{fund(r.symbol)}</div>)}</div>}
    <p className="text-[12px]" style={muted}>The figure beside a fund is its year. Autopilot may buy gold (GLD) and the broad basket DBC. Silver and copper were tested too and did not improve the result, so they are view only, like the rest.</p></div>;
}

// ---------- news ----------
function News() {
  const [news, setNews] = useState<any[] | null>(null), [all, setAll] = useState(false), [social, setSocial] = useState(false);
  useEffect(() => { let on = true; setNews(null); api(`market/news?limit=40${all ? "&scope=all" : ""}${social ? "&social=1" : ""}`).then((x) => on && setNews(arr(x?.articles))).catch(() => on && setNews([])); return () => { on = false; }; }, [all, social]);
  return <div className="space-y-4"><div className="flex items-center gap-x-4 gap-y-2 flex-wrap"><Seg label="Which news" value={all ? "all" : "mine"} onChange={(v) => setAll(v === "all")} testid={(v) => `news-${v}`} options={[["mine", "My portfolios"], ["all", "Everything"]] as const} /><span className="ml-auto"><Switch testid="social" label="Social posts" on={social} onChange={setSocial} /></span></div>
    {!news ? <Skeleton rows={4} height={40} /> : news.length === 0 ? <Empty>{all ? "No news in the last week." : "No news on your holdings in the last week."}</Empty> : <div className="card space-y-3" data-testid="news">{news.map((n) => <div key={n.title} className="flex gap-2 text-xs"><span style={{ color: signColor(n.sentiment) }}>●</span><div className="flex-1 min-w-0"><a href={n.url || undefined} target="_blank" rel="noreferrer" className="hover:underline" style={{ color: "var(--text)", overflowWrap: "anywhere" }}>{n.title}</a><p className="mt-0.5 flex items-center gap-2 flex-wrap text-[12px]" style={muted}><span className="px-1.5 rounded" data-testid="source" style={n.kind === "News" ? { background: "var(--fill)" } : { background: "var(--yellow-glow)", color: "var(--yellow)" }}>{n.kind === "News" ? n.publisher : `${n.kind} post`}</span>{dateStr(n.publishedAt)}{arr<string>(n.tickers).slice(0, 4).map((t) => <Sym key={t} s={t} />)}</p></div></div>)}</div>}
    <p className="text-[12px]" style={muted}>Only headlines that name the company or its ticker. The dot is green for good news and red for bad.</p></div>;
}

// ---------- page ----------
const VIEWS = [["table", "Table"], ["heatmap", "Heatmap"], ["commodities", "Commodities"], ["news", "News"]] as const;
/** `at` is what follows #market/: a view, an index, or table/<group>. */
export default function MarketView({ at, go }: { at: string; go: (h: string) => void }) {
  const [d, setD] = useState<Data | null>(null), [err, setErr] = useState<string | null>(null), [map, setMap] = useState<"sp500" | "ndx" | "il">("sp500"), [part, sub] = at.split("/"), index = part in INDEX ? part : null, view = index ? null : (VIEWS.find(([v]) => v === part)?.[0] ?? "table");
  const load = useCallback(() => { setErr(null); return api("market/table").then(setD).catch((e) => setErr(errMsg(e))); }, []);
  useEffect(() => { load(); const t = setInterval(load, 300_000); return () => clearInterval(t); }, [load]);
  const held = useMemo(() => new Set(d?.held ?? []), [d?.held]), strip = d?.series.filter((s) => s.group !== "commodity") ?? [];
  return <div className="space-y-4 fade-in">
    <div className="flex items-baseline gap-3 flex-wrap"><h1 className="text-2xl font-semibold">Market</h1><Fresh at={d?.updatedAt} /></div>
    <ErrorBox error={err} onRetry={load} />
    {!d ? !err && <Skeleton rows={5} height={64} /> : <>
      <div className="flex gap-2 overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0 pb-1" data-testid="strip">{strip.map((s) => { const to = s.symbol === "^TA125.TA" ? null : s.members, body = <><span className="block text-[12px] whitespace-nowrap" style={muted}>{s.name}</span><span className="block text-xs whitespace-nowrap"><b className="mono">{num(s.price, s.group === "index" ? 0 : 2)}</b> <Change x={s.day} /></span></>, cls = "text-left rounded-2xl px-3.5 py-2.5 shrink-0", st = { background: "var(--bg-card)", border: `1px solid ${index && s.members === index && to ? "var(--accent)" : "var(--border)"}` }; return to ? <button key={s.symbol} type="button" data-testid={`strip-${to}`} className={cls} style={st} onClick={() => go(`market/${to}`)}>{body}</button> : <div key={s.symbol} className={cls} style={st}>{body}</div>; })}</div>
      <Seg label="Market view" value={(view ?? "") as string} onChange={(v) => go(`market/${v}`)} testid={(v) => `market-${v}`} options={VIEWS} />
      {index ? <IndexPage key={index} d={d} id={index} go={go} /> : view === "heatmap" ? <Heatmap rows={d.rows.filter((r) => r.index.includes(map))} held={held}><Seg label="Which index" value={map} onChange={setMap} testid={(v) => `map-${v}`} options={[["sp500", "S&P 500"], ["ndx", "Nasdaq 100"], ["il", "Tel Aviv"]] as const} /></Heatmap>
        : view === "commodities" ? <Commodities d={d} /> : view === "news" ? <News /> : <TableView d={d} first={(GROUPS.find(([g]) => g === sub)?.[0] ?? "all") as Group} />}</>}
  </div>;
}
