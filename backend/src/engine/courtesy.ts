/**
 * Long calculations share one thread with the pages. A page needs many short turns to load, so a calculation that
 * hands over only one turn at a time makes it wait for seconds. Here the calculation steps aside until open pages are served.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { keepAlive } from "../cloud.js";
import type { NextFunction, Request, Response } from "express";

const long = new AsyncLocalStorage<true>(), PAUSE_MS = 400; let open = 0;
/** Run something long that must not hold up the pages: a backtest, a news review or the nightly run. */
export const inBackground = <T>(f: () => Promise<T>): Promise<T> => keepAlive(long.run(true, f));
/** Counts the pages being served. Only reads count: a request that starts a calculation may wait for it. */
export function countPages(req: Pick<Request, "method">, res: Pick<Response, "once">, next: NextFunction) {
  if (req.method === "GET") { let there = true; open++; const gone = () => { if (there) { there = false; open--; } }; res.once("finish", gone); res.once("close", gone); }
  next();
}
/** Hand over control. In a long calculation, also wait for open pages, but never more than PAUSE_MS, so one stuck request cannot stop it. */
export async function breathe(): Promise<void> {
  await new Promise<void>((ok) => setImmediate(ok));
  if (!open || !long.getStore()) return;
  for (const until = Date.now() + PAUSE_MS; open && Date.now() < until;) await new Promise<void>((ok) => setTimeout(ok, 3));
}
