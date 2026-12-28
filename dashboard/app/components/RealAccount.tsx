"use client";

import { useEffect, useState } from "react";
import { api, arr, ils, num, pct, plainDay, usd } from "@/lib/engine";
import { Badge, Empty, muted, rowBorder, Section, signColor, SpyBadge } from "./ui";
import { Sym } from "./SymbolSheet";

const money = (x: unknown, c: string) => (typeof x !== "number" ? "—" : c === "ILS" ? ils(x) : c === "USD" ? usd(x) : `${num(x, 0)} ${c}`);
const plus = (x: unknown, c: string) => (typeof x === "number" && Math.round(x) > 0 ? "+" : "") + money(x, c);
const second = { color: "var(--text-secondary)" };
const Since = ({ a }: { a: any }) => (a.since.days > 0 ? <span className="flex items-center gap-2 flex-wrap" data-testid="real-since"><span><b className="mono" style={{ color: signColor(a.since.ret) }}>{pct(a.since.ret, 2, true)}</b> since {plainDay(a.since.start)}</span><SpyBadge ret={a.since.ret} spy={a.since.spy} unit="" /></span> : <span style={muted} data-testid="real-since">Followed from {plainDay(a.asOf)}. The first result comes after the next close.</span>);
const Gap = ({ a }: { a: any }) => (a.gapIls ? <p className="text-xs" style={{ color: "var(--yellow)" }} data-testid="real-gap">{a.gapIls > 0 ? <>{ils(a.gapIls)} of this has no holding listed behind it, so it is not followed.</> : <>The listed holdings are worth {ils(-a.gapIls)} more than IBI’s total.</>}</p> : null);
const Holding = ({ p }: { p: any }) => <span className="min-w-0">{p.symbol ? <Sym s={p.symbol} /> : p.name} <span style={muted}>{num(p.quantity, p.quantity % 1 ? 2 : 0)} units</span></span>;

/** On Home, next to the paper portfolios but never mixed with them. */
export function RealAccountCard({ refresh, go }: { refresh: number; go: (h: string) => void }) {
  const [a, setA] = useState<any>(null);
  useEffect(() => { api("wealth/account").then((d) => setA(d.account)).catch(() => {}); }, [refresh]);
  if (!a) return null;
  return <section className="space-y-3" data-testid="real-account"><div className="flex items-center gap-2 flex-wrap"><h2 className="text-lg font-semibold">Real money</h2><span className="text-[12px]" style={muted}>The app only follows it. It never trades it.</span></div>
    <div className="card !p-4 cursor-pointer space-y-2.5" onClick={() => go("wealth/ibi")}>
      <div className="flex items-start gap-3"><div className="min-w-0 flex-1"><button className="text-sm font-semibold hover:underline text-left" onClick={(e) => { e.stopPropagation(); go("wealth/ibi"); }}>{a.name}</button><p className="text-[12px]" style={muted}>statement of {plainDay(a.asOf)}</p></div><p className="mono font-semibold text-lg leading-tight" data-testid="real-value">{ils(a.valueIls)}</p></div>
      {arr(a.positions).slice(0, 4).map((p: any, i: number) => <div key={i} className="flex items-center justify-between gap-3 text-xs"><Holding p={p} /><span className="mono text-right">{money(p.value, p.currency)} <span style={{ color: signColor(p.gain) }}>{pct(p.ret, 1, true)}</span></span></div>)}
      {a.positions.length > 4 && <p className="text-[12px]" style={muted}>+{a.positions.length - 4} more</p>}
      <div className="text-xs"><Since a={a} /></div><Gap a={a} /></div></section>;
}

/** The whole account, under Wealth. */
export default function RealAccount({ a }: { a: any }) {
  if (!a) return <Section title="IBI account"><p className="text-xs" style={muted}>Not delivered yet.</p></Section>;
  const cash = arr(a.cash), row = (k: string, l: React.ReactNode, r: React.ReactNode, strong = false) => <div key={k} className="flex justify-between gap-4 text-xs py-2" style={rowBorder}><span style={strong ? { fontWeight: 600 } : second}>{l}</span><span className="mono text-right" style={strong ? { fontWeight: 600 } : undefined}>{r}</span></div>;
  return <div className="space-y-4" data-testid="real-page">
    <Section title="IBI account" subtitle={`Statement of ${plainDay(a.asOf)}, checked by ${a.verifiedBy}`} right={<Badge tone="green">Real money</Badge>}><p className="stat-value !text-3xl">{ils(a.valueIls)}</p><p className="text-[12px] mt-1 mb-2" style={muted}>IBI’s own total that day was {ils(a.reportedIls)}. Prices since then are the app’s.</p><Gap a={a} /><div className="text-xs mt-3"><Since a={a} /></div></Section>
    <Section title="Holdings and cash">
      {a.positions.length === 0 && <Empty>No holdings.</Empty>}
      {arr(a.positions).map((p: any, i: number) => <div key={i} className="py-3 text-xs space-y-1.5" style={rowBorder} data-testid="real-holding"><div className="flex justify-between gap-3"><Holding p={p} /><b className="mono">{money(p.value, p.currency)}</b></div>
        <div className="flex justify-between gap-3 flex-wrap" style={muted}><span>paid {money(p.cost, p.currency)}{p.cost != null && p.quantity > 0 ? `, ${p.currency === "ILS" ? "₪" : p.currency === "USD" ? "$" : ""}${num(p.cost / p.quantity)} a unit` : ""} · {p.live ? `close of ${plainDay(p.priceDate)}` : "value from the statement"}</span><span className="mono" style={{ color: signColor(p.gain) }}>{plus(p.gain, p.currency)} ({pct(p.ret, 1, true)})</span></div></div>)}
      {cash.map((c: any) => row(`cash-${c.currency}`, `Cash in ${c.currency === "ILS" ? "shekels" : c.currency === "USD" ? "dollars" : c.currency}`, c.currency !== "ILS" && c.amount != null ? <>{c.currency === "USD" ? usd(c.amount, 2) : `${num(c.amount)} ${c.currency}`} <span style={muted}>{ils(c.amountIls)}</span></> : ils(c.amountIls)))}
      {a.gapIls !== 0 && row("gap", <span style={{ color: "var(--yellow)" }}>Not listed</span>, ils(a.gapIls))}{row("total", "Total", ils(a.valueIls), true)}
    </Section>
    {arr(a.realized).length > 0 && <Section title="Results already taken" subtitle="As IBI shows them, in their own currency. These are not tax figures."><div data-testid="real-realized">{a.realized.map((r: any) => <div key={`${r.year}${r.currency}`} className="py-2.5 text-xs" style={rowBorder}><div className="flex justify-between gap-3"><span className="font-medium">{r.year}</span><b className="mono" style={{ color: signColor(r.net) }}>{plus(r.net, r.currency)}</b></div>
      {(r.gains != null || r.note) && <p className="mt-1" style={muted}>{[r.gains != null && r.losses != null && `gains ${money(r.gains, r.currency)}, losses ${money(r.losses, r.currency)}`, r.note].filter(Boolean).join(" · ")}</p>}</div>)}</div></Section>}
  </div>;
}
