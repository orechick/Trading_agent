/**
 * Cloud Run gives the server a processor only while a request is open, and stops it when none is.
 * Work that outlives its request (a backtest) therefore opens a request to this same server and keeps it open
 * until the work is done. Timers do not run there either: Cloud Scheduler calls /api/tick instead.
 */
import type { Request, Response } from "express";

export const inCloud = () => !!process.env.K_SERVICE;
const work = new Set<Promise<unknown>>();
export const working = () => work.size > 0;
let holding = false;

/** Register long work. On Cloud Run, also keep the processor for it. */
export function keepAlive<T>(p: Promise<T>): Promise<T> {
  const w: Promise<unknown> = p.then(() => {}, () => {}).finally(() => work.delete(w));
  work.add(w);
  if (inCloud() && !holding) void hold();
  return p;
}
async function hold() {
  const base = process.env.SELF_URL;
  if (!base) { console.error("[cloud] SELF_URL is not set: long calculations will stall"); return; }
  holding = true;
  try {
    for (let miss = 0; work.size && miss < 5;) {
      try {
        const r = await fetch(`${base.replace(/\/$/, "")}/api/hold`, { method: "POST", headers: { "x-api-key": process.env.API_TOKEN ?? "" } });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        for await (const _ of r.body as any) { /* a dot now and then, so nobody closes the line */ }
        miss = 0;
      } catch (e) { miss++; console.warn("[cloud] hold:", e instanceof Error ? e.message : e); await new Promise((ok) => setTimeout(ok, 1000)); }
    }
  } finally { holding = false; if (work.size) setTimeout(() => { if (work.size && !holding) void hold(); }, 5000); }
}
/** Stays open while there is work, for at most 50 minutes: Cloud Run closes a request after 60. */
export async function holdRoute(_req: Request, res: Response, every = 15_000, max = 50 * 60_000) {
  res.setHeader("Content-Type", "text/plain"); res.write(".");
  const until = Date.now() + max;
  while (work.size && Date.now() < until && !res.destroyed) {
    let t: NodeJS.Timeout | undefined;
    await Promise.race([Promise.all(work), new Promise((ok) => { t = setTimeout(ok, every); })]);
    clearTimeout(t); res.write(".");
  }
  res.end();
}
