import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { breathe, countPages, inBackground } from "../src/engine/courtesy.js";

const page = (method = "GET") => { const res = new EventEmitter() as any; countPages({ method }, res, () => {}); return res; };
const took = async (f: () => Promise<unknown>) => { const t = performance.now(); await f(); return performance.now() - t; };

describe("long calculations and open pages", () => {
  it("waits for an open page, and only in a long calculation", async () => {
    const res = page(); setTimeout(() => { res.emit("finish"); res.emit("close"); }, 80);
    expect(await took(breathe)).toBeLessThan(40);                          // a page that calculates does not wait for itself
    const t = await took(() => inBackground(breathe)); expect(t).toBeGreaterThan(40); expect(t).toBeLessThan(300);
    expect(await took(() => inBackground(breathe))).toBeLessThan(40);      // counted out once, though both events fired
  });
  it("is not held up by a stuck page or by the request that started it", async () => {
    page("POST"); expect(await took(() => inBackground(breathe))).toBeLessThan(40);
    const res = page(); expect(await took(() => inBackground(breathe))).toBeLessThan(700); res.emit("close");
  });
});
