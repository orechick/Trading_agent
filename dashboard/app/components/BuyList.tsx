"use client";

import { useCallback, useEffect, useState } from "react";
import { api, arr, dateStr, errMsg, num, pct, usd } from "@/lib/engine";
import { ErrorBox, inputStyle, muted, Skeleton, Stat } from "./ui";
import { Modal, Sym } from "./SymbolSheet";

const cash = (x: number, c: string) => (c === "ILS" ? `₪${num(x, 0)}` : usd(x));
/** The portfolio as whole shares for the money at hand. It only lists; the investor places the orders. */
export default function BuyList({ id, name, onClose }: { id: number; name: string; onClose: () => void }) {
  const [d, setD] = useState<any>(null), [err, setErr] = useState<string | null>(null), [money, setMoney] = useState<{ usd: string; ils: string } | null>(null), [copied, setCopied] = useState(false);
  const load = useCallback((q = "") => { setErr(null); api(`portfolios/${id}/buylist${q}`).then((x) => { setD(x); setMoney((m) => m ?? { usd: String(x.money.usd), ils: String(x.money.ils) }); }).catch((e) => setErr(errMsg(e))); }, [id]);
  useEffect(() => load(), [load]);
  useEffect(() => { if (!money || !d || (Number(money.usd) === d.money.usd && Number(money.ils) === d.money.ils)) return; const t = setTimeout(() => load(`?usd=${Number(money.usd) || 0}&ils=${Number(money.ils) || 0}`), 400); return () => clearTimeout(t); }, [money, d, load]);
  const copy = async () => { try { await navigator.clipboard.writeText(arr(d.lines).map((l: any) => `${l.symbol}\t${l.shares}\t${l.currency} ${l.price.toFixed(2)}`).join("\n")); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { setErr("The list could not be copied."); } };
  const box = (k: "usd" | "ils", label: string) => <label className="text-xs">{label}<input inputMode="decimal" value={money?.[k] ?? ""} onChange={(e) => setMoney((m) => ({ ...m!, [k]: e.target.value }))} className="w-full mt-1 mono" style={inputStyle} /></label>;
  return <Modal title={<>What to buy<span className="block text-xs font-normal" style={muted}>{name}</span></>} onClose={onClose}><div className="space-y-4" data-testid="buylist">
    <ErrorBox error={err} onRetry={() => load()} />{!d && !err ? <Skeleton rows={4} height={44} /> : d && <>
      <div className="grid grid-cols-2 gap-3">{box("usd", "Dollars")}{box("ils", "Shekels")}</div>
      {d.convert && <div className="rounded-2xl p-3.5 text-xs" style={{ background: "var(--accent-glow)" }} data-testid="convert"><b>First exchange {cash(d.convert.pay, d.convert.from)} for {cash(d.convert.get, d.convert.to)}</b><span className="block" style={muted}>at {num(d.fx, 3)} shekels a dollar</span></div>}
      <div>{arr(d.lines).map((l: any) => <div key={l.symbol} className="flex items-center gap-3 py-2.5 text-xs" style={{ borderBottom: "1px solid var(--border)" }}><div className="min-w-0 flex-1"><Sym s={l.symbol} /><p className="text-[12px] truncate" style={muted}>{l.name}</p></div><div className="text-right mono"><p className="font-semibold">{num(l.shares, 0)} {l.shares === 1 ? "share" : "shares"}</p><p className="text-[12px]" style={muted}>{l.currency === "ILS" ? "₪" : "$"}{num(l.price)} each</p></div><div className="text-right mono w-20"><p>{cash(l.amount, l.currency)}</p><p className="text-[12px]" style={muted} title={`Target ${pct(l.target)}`}>{pct(l.actual)}</p></div></div>)}</div>
      {arr(d.tooExpensive).length > 0 && <p className="text-[12px]" style={muted}>One share costs more than its part of your money: {d.tooExpensive.map((x: any) => `${x.symbol} (${cash(x.price, x.currency)})`).join(", ")}.</p>}
      {arr(d.noPrice).length > 0 && <p className="text-[12px]" style={{ color: "var(--yellow)" }}>No price stored for {d.noPrice.join(", ")}.</p>}
      <div className="grid grid-cols-3 gap-3"><Stat label="Invested" value={usd(d.invested)} /><Stat label="Left, dollars" value={usd(d.left.usd)} /><Stat label="Left, shekels" value={cash(d.left.ils, "ILS")} /></div>
      <button className="btn-primary text-xs w-full" onClick={copy}>{copied ? "Copied" : "Copy list"}</button>
      <p className="text-[12px]" style={muted}>Closing prices of {dateStr(d.priceDate)} or later. Nothing is ordered: you place each order yourself, and prices will differ.</p></>}
  </div></Modal>;
}
