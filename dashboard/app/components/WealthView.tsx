"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { api, arr, dateStr, errMsg, ils, num, pct, plainDay, usd } from "@/lib/engine";
import { Badge, EquityChart, ErrorBox, muted, rowBorder, Section, Seg, Skeleton, Stat, Switch, Table, Td, Th } from "./ui";
import { useSafety } from "./Safety";
import { Sym } from "./SymbolSheet";
import RealAccount from "./RealAccount";

type Tab = "overview" | "ibi" | "shares" | "tax";
const second = { color: "var(--text-secondary)" };
const SETS: Record<string, string> = { rsu: "Company shares (E*TRADE)", ibi: "IBI account and tax", networth: "Net worth, pension and loans" };
const RISK: [string, string, string][] = [["employer", "Company shares", "var(--c2)"], ["shares", "Other shares", "var(--c1)"], ["safe", "Bonds and cash", "var(--c3)"], ["unknown", "Not known", "var(--context)"]];
const KIND: Record<string, string> = { home: "Home", real_estate: "Property", pension: "Pension", gemel: "Gemel", study_fund: "Study fund", brokerage: "Brokerage", employer_shares: "Company shares", cash: "Cash", deposit: "Deposit", vehicle: "Vehicle", other: "Other", mortgage: "Mortgage", loan: "Loan", credit: "Credit" };
const PLAN: Record<string, string> = { "102-capital": "102, capital track", "102-income": "102, income track", "102-no-trustee": "102, no trustee", other: "Outside 102", unknown: "Track not known" };
const WHY: Record<string, string> = { lowest_tax: "lowest tax today", long_term_first: "24 months are over that day", next_year: "less tax than this year" };
/** The kind of a line, unless its name already says it. */
const kind = (x: any) => (x.name.toLowerCase().includes((KIND[x.category] ?? "").toLowerCase()) ? null : KIND[x.category]);
const short = (v: number) => (Math.abs(v) >= 1e6 ? `₪${(v / 1e6).toFixed(2)}M` : `₪${Math.round(v / 1000)}K`);
const Row = ({ a, b, strong, color }: { a: ReactNode; b: ReactNode; strong?: boolean; color?: string }) => <div className="flex justify-between gap-4 text-xs py-1.5" style={rowBorder}><span style={strong ? { fontWeight: 600 } : second}>{a}</span><span className="mono text-right" style={{ color: color ?? "var(--text)", fontWeight: strong ? 600 : 400 }}>{b}</span></div>;

/** What arrived, from when, and what is still open about it. */
function Data({ items, onErase }: { items: any[]; onErase?: () => void }) {
  const [open, setOpen] = useState<string | null>(null);
  return <Section title="Where this comes from" subtitle="Muse checks the statements and delivers the figures. No account passwords are stored here."><div data-testid="wealth-data">
    {items.map((d) => <div key={d.dataset} className="py-2 text-xs" style={rowBorder}><div className="flex items-center gap-3 flex-wrap"><span className="font-medium">{SETS[d.dataset]}</span><span className="ml-auto flex items-center gap-2" style={muted}>
      {d.asOf ? <>as of {dateStr(d.asOf)}{d.late && <Badge tone="yellow">Late</Badge>}{d.complete === false && <Badge tone="yellow">Partial</Badge>}{arr(d.warnings).length > 0 && <button className="underline" aria-expanded={open === d.dataset} onClick={() => setOpen(open === d.dataset ? null : d.dataset)}>{d.warnings.length} open point{d.warnings.length > 1 ? "s" : ""}</button>}</> : `not delivered yet, expected ${d.expected}`}</span></div>
      {open === d.dataset && <ul className="mt-2 space-y-1" style={muted}>{d.warnings.map((w: any, i: number) => <li key={i}><span className="mono">{w.path.replace(/^data\./, "")}</span> {w.problem}</li>)}</ul>}</div>)}
    {onErase && <button className="text-xs underline mt-3" style={{ color: "var(--red)" }} data-testid="wealth-erase" onClick={onErase}>Erase all wealth data</button>}
  </div></Section>;
}

function Overview({ d, onSettings }: { d: any; onSettings: (b: object) => Promise<void> }) {
  const o = d.overview, b = o.buckets, [limit, setLimit] = useState<number>(d.settings.limit), rule = d.rule, off: Record<string, string> = { no_rsu: "Starts when the company shares arrive.", no_networth: "Starts when the net worth arrives.", too_old: "Paused: the net worth is more than 120 days old." };
  const over = typeof d.risk.have === "number" && d.risk.have > d.risk.allows + 0.005, v = `${((limit - 0.02) / 0.28) * 100}%`;
  return <>
    {o.financial > 0 && <Section title="Where the risk is" subtitle={`${ils(o.financial)} in savings, pension and investments${b.property > 0 ? `. Home and other property, ${ils(b.property)}, are not in this bar` : ""}`}><div data-testid="wealth-risk">
      <div className="flex gap-[2px] h-3 rounded-full overflow-hidden" role="img" aria-label={RISK.map(([k, n]) => `${n} ${pct(b[k] / o.financial, 0)}`).join(", ")}>{RISK.filter(([k]) => b[k] > 0).map(([k, , c]) => <span key={k} style={{ width: `${(b[k] / o.financial) * 100}%`, background: c }} />)}</div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-3">{RISK.filter(([k]) => b[k] > 0).map(([k, n, c]) => <div key={k} className="text-xs"><span className="flex items-center gap-1.5" style={second}><i className="w-2 h-2 rounded-full" style={{ background: c }} />{n}</span><b className="mono text-sm">{pct(b[k] / o.financial, 0)}</b> <span className="mono" style={muted}>{ils(b[k])}</span></div>)}</div>
      {typeof d.risk.have === "number" && <p className="text-xs mt-4" style={second} data-testid="risk-line">Shares are {b.unknown > 0 ? "at least " : ""}{pct(d.risk.have, 0)} of this money. Risk level {d.risk.level} allows {pct(d.risk.allows, 0)}{over ? ", so a lower level in Build would fit better." : "."}</p>}
    </div></Section>}
    <Section title="Nightly picks" right={<Switch testid="wealth-use" on={d.settings.use} label="Use my total wealth" onChange={(use) => onSettings({ use })} />}><div className="text-xs space-y-3" data-testid="wealth-rule">
      <p style={second}>{!d.settings.use ? "The nightly portfolio ignores what you own elsewhere." : d.ruleOff ? off[d.ruleOff] : arr(rule?.avoid).length ? <>The nightly portfolio leaves out {rule.avoid.join(" and ")} and keeps shares that move with {rule.avoid.length > 1 ? "them" : "it"} to 15% together.</> : "No company is above your limit, so nothing is left out."}</p>
      <label className="flex items-center gap-3 flex-wrap"><span style={second}>Most in one company</span><input type="range" className="slider flex-1 min-w-[140px]" min={0.02} max={0.3} step={0.01} value={limit} style={{ "--v": v } as any} data-testid="wealth-limit" onChange={(e) => setLimit(Number(e.target.value))} onPointerUp={() => limit !== d.settings.limit && onSettings({ limit })} onKeyUp={() => limit !== d.settings.limit && onSettings({ limit })} /><b className="mono w-10 text-right">{pct(limit, 0)}</b></label>
    </div></Section>
    {arr(d.history).length > 1 && <Section title="Net worth"><EquityChart height={200} format={short} series={[{ name: "Net worth", color: "var(--c1)", points: d.history }]} /></Section>}
    <Section title={o.full ? "What you own and owe" : "What has arrived so far"}><div data-testid="wealth-lines">
      {arr(o.assets).map((a: any) => <Row key={a.id} a={<>{a.name} <span style={muted}>{[kind(a), a.live ? "from its own statement" : a.method === "estimate" ? "estimate" : null, !a.live && a.valuedOn && dateStr(a.valuedOn)].filter(Boolean).join(" · ")}</span></>} b={ils(a.valueIls)} />)}
      {arr(o.liabilities).map((l: any) => <Row key={l.id} a={<>{l.name} <span style={muted}>{[kind(l), l.annualRate != null && pct(l.annualRate, 2), l.monthlyPaymentIls != null && `${ils(l.monthlyPaymentIls)} a month`, l.endsOn && `until ${l.endsOn.slice(0, 4)}`].filter(Boolean).join(" · ")}</span></>} b={`-${ils(l.balanceIls)}`} color="var(--red)" />)}
      {o.full && <Row strong a="Net worth" b={ils(o.netWorth)} />}
    </div></Section>
  </>;
}

function Shares({ d }: { d: any }) {
  const r = d.rsu;
  if (!r) return <Section title="Company shares"><p className="text-xs" style={muted}>Not delivered yet.</p></Section>;
  const steps = arr(r.steps), tax = steps.reduce((a: number, s: any) => a + s.taxIls, 0), value = steps.reduce((a: number, s: any) => a + s.valueIls, 0);
  return <>
    <div className="grid sm:grid-cols-2 gap-3">{arr(r.companies).map((c: any) => <div key={c.symbol} className="card !p-4" data-testid="company"><div className="flex items-start gap-2"><Sym s={c.symbol} />{c.share != null && <span className="ml-auto"><Badge tone={c.share > d.settings.limit ? "yellow" : "neutral"}>{pct(c.share, 1)} of your money</Badge></span>}</div>
      <p className="text-xl font-semibold mono mt-3">{ils(c.valueIls)}</p><p className="text-[12px]" style={muted}>{num(c.held, 0)} shares held{c.unvested > 0 ? ` · ${num(c.unvested, 0)} still to vest, ${ils(c.unvestedIls)}` : ""}</p></div>)}</div>
    <Section title="What to sell, and when" subtitle={d.overview.full ? `To bring each company down to ${pct(d.settings.limit, 0)} of your money, cheapest tax first` : undefined}><div data-testid="sell-steps">
      {!d.overview.full ? <p className="text-xs" style={muted}>The plan needs your net worth, which has not arrived yet.</p> : steps.length === 0 && !r.notPlaced ? <p className="text-xs" style={second}>Nothing. Each company is within your limit.</p> : <>
        {steps.map((s: any, i: number) => <div key={i} className="flex items-center gap-x-4 gap-y-1 flex-wrap text-xs py-2.5" style={rowBorder}><Badge tone={s.when === "now" ? "accent" : "neutral"}>{s.when === "now" ? "Now" : `From ${plainDay(s.when)}`}</Badge><span><b className="mono">{num(s.shares, 0)}</b> <Sym s={s.symbol} /> <span style={muted}>{WHY[s.why]}</span></span>
          <span className="ml-auto mono text-right">{ils(s.valueIls)} <span className="block sm:inline sm:ml-3" style={muted}>tax {ils(s.taxIls)} ({pct(s.rate, 0)})</span></span></div>)}
        {steps.length > 0 && <p className="text-xs pt-3" style={second}>Together {ils(value)}, about {ils(tax)} in tax. You place the orders yourself.</p>}
        {r.notPlaced > 0 && <p className="text-xs pt-2" style={{ color: "var(--yellow)" }}>{num(r.notPlaced, 0)} more shares would have to go, but their tax cannot be estimated yet.</p>}</>}
    </div></Section>
    <Section title="Every block of shares" subtitle={r.taxIfAllSoldNow != null ? `Selling everything today would cost about ${ils(r.taxIfAllSoldNow)} in tax` : undefined}>
      <div className="sm:hidden">{arr(r.lots).map((l: any) => <div key={`${l.grantId}/${l.vestId}`} className="py-2.5 text-xs" style={rowBorder}><div className="flex justify-between gap-3"><span><b className="mono">{num(l.shares, 0)}</b> <Sym s={l.symbol} /></span><span className="mono">{ils(l.valueIls)}</span></div>
        <div className="flex justify-between gap-3 mt-1" style={muted}><span>vested {dateStr(l.vestedOn)} · {PLAN[l.plan]}</span>{l.missing ? <span style={{ color: "var(--yellow)" }}>needs the {l.missing}</span> : <span className="mono whitespace-nowrap">tax {ils(l.taxNow)} ({pct(l.rateNow, 0)})</span>}</div>
        {l.waiting && <p className="mt-1" style={second}>Lower tax from {plainDay(l.longFrom)}{l.waitSaves > 1 ? `, saves ${ils(l.waitSaves)}` : ""}</p>}</div>)}</div>
      <div className="hidden sm:block"><Table><thead><tr style={rowBorder}><Th>Company</Th><Th right>Shares</Th><Th right>Value</Th><Th right>Tax if sold today</Th><Th>Lower tax from</Th><Th right>Waiting saves</Th></tr></thead><tbody>{arr(r.lots).map((l: any) => <tr key={`${l.grantId}/${l.vestId}`} style={rowBorder} data-testid="lot">
        <td className="px-3 py-2.5 text-xs"><Sym s={l.symbol} /><span className="block text-[11px]" style={muted}>vested {dateStr(l.vestedOn)} · {PLAN[l.plan]}</span></td><Td right mono>{num(l.shares, 0)}</Td><Td right mono color="var(--text)">{ils(l.valueIls)}</Td>
        <td className="px-3 py-2.5 text-xs text-right">{l.missing ? <span style={{ color: "var(--yellow)" }}>needs the {l.missing}</span> : <span className="mono">{ils(l.taxNow)} <span style={muted}>{pct(l.rateNow, 0)}{l.averageEstimated ? " est." : ""}</span></span>}</td>
        <Td>{l.longFrom ? (l.waiting ? dateStr(l.longFrom) : <span style={{ color: "var(--green)" }}>reached</span>) : "—"}</Td><Td right mono>{l.waitSaves > 1 ? ils(l.waitSaves) : "—"}</Td></tr>)}</tbody></Table></div>
    </Section>
    {arr(r.upcoming).length > 0 && <Section title="Vesting next">{r.upcoming.map((u: any, i: number) => <Row key={i} a={<><span className="mono">{u.date}</span> · {num(u.shares, 0)} {u.symbol}{u.taxedAtVest && <span style={muted}> · taxed as salary that day</span>}</>} b={u.valueIls == null ? "—" : ils(u.valueIls)} />)}</Section>}
  </>;
}

function Tax({ d }: { d: any }) {
  const l = arr(d.ibi?.losses), rough = d.account?.saving, returns = arr(d.returns), end = `${d.year}-12-31`, left = Math.round((Date.parse(end) - Date.parse(d.day)) / 86400_000);
  return <>
    <Section title={`Losses that still lower your ${d.year} tax`} right={left <= 60 ? <Badge tone="yellow">{left <= 0 ? "Last day" : `${left} day${left === 1 ? "" : "s"} left`}</Badge> : undefined}><div data-testid="harvest">
      {!d.ibi ? <p className="text-xs" style={muted}>Needs the IBI account, which has not arrived yet.</p> : rough ? <div className="text-xs space-y-2" data-testid="rough-saving"><p style={second}>{rough.symbols.join(" and ")} {rough.symbols.length > 1 ? "are" : "is"} at a loss of {usd(rough.loss)}, and your gains so far this year are {usd(rough.gains)}. Selling by 31 December could save <b>up to about {ils(rough.savesIls)}</b>.</p>
        <p style={muted}>A rough upper figure. The exact one needs the purchase cost in shekels and IBI’s tax report. If a loss from an earlier year already covers these gains, it saves nothing.</p><p style={muted}>A similar fund instead of the same one keeps you invested and avoids the question of a sale made only for tax.</p></div>
        : l.length === 0 ? <p className="text-xs" style={second}>{arr(d.ibi.positions).some((x: any) => x.gainIls == null) ? "Some purchase costs are missing, so losses cannot be worked out yet." : "Nothing you hold at IBI is at a loss."}</p> : <>
        <p className="text-xs mb-2" style={second}>{d.ibi.taxableNow > 0 ? <>You have {ils(d.ibi.taxableNow)} of taxed gains and income this year. Selling these would save about <b>{ils(d.ibi.savesTotal)}</b>.</> : "You have no taxed gains this year, so selling at a loss saves nothing now. The loss can be carried forward if you file a return."}</p>
        {l.map((x: any, i: number) => <Row key={i} a={<>{x.symbol ? <Sym s={x.symbol} /> : x.name} <span style={muted}>loss {ils(-x.gainIls)}{x.currencyChecked ? "" : ", before currency effects"}</span></>} b={x.saves > 1 ? `saves ${ils(x.saves)}` : "carry forward"} color={x.saves > 1 ? "var(--green)" : "var(--text-muted)"} />)}
        <p className="text-[12px] mt-3" style={muted}>A similar fund instead of the same one keeps you invested and avoids the question of a sale made only for tax.</p></>}
    </div></Section>
    {returns.map((y: any) => !y.known ? <Section key={y.year} title={`Annual return ${y.year}`}><p className="text-xs" style={second} data-testid={`return-${y.year}`}>Needs IBI’s tax figures for the year: the tax already withheld, and form 867 once it is out.{y.shownLoss && ` IBI shows a loss for ${y.year}. It can lower tax in later years only if a filed return reported it.`}</p></Section> : <Section key={y.year} title={`Annual return ${y.year}`} subtitle={y.status ? (y.status === "final" ? "IBI’s yearly form is in" : `IBI figures to ${y.through}`) : "IBI figures are not in yet"} right={Math.abs(y.balance) >= 1 ? <Badge tone={y.balance > 0 ? "green" : "yellow"}>{y.balance > 0 ? `${ils(y.balance)} may come back` : `${ils(-y.balance)} may be due`}</Badge> : undefined}><div data-testid={`return-${y.year}`}>
      <Row a="Gains" b={ils(y.gains)} /><Row a="Losses" b={ils(-y.losses)} /><Row a="Dividends and interest" b={ils(y.income)} /><Row a={<>Losses from earlier years{!y.carriedInKnown && <span style={{ color: "var(--yellow)" }}> · not confirmed</span>}</>} b={ils(-y.carriedIn)} />
      <Row strong a="Taxed" b={ils(y.taxable)} /><Row a="Tax at 25%" b={ils(y.due)} /><Row a="Already withheld" b={ils(y.withheld)} />{y.foreignCredit > 0 && <Row a="Paid abroad" b={ils(y.foreignCredit)} />}
      {y.surtax > 1 && <Row a={<>Surtax{y.salary !== "known" && <span style={muted}> · salary {y.salary}</span>}</>} b={ils(y.surtax)} />}{y.carriedOut > 0 && <Row a="Loss left for next year, once you file" b={ils(y.carriedOut)} />}{y.saleProceeds != null && <Row a="Sales turnover" b={ils(y.saleProceeds)} />}
      {y.shareSales.salary > 0 && <Row a="Company shares taxed as salary" b={ils(y.shareSales.salary)} />}{y.shareSales.unknown > 0 && <p className="text-xs pt-2" style={{ color: "var(--yellow)" }}>{y.shareSales.unknown} sale(s) of company shares are missing here, because their tax track or value is not known.</p>}
    </div></Section>)}
  </>;
}

export default function WealthView({ at }: { at?: string }) {
  const [d, setD] = useState<any>(null), [err, setErr] = useState<string | null>(null), [tab, setTab] = useState<Tab>(at === "ibi" || at === "shares" || at === "tax" ? at : "overview"), { ask, toast } = useSafety();
  const load = useCallback(() => api("wealth").then((x) => { setD(x); setErr(null); }).catch((e) => setErr(errMsg(e))), []);
  useEffect(() => { load(); }, [load]);
  const settings = async (b: object) => { try { await api("wealth/settings", { method: "PUT", body: b }); await load(); } catch (e) { setErr(errMsg(e)); } };
  const erase = async () => { if (!(await ask({ title: "Erase all wealth data?", body: "Company shares, the IBI account, net worth and their history are removed from this app. This cannot be undone here, but Muse can deliver them again.", action: "Erase" }))) return; try { await api("wealth", { method: "DELETE" }); toast({ text: "All wealth data was erased." }); await load(); } catch (e) { setErr(errMsg(e)); } };
  if (!d) return err ? <ErrorBox error={err} onRetry={load} /> : <Skeleton rows={3} height={130} />;
  const o = d.overview, r = d.rsu;
  return <div className="space-y-4 fade-in" data-testid="wealth">
    <h1 className="sr-only">Wealth</h1><ErrorBox error={err ?? d.error ?? null} />
    {!d.ready ? <div className="card text-center !py-10" data-testid="wealth-empty"><p className="text-sm font-medium">Waiting for the first delivery</p><p className="text-xs mt-1 max-w-md mx-auto" style={muted}>Your company shares, IBI account, pension and loans will appear here, with what to sell, the tax, and picks that take all of it into account.</p></div> : <>
      <div className="card !p-6 flex items-end gap-6 flex-wrap" data-testid="wealth-hero"><div><p className="text-xs" style={muted}>{o.full ? "Net worth" : "Arrived so far"}</p><p className="stat-value !text-4xl mt-1">{ils(o.full ? o.netWorth : o.total)}</p>{o.full && <p className="text-xs mt-1.5" style={second}>{ils(o.total)} owned · {ils(o.debts)} owed</p>}</div>
        {r?.taxIfAllSoldNow > 1 && <div className="sm:ml-auto"><Stat label="Tax inside company shares" value={ils(r.taxIfAllSoldNow)} hint="if all were sold today" /></div>}</div>
      <Seg label="Wealth pages" value={tab} onChange={setTab} testid={(x) => `wealth-${x}`} options={[["overview", "Overview"], ["ibi", "IBI"], ["shares", "Company shares"], ["tax", "Tax"]] as const} />
      {tab === "overview" ? <Overview key={d.settings.limit} d={d} onSettings={settings} /> : tab === "ibi" ? <RealAccount a={d.account} /> : tab === "shares" ? <Shares d={d} /> : <Tax d={d} />}
      {(tab === "shares" || tab === "tax") && <details className="card !p-4 text-xs" data-testid="tax-notes"><summary className="cursor-pointer font-medium">Estimates for planning, not tax advice</summary><ul className="mt-3 space-y-1.5 list-disc pl-4" style={second}>
        {d.salary !== "known" && <li>{d.salary === "assumed" ? "Your salary is not known, so the highest bracket and the surtax are assumed." : "Your salary for the year is an estimate."}</li>}{arr<string>(d.notes).map((n) => <li key={n}>{n}</li>)}</ul>
        <p className="mt-3 flex gap-x-3 gap-y-1 flex-wrap">{arr(d.sources).map((s: any) => <a key={s.url} href={s.url} target="_blank" rel="noreferrer" className="underline" style={{ color: "var(--accent-light)" }}>{s.title}</a>)}</p></details>}
    </>}
    <Data items={arr(d.delivery)} onErase={d.ready ? erase : undefined} />
  </div>;
}
