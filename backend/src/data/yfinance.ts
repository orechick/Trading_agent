import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Bar, PriceProvider } from "./providers.js";

const SCRIPT = fileURLToPath(new URL("./yf_history.py", import.meta.url));
export const python = () => process.env.YF_PYTHON || "/opt/yf/bin/python";
const BATCH = 60, PAUSE_MS = 30 * 60_000;

/**
 * Repairs two faults seen in Yahoo's Tel Aviv histories, neither of which can be a real move:
 * a switch between shekels and agorot (a one-day step of about 100x), and a few bars several
 * times off that return to the old level. Real crashes, such as -50% in a day, are left alone.
 */
export function cleanBars(input: Bar[]): Bar[] {
  let bars = input.filter((b) => Number.isFinite(b.close) && b.close > 0).sort((a, b) => a.date.localeCompare(b.date));
  const out: Bar[] = [];
  for (let i = 0; i < bars.length; i++) {
    const prev = out[out.length - 1];
    const r = prev ? bars[i].close / prev.close : 1;
    if (r > 3 || r < 1 / 3) {
      let back = -1;
      for (let k = i + 1; k <= i + 5 && k < bars.length; k++) if (Math.abs(bars[k].close / prev.close - 1) < 0.3) { back = k; break; }
      if (back > 0) { i = back - 1; continue; }
    }
    out.push(bars[i]);
  }
  // the newest bars carry the current unit, so older ones are brought to it
  bars = out;
  let scale = 1;
  const fixed = new Array<Bar>(bars.length);
  for (let i = bars.length - 1; i >= 0; i--) {
    if (i < bars.length - 1) {
      const r = bars[i + 1].close / bars[i].close;
      if (r > 70 && r < 140) scale *= 100; else if (r < 1 / 70 && r > 1 / 140) scale /= 100;
    }
    fixed[i] = scale === 1 ? bars[i] : { date: bars[i].date, close: bars[i].close * scale };
  }
  return fixed;
}

/** Today's bar is still moving until both markets have closed; storing it would force a full reload the next day. */
export function dropOpenSession(bars: Bar[], now = new Date()): Bar[] {
  const day = now.toISOString().slice(0, 10);
  return now.getUTCHours() >= 22 ? bars : bars.filter((b) => b.date < day);
}

type Reply = Record<string, { bars?: [string, number][]; error?: string }>;
type Runner = (requests: { symbol: string; from: string }[]) => Promise<Reply>;

/** Run one of the helper scripts next to this file: JSON in, JSON out. */
export function python3<T>(script: string, input: unknown): Promise<T> {
  return new Promise((resolve, reject) => {
    const p = spawn(python(), [script], { stdio: ["pipe", "pipe", "pipe"], timeout: 180_000 });
    let out = "", err = "";
    p.stdout.on("data", (d) => { out += d; });
    p.stderr.on("data", (d) => { err = (err + d).slice(-500); });
    p.on("error", reject);
    p.stdin.on("error", () => {});
    p.on("close", (code) => {
      if (code !== 0) return reject(new Error(`exit ${code}: ${err.trim().split("\n").pop() ?? ""}`));
      try { resolve(JSON.parse(out)); } catch { reject(new Error("unreadable reply")); }
    });
    p.stdin.end(JSON.stringify(input));
  });
}
const runPython: Runner = (requests) => python3<Reply>(SCRIPT, requests);
/** The next day each company reports results, where Yahoo knows it. */
export const earningsDates = (symbols: string[]): Promise<Record<string, string>> =>
  existsSync(python()) && symbols.length ? python3(fileURLToPath(new URL("./yf_calendar.py", import.meta.url)), symbols) : Promise.resolve({});

export interface RawRating { at: string; firm: string; to: string; from: string; action: string; target: number | null; before: number | null }
/** Rating changes by analyst firms since a day. `none` lists the symbols Yahoo has no analyst data for at all. */
export const analystRatings = (symbols: string[], since: string): Promise<{ data: Record<string, RawRating[]>; none: string[]; failed: Record<string, string>; newest?: string; rows?: number; sample?: unknown }> =>
  existsSync(python()) ? python3(fileURLToPath(new URL("./yf_ratings.py", import.meta.url)), { symbols, since }) : Promise.reject(new Error("yfinance is not installed here"));

/** Requests made close together share one Python process, and only one process runs at a time. */
export function makeYfinance(run: Runner = runPython, configured = () => existsSync(python())): PriceProvider {
  let waiting: { symbol: string; from: string; ok: (b: Bar[]) => void; fail: (e: Error) => void }[] = [];
  let busy = false, pausedUntil = 0;
  const flush = async () => {
    if (busy) return;
    busy = true;
    while (waiting.length) {
      const batch = waiting.splice(0, BATCH);
      try {
        const reply = await run(batch.map(({ symbol, from }) => ({ symbol, from })));
        const errors = batch.map((b) => reply[b.symbol]?.error ?? "");
        if (errors.every((e) => /rate ?limit|too many|429/i.test(e))) pausedUntil = Date.now() + PAUSE_MS;
        for (const b of batch) {
          const bars = dropOpenSession(cleanBars((reply[b.symbol]?.bars ?? []).map(([date, close]) => ({ date, close })))).filter((x) => x.date >= b.from);
          if (bars.length) b.ok(bars); else b.fail(new Error(reply[b.symbol]?.error ?? "no data"));
        }
      } catch (e) { for (const b of batch) b.fail(e instanceof Error ? e : new Error(String(e))); }
    }
    busy = false;
  };
  return {
    name: "yfinance",
    configured,
    history(symbol, from) {
      if (Date.now() < pausedUntil) return Promise.reject(new Error("paused (rate-limited)"));
      return new Promise((ok, fail) => { waiting.push({ symbol, from, ok, fail }); setTimeout(flush, 150); });
    },
  };
}
export const yfinance = makeYfinance();
