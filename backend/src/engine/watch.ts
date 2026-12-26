/**
 * What the investor should hear about without looking: a sharp drop, a new company report, results coming up, a
 * portfolio falling behind SPY, prices that stopped arriving, and a change of the followed portfolio. Each is told once.
 */
import webpush from "web-push";
import { q, q1, getSetting, setSetting } from "../db.js";
import { addDays, lastExpectedSession, today } from "../data/prices.js";
import { earningsDates } from "../data/yfinance.js";
import { refreshRatings } from "./ratings.js";
import type { Decision } from "./switching.js";
import { trackedSymbols, valuePortfolios } from "./valuation.js";
import { defaultName } from "./portfolios.js";
import { plainName } from "./strategies.js";
import { wealthAlerts } from "../wealth/view.js";

export interface Alert { kind: "drop" | "filing" | "earnings" | "behind" | "stale" | "decision" | "tax"; symbol: string; day: string; title: string; detail?: string | null; url?: string | null }
const pct = (x: number, d = 1) => `${(x * 100).toFixed(d)}%`;

/** A fall of 7%, or one of at least 3% that is far outside what the security usually does in a day. */
export function sharpDrop(closes: number[]): number | null {
  const n = closes.length; if (n < 2) return null;
  const r = closes.slice(1).map((c, i) => c / closes[i] - 1), last = r[r.length - 1], before = r.slice(0, -1).slice(-60);
  if (last <= -0.07) return last;
  if (last > -0.03 || before.length < 20) return null;
  const mean = before.reduce((a, b) => a + b, 0) / before.length, sd = Math.sqrt(before.reduce((a, b) => a + (b - mean) ** 2, 0) / before.length);
  return last < mean - 3 * sd ? last : null;
}

async function save(list: Alert[]): Promise<number> {
  let n = 0;
  for (const a of list) n += (await q(`INSERT INTO alerts (kind, symbol, day, title, detail, url) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id`, [a.kind, a.symbol, a.day, a.title, a.detail ?? null, a.url ?? null])).length;
  return n;
}

/** Runs after every price refresh. The nightly run also passes its decision, which adds reports and the earnings calendar. */
export async function watchHoldings(night?: { decision: Decision; name: string | null; targetId: number; waiting?: boolean }) {
  const symbols = await trackedSymbols(), out: Alert[] = [], t = today(), expected = lastExpectedSession();
  const bars = await q<{ symbol: string; date: string; close: number }>(`SELECT symbol, date::text AS date, close::float8 AS close FROM prices WHERE symbol = ANY($1) AND date >= $2::date ORDER BY symbol, date`, [symbols, addDays(t, -110)]);
  const by = new Map<string, typeof bars>(); for (const b of bars) { const l = by.get(b.symbol); if (l) l.push(b); else by.set(b.symbol, [b]); }
  for (const s of symbols) {
    const l = by.get(s) ?? [], last = l[l.length - 1]; if (!last) continue;
    const drop = last.date >= addDays(t, -4) ? sharpDrop(l.map((b) => b.close)) : null;
    if (drop != null) out.push({ kind: "drop", symbol: s, day: last.date, title: `${s} fell ${pct(-drop)}`, detail: `On ${last.date}` });
    if (last.date < addDays(expected, -7)) out.push({ kind: "stale", symbol: s, day: last.date, title: `No new price for ${s}`, detail: `The last one is from ${last.date}` });
  }
  const rows = await q<any>(`SELECT * FROM portfolio_targets WHERE archived_at IS NULL AND deleted_at IS NULL AND created_at < now() - interval '27 days'`), money = await valuePortfolios(rows);
  for (const r of rows) { const l = money.get(r.id)!, gap = l.spy == null ? 0 : l.ret - l.spy; if (l.days >= 20 && gap <= -0.05) out.push({ kind: "behind", symbol: String(r.id), day: `${t.slice(0, 7)}-01`, title: `${r.name ?? defaultName(r)} is ${(-gap * 100).toFixed(1)} points behind SPY`, detail: `${pct(l.ret)} since saved, SPY ${pct(l.spy!)}` }); }

  if (night) {
    const d = night.decision, cost = d.costUsd + d.taxUsd;
    if (d.action !== "keep") out.push({ kind: "decision", symbol: String(night.targetId), day: t, title: night.waiting ? `Autopilot asks: ${d.action === "switch" ? "switch to" : "update"} ${plainName(d.strategy)}?` : `${d.action === "update" ? "Updated" : d.action === "start" ? "Started with" : "Switched to"} ${plainName(d.strategy)}`, detail: `${d.reason}${cost >= 1 ? ` · about $${Math.round(cost)} in costs and tax on paper` : ""}` });
    const packet = await q1<{ evidence: any[] }>(`SELECT evidence FROM review_packets ORDER BY created_at DESC LIMIT 1`);
    for (const e of packet?.evidence ?? []) if (e.kind === "filing" && e.date) out.push({ kind: "filing", symbol: e.symbol, day: String(e.date).slice(0, 10), title: `${e.symbol} filed a report`, detail: String(e.text).split(":")[0].slice(0, 140), url: e.url ?? null });
    try { const f = await refreshRatings(); console.log("[analysts]", JSON.stringify({ ok: f.ok, asked: f.asked, covered: f.covered, added: f.added, error: f.error })); } catch (e) { console.warn("[analysts] skipped:", e instanceof Error ? e.message : e); }
    try {
      const stocks = (await q<{ symbol: string }>(`SELECT symbol FROM assets WHERE symbol = ANY($1) AND kind = 'stock'`, [symbols])).map((x) => x.symbol), dates = await earningsDates(stocks.slice(0, 80));
      if (Object.keys(dates).length) await setSetting("earnings", { at: new Date().toISOString(), dates });
    } catch (e) { console.warn("[alerts] earnings dates failed:", e); }
  }
  if (night) out.push(...await wealthAlerts(t).catch((e) => { console.warn("[wealth] alerts skipped:", e instanceof Error ? e.message : e); return []; }));
  const { dates } = await getSetting<{ dates: Record<string, string> }>("earnings", { dates: {} }), held = new Set(symbols);
  for (const [s, day] of Object.entries(dates)) if (held.has(s) && day >= t && day <= addDays(t, 7)) out.push({ kind: "earnings", symbol: s, day, title: `${s} reports results soon`, detail: `Expected on ${day}` });
  return { found: out.length, added: await save(out) };
}

export async function listAlerts() {
  const { dates } = await getSetting<{ dates: Record<string, string> }>("earnings", { dates: {} }), held = new Set(await trackedSymbols());
  const items = await q<any>(`SELECT id, kind, symbol, day::text AS day, title, detail, url, created_at, seen_at IS NOT NULL AS seen FROM alerts ORDER BY id DESC LIMIT 40`);
  return { items, unseen: items.filter((a) => !a.seen).length, upcoming: Object.entries(dates).filter(([s, d]) => held.has(s) && d >= today()).sort((a, b) => a[1].localeCompare(b[1])).slice(0, 8).map(([symbol, day]) => ({ symbol, day })) };
}
export const markSeen = () => q(`UPDATE alerts SET seen_at = now() WHERE seen_at IS NULL`);

// ---------- notifications to the phone or computer, also while the app is closed ----------
const SITE = process.env.PUBLIC_URL || "https://dashboard-production-3b096fe3.up.railway.app";
const HOSTS = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/;
/** The key pair that signs our notifications is made here once and stays on the server. */
async function vapid() {
  let k = await getSetting<{ publicKey: string; privateKey: string } | null>("vapid", null);
  if (!k) { await setSetting("vapid", webpush.generateVAPIDKeys()); k = (await getSetting<typeof k>("vapid", null))!; }
  return k;
}
export const pushKey = async () => (await vapid()).publicKey;
export async function addDevice(b: any) {
  const url = (() => { try { return new URL(String(b?.endpoint)); } catch { return null; } })(), keys = b?.keys;
  if (!url || url.protocol !== "https:" || !HOSTS.test(url.hostname) || typeof keys?.p256dh !== "string" || typeof keys?.auth !== "string") throw new Error("This browser's notification address is not recognised.");
  await q(`INSERT INTO push_devices (endpoint, keys) VALUES ($1, $2) ON CONFLICT (endpoint) DO UPDATE SET keys = EXCLUDED.keys`, [url.href, JSON.stringify({ p256dh: keys.p256dh, auth: keys.auth })]);
}
export const removeDevice = (endpoint: string) => q(`DELETE FROM push_devices WHERE endpoint = $1`, [endpoint]);
export async function notify(title: string, body: string, hash = ""): Promise<number> {
  const devices = await q<{ endpoint: string; keys: any }>(`SELECT endpoint, keys FROM push_devices`); if (!devices.length) return 0;
  const k = await vapid(); let sent = 0;
  for (const d of devices) try {
    await webpush.sendNotification(d, JSON.stringify({ title, body, hash }), { vapidDetails: { subject: SITE, ...k }, TTL: 43200, timeout: 15000 }); sent++;
  } catch (e: any) { if (e?.statusCode === 404 || e?.statusCode === 410) await removeDevice(d.endpoint); else console.warn("[push] failed:", e?.statusCode ?? String(e)); }
  return sent;
}
/** Nothing is sent at night: what the nightly run finds waits for the morning. */
export const awake = (now = new Date()) => { const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: "Asia/Jerusalem" }).format(now)); return h >= 8 && h < 22; };
export async function pushPending(now = new Date()) {
  if (!awake(now)) return null;
  const list = await q<any>(`UPDATE alerts SET pushed_at = now() WHERE pushed_at IS NULL RETURNING id, title, detail, seen_at, created_at`), fresh = list.filter((a) => !a.seen_at && Date.parse(a.created_at) > now.getTime() - 36 * 3600_000).sort((a, b) => a.id - b.id);
  if (!fresh.length) return null;
  return { alerts: fresh.length, sent: fresh.length === 1 ? await notify(fresh[0].title, fresh[0].detail ?? "", "home") : await notify(`${fresh.length} things about your portfolio`, fresh.slice(0, 4).map((a) => a.title).join("\n"), "home") };
}
