"use client";

import { useCallback, useEffect, useState } from "react";
import { api, arr, dateStr, dateTime, errMsg, num } from "@/lib/engine";
import { Badge, Empty, ErrorBox, inputStyle, muted, Note, rowBorder, Section, Spinner, Stat, Table, Td, Th } from "./ui";

const Dot = ({ ok }: { ok: boolean }) => <span className="inline-block w-2 h-2 rounded-full mr-2" style={{ background: ok ? "var(--green)" : "var(--red)" }} />;

function Row({ label, ok, detail }: { label: string; ok: boolean; detail?: React.ReactNode }) {
  return <div className="flex items-start justify-between gap-3 py-1.5 text-xs" style={rowBorder}><span style={{ color: "var(--text)" }}><Dot ok={ok} />{label}</span><span className="text-right" style={muted}>{detail}</span></div>;
}

export default function Settings() {
  const [status, setStatus] = useState<any>(null);
  const [health, setHealth] = useState<any>(null);
  const [universe, setUniverse] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [dbError, setDbError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [msg, setMsg] = useState<{ tone: "info" | "warn"; text: string } | null>(null);
  const [form, setForm] = useState({ symbol: "", name: "", kind: "stock", asset_class: "equity" });
  const [adding, setAdding] = useState(false);
  const [showSymbols, setShowSymbols] = useState(false);
  const [auth, setAuth] = useState<any>(null);
  const [backendAuth, setBackendAuth] = useState<boolean | null>(null);
  const [taxPct, setTaxPct] = useState("25");

  const load = useCallback(async () => {
    setLoading(true); setError(null); setDbError(null);
    try { setStatus(await api("system/status")); } catch (e) { setError(errMsg(e)); }
    const [h, u] = await Promise.allSettled([api("data/health"), api("universe")]);
    if (h.status === "fulfilled") setHealth(h.value); else setDbError(errMsg(h.reason));
    if (u.status === "fulfilled") setUniverse(arr(u.value?.assets));
    try { setAuth(await (await fetch("/api/auth/status", { cache: "no-store" })).json()); } catch { /* shown as unknown */ }
    try { setBackendAuth(!!(await (await fetch("/api/health", { cache: "no-store" })).json())?.services?.apiAuth); } catch { /* unknown */ }
    try { const p = (await api("profile"))?.profile; if (typeof p?.taxRate === "number") setTaxPct(String(Math.round(p.taxRate * 1000) / 10)); } catch { /* database off */ }
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  const refresh = async () => {
    setRefreshing(true); setMsg(null);
    try {
      const r = await api("data/refresh", { method: "POST", body: {} });
      const failed = arr<any>(r?.failed);
      setMsg({ tone: failed.length ? "warn" : "info", text: `Prices: ${num(r?.updated, 0)} updated, ${num(r?.upToDate, 0)} already up to date, ${failed.length} failed${failed.length ? ` (${failed.slice(0, 8).map((f) => `${f.symbol}: ${f.error ?? "no data"}`).join("; ")}${failed.length > 8 ? "…" : ""})` : ""}.` });
      await load();
    } catch (e) { setMsg({ tone: "warn", text: errMsg(e) }); }
    setRefreshing(false);
  };

  const add = async () => {
    if (!form.symbol.trim()) return;
    setAdding(true); setMsg(null);
    try {
      const r = await api("universe", { body: { ...form, symbol: form.symbol.trim().toUpperCase() } });
      setMsg({ tone: "info", text: `Added ${r?.asset?.symbol ?? form.symbol} with ${num(r?.prices?.rows, 0)} days of price history from ${r?.prices?.provider ?? "the provider"}.` });
      setForm({ symbol: "", name: "", kind: "stock", asset_class: "equity" });
      await load();
    } catch (e) { setMsg({ tone: "warn", text: errMsg(e) }); }
    setAdding(false);
  };

  const saveTax = async () => {
    const v = Number(taxPct);
    if (!Number.isFinite(v) || v < 0 || v > 60) { setMsg({ tone: "warn", text: "Enter a tax rate between 0 and 60 percent." }); return; }
    try { await api("profile", { method: "PUT", body: { taxRate: v / 100 } }); setMsg({ tone: "info", text: `Capital-gains tax rate saved as ${v}%. It is used from the next sweep or backtest.` }); }
    catch (e) { setMsg({ tone: "warn", text: errMsg(e) }); }
  };
  const signOut = async () => { await fetch("/api/auth/logout", { method: "POST" }); window.location.href = "/login"; };

  const remove = async (symbol: string) => {
    setMsg(null);
    try { await api(`universe/${encodeURIComponent(symbol)}`, { method: "DELETE" }); setMsg({ tone: "info", text: `${symbol} removed from the active universe (its price history is kept).` }); await load(); }
    catch (e) { setMsg({ tone: "warn", text: errMsg(e) }); }
  };

  const db = status?.db ?? {};
  const providers = arr<any>(status?.providers);
  const prov = (n: string) => !!providers.find((p) => p.name === n)?.configured;
  const llm = status?.llm ?? {};
  const claude = !!llm?.providers?.claude?.configured, gemini = !!llm?.providers?.gemini?.configured;
  const counts = status?.counts ?? {};
  const sources = arr<any>(status?.sources);
  const hp = arr<any>(health?.providers), hs = health?.summary ?? {}, symbols = arr<any>(health?.symbols);
  const active = universe.filter((a) => a.active !== false);

  const keys = [
    { name: "DATABASE_URL", ok: !!db.ready, required: true, why: "Postgres. Without it nothing is saved and the engine is off." },
    { name: "GOOGLE_AI_API_KEY", ok: gemini, required: true, why: "Gemini — scores headlines in bulk and is one of the two committee reviewers." },
    { name: "ANTHROPIC_API_KEY", ok: claude, required: false, why: "Claude — handles the complex tasks (final review, proposing strategies) and makes the committee two independent models. Without it Gemini does everything." },
    { name: "TWELVEDATA_API_KEY", ok: prov("twelvedata"), required: false, why: "Backup price source (800 calls/day free, includes Tel Aviv). Without it prices depend on Yahoo alone." },
    { name: "ALPHAVANTAGE_API_KEY", ok: prov("alphavantage"), required: false, why: "Optional: second backup price source and ready-made news sentiment (25 calls/day free)." },
    { name: "REDDIT_CLIENT_ID + REDDIT_CLIENT_SECRET", ok: null as boolean | null, required: false, why: "Optional: official Reddit API access. Without it Reddit is read through public RSS, which Reddit often blocks from cloud servers — check Reddit under source health." },
  ];

  return (
    <div className="space-y-6 fade-in">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-lg font-bold">Settings &amp; system status</h2>
          <p className="text-xs" style={muted}>What is connected, how fresh the data is, and which assets the engine manages. Your risk profile lives on the Portfolio tab.</p>
        </div>
        <button onClick={load} className="btn-outline flex items-center gap-2">{loading ? <><Spinner /> Checking…</> : "Re-check"}</button>
      </div>
      <ErrorBox error={error} onRetry={load} />
      {msg && <Note tone={msg.tone}>{msg.text}</Note>}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Section title="Connections">
          {status ? (
            <>
              <Row label="Database (Postgres)" ok={!!db.ready} detail={db.ready ? "connected" : db.configured ? String(db.error ?? "not reachable") : "DATABASE_URL is not set"} />
              {providers.map((p) => <Row key={p.name} label={`Price source: ${p.name}`} ok={!!p.configured} detail={p.configured ? "configured" : "no key"} />)}
              <Row label="LLM: Gemini" ok={gemini} detail={gemini ? llm?.providers?.gemini?.model : "no key"} />
              <Row label="LLM: Claude" ok={claude} detail={claude ? llm?.providers?.claude?.model : "no key"} />
              <div className="text-xs mt-3 space-y-1" style={muted}>
                <p>Bulk tasks (headline scoring) → {arr<string>(llm?.routing?.bulk).join(" → ") || "no provider"}</p>
                <p>Complex tasks (review, new strategies) → {arr<string>(llm?.routing?.complex).join(" → ") || "no provider"}</p>
                <p>Review committee members → {arr<string>(llm?.committee).join(" + ") || "none"}</p>
                {llm?.usage?.lastError && <p style={{ color: "var(--yellow)" }}>Last LLM error: {String(llm.usage.lastError).slice(0, 200)}</p>}
              </div>
            </>
          ) : <Empty>{loading ? "Loading…" : "Status unavailable."}</Empty>}
        </Section>

        <Section title="Keys to add in Railway" subtitle="Add these in Railway → backend service → Variables. Never paste a key into this app or a chat.">
          <div className="space-y-2">
            {keys.map((k) => (
              <div key={k.name} className="flex items-start gap-3 text-xs py-1.5" style={rowBorder}>
                <div className="shrink-0 pt-0.5">{k.ok === null ? <Badge>optional</Badge> : k.ok ? <Badge tone="green">set</Badge> : <Badge tone={k.required ? "red" : "yellow"}>{k.required ? "missing" : "not set"}</Badge>}</div>
                <div><p className="mono font-semibold" style={{ color: "var(--text)" }}>{k.name}</p><p style={muted}>{k.why}</p></div>
              </div>
            ))}
          </div>
        </Section>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Section title="Access" subtitle="Who can reach this system.">
          <Row label="Dashboard password" ok={!!auth?.loginEnabled} detail={auth?.loginEnabled ? "required to open this app" : "off — anyone with the link can open this app. Set DASHBOARD_PASSWORD on the dashboard service."} />
          <Row label="Backend API key" ok={!!backendAuth} detail={backendAuth ? "the backend refuses requests without the key" : "off — the backend URL answers anyone. Set API_TOKEN on the backend and BACKEND_API_TOKEN on the dashboard."} />
          <Row label="Dashboard holds the key" ok={!!auth?.backendKey} detail={auth?.backendKey ? "sent server-side only, never to the browser" : "not set"} />
          {auth?.loginEnabled && <button onClick={signOut} className="btn-outline mt-3" data-testid="signout-btn">Sign out</button>}
        </Section>
        <Section title="Tax" subtitle="Used for the after-tax figures. Israel charges 25% on real capital gains for most private investors; this is a simplification, not tax advice.">
          <div className="flex items-end gap-3">
            <div><label className="stat-label" htmlFor="tax-rate">Capital-gains tax, %</label><br /><input id="tax-rate" value={taxPct} onChange={(e) => setTaxPct(e.target.value)} inputMode="decimal" style={{ ...inputStyle, width: 90 }} className="mono mt-1" /></div>
            <button onClick={saveTax} className="btn-outline" data-testid="tax-save">Save</button>
          </div>
        </Section>
      </div>

      <Section title="What is stored">
        {status?.counts ? (
          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-4">
            <Stat label="Active assets" value={num(counts.assets, 0)} />
            <Stat label="Price rows" value={num(counts.price_rows, 0)} />
            <Stat label="Latest price" value={<span className="text-sm">{dateStr(counts.last_price_date)}</span>} />
            <Stat label="Strategies" value={num(counts.strategies, 0)} />
            <Stat label="Signals (14d)" value={num(counts.signals_14d, 0)} />
            <Stat label="Proposals" value={num(counts.targets, 0)} />
            <Stat label="Forecasts graded" value={num(counts.forecasts_graded, 0)} />
          </div>
        ) : <Empty>{db.ready === false ? "The database is not connected, so nothing is stored." : loading ? "Loading…" : "No counts available."}</Empty>}
        {status?.lastCycle && <p className="text-xs mt-4" style={muted}>Last daily cycle: #{status.lastCycle.id} <Badge tone={status.lastCycle.status === "done" ? "green" : status.lastCycle.status === "failed" ? "red" : "yellow"}>{status.lastCycle.status}</Badge> started {dateTime(status.lastCycle.started_at)}{status.cycleRunning ? " — running now" : ""}</p>}
      </Section>

      <Section title="Price data health" subtitle="Prices come only from real providers and are cached in the database. If every provider fails, the engine reports it — it never invents a price."
        right={<button onClick={refresh} disabled={refreshing} className="btn-outline flex items-center gap-2" style={refreshing ? { opacity: 0.6 } : undefined}>{refreshing ? <><Spinner /> Refreshing…</> : "Refresh prices"}</button>}>
        <ErrorBox error={dbError} />
        {health ? (
          <>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4">
              <Stat label="Symbols" value={num(hs.total, 0)} />
              <Stat label="With history" value={num(hs.withData, 0)} />
              <Stat label="Up to date" value={num(hs.fresh, 0)} hint={`expected session ${dateStr(health.expectedSession)}`} />
              <Stat label="Problems" value={num(arr(hs.noData).length + arr(hs.stale).length, 0)} color={arr(hs.noData).length + arr(hs.stale).length ? "var(--yellow)" : "var(--green)"} />
            </div>
            {arr<string>(hs.noData).length > 0 && <div className="mb-3"><Note tone="warn">No price history at all: {arr<string>(hs.noData).join(", ")}</Note></div>}
            {arr<string>(hs.stale).length > 0 && <div className="mb-3"><Note tone="warn">Out of date: {arr<string>(hs.stale).join(", ")}</Note></div>}
            <Table>
              <thead><tr style={rowBorder}><Th>Provider</Th><Th>Key</Th><Th right>Successes (48h)</Th><Th right>Failures (48h)</Th><Th>Last success</Th><Th>Last error</Th></tr></thead>
              <tbody>{hp.map((p) => <tr key={p.name} style={rowBorder}><Td color="var(--text)">{p.name}</Td><Td><Badge tone={p.configured ? "green" : "neutral"}>{p.configured ? "configured" : "no key"}</Badge></Td><Td right mono>{num(p.successes48h, 0)}</Td><Td right mono color={p.failures48h ? "var(--yellow)" : undefined}>{num(p.failures48h, 0)}</Td><Td>{dateTime(p.lastSuccess)}</Td><Td>{p.lastError ? String(p.lastError).slice(0, 120) : "—"}</Td></tr>)}</tbody>
            </Table>
            <button onClick={() => setShowSymbols((x) => !x)} className="text-xs underline mt-3" style={muted}>{showSymbols ? "Hide" : "Show"} per-symbol coverage ({symbols.length})</button>
            {showSymbols && (
              <div className="mt-2" style={{ maxHeight: 320, overflowY: "auto" }}>
                <Table>
                  <thead><tr style={rowBorder}><Th>Symbol</Th><Th right>Days</Th><Th>First</Th><Th>Last</Th><Th>Source</Th><Th>Fresh</Th></tr></thead>
                  <tbody>{symbols.map((s) => <tr key={s.symbol} style={rowBorder}><Td mono color="var(--text)">{s.symbol}</Td><Td right mono>{num(s.bars, 0)}</Td><Td mono>{dateStr(s.first)}</Td><Td mono>{dateStr(s.last)}</Td><Td>{s.source ?? "—"}</Td><Td><Badge tone={s.fresh ? "green" : "yellow"}>{s.fresh ? "yes" : "no"}</Badge></Td></tr>)}</tbody>
                </Table>
              </div>
            )}
          </>
        ) : !dbError && <Empty>{loading ? "Loading…" : "No data."}</Empty>}
      </Section>

      <Section title="News &amp; social sources">
        {sources.length ? (
          <Table>
            <thead><tr style={rowBorder}><Th>Source</Th><Th>Status</Th><Th right>Items</Th><Th>Last run</Th><Th>Problem</Th></tr></thead>
            <tbody>{sources.map((s) => <tr key={s.source} style={rowBorder}><Td color="var(--text)">{s.source}</Td><Td><Badge tone={s.ok ? "green" : "red"}>{s.ok ? "ok" : "failed"}</Badge></Td><Td right mono>{num(s.items, 0)}</Td><Td>{dateTime(s.ts)}</Td><Td>{s.error ?? "—"}</Td></tr>)}</tbody>
          </Table>
        ) : <Empty>No collection has run yet (Research → Collect now).</Empty>}
      </Section>

      <Section title={`Universe (${active.length} active)`} subtitle="The assets the engine may hold. A new symbol is only accepted if a price provider actually has history for it. Tel Aviv stocks use the .TA suffix (e.g. LUMI.TA).">
        <div className="flex items-end gap-2 flex-wrap mb-4">
          <div><label className="stat-label" htmlFor="u-sym">Symbol</label><br /><input id="u-sym" value={form.symbol} onChange={(e) => setForm({ ...form, symbol: e.target.value })} placeholder="e.g. NVDA" style={{ ...inputStyle, width: 120 }} className="mono mt-1" /></div>
          <div><label className="stat-label" htmlFor="u-name">Name</label><br /><input id="u-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Company or fund name" style={{ ...inputStyle, width: 220 }} className="mt-1" /></div>
          <div><label className="stat-label" htmlFor="u-kind">Type</label><br /><select id="u-kind" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })} style={inputStyle} className="mt-1">{["stock", "etf"].map((k) => <option key={k} value={k} style={{ background: "#14161f" }}>{k}</option>)}</select></div>
          <div><label className="stat-label" htmlFor="u-cls">Class</label><br /><select id="u-cls" value={form.asset_class} onChange={(e) => setForm({ ...form, asset_class: e.target.value })} style={inputStyle} className="mt-1">{["equity", "bond", "gold", "commodity", "reit"].map((k) => <option key={k} value={k} style={{ background: "#14161f" }}>{k}</option>)}</select></div>
          <button onClick={add} disabled={adding || !form.symbol.trim()} className="btn-primary flex items-center gap-2" style={adding || !form.symbol.trim() ? { opacity: 0.6 } : undefined}>{adding ? <><Spinner /> Checking prices…</> : "Add asset"}</button>
        </div>
        {universe.length ? (
          <div style={{ maxHeight: 420, overflowY: "auto" }}>
            <Table>
              <thead><tr style={rowBorder}><Th>Symbol</Th><Th>Name</Th><Th>Market</Th><Th>Type</Th><Th>Class</Th><Th right>Days</Th><Th>First</Th><Th>Last</Th><Th /></tr></thead>
              <tbody>{universe.map((a) => (
                <tr key={a.symbol} style={{ ...rowBorder, opacity: a.active === false ? 0.45 : 1 }}>
                  <Td mono color="var(--text)">{a.symbol}</Td><Td>{a.name}</Td><Td>{a.market}</Td><Td>{a.kind}</Td><Td>{a.asset_class}</Td>
                  <Td right mono color={a.history ? undefined : "var(--yellow)"}>{a.history ? num(a.history.rows, 0) : "none"}</Td><Td mono>{dateStr(a.history?.first)}</Td><Td mono>{dateStr(a.history?.last)}</Td>
                  <Td right>{a.active === false ? <span style={muted}>removed</span> : <button onClick={() => remove(a.symbol)} className="text-[11px] underline" style={{ color: "var(--red)" }}>Remove</button>}</Td>
                </tr>
              ))}</tbody>
            </Table>
          </div>
        ) : <Empty>{loading ? "Loading…" : "Universe unavailable (database not connected)."}</Empty>}
      </Section>
    </div>
  );
}
