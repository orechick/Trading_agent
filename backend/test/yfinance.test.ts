import { describe, expect, it } from "vitest";
import { cleanBars, dropOpenSession, makeYfinance } from "../src/data/yfinance.js";

const bars = (...c: number[]) => c.map((close, i) => ({ date: `2026-05-${String(i + 1).padStart(2, "0")}`, close }));
const closes = (b: { close: number }[]) => b.map((x) => Math.round(x.close * 100) / 100);

describe("yfinance", () => {
  it("brings a shekel-to-agorot switch to one unit", () => {
    expect(closes(cleanBars(bars(136.9, 136, 132.8, 13060, 13300)))).toEqual([13690, 13600, 13280, 13060, 13300]);
  });
  it("drops a short run of bad prints and keeps the rest", () => {
    expect(closes(cleanBars(bars(7963, 7662, 1066.49, 8355, 8689)))).toEqual([7963, 7662, 8355, 8689]);
  });
  it("keeps real crashes and real multiples", () => {
    expect(closes(cleanBars(bars(1633, 767, 922, 960)))).toEqual([1633, 767, 922, 960]);
    expect(closes(cleanBars(bars(10, 40, 41, 42, 43, 44, 45)))).toEqual([10, 40, 41, 42, 43, 44, 45]);
  });
  it("leaves out today's bar while a market is open", () => {
    const b = [{ date: "2026-12-21", close: 1 }, { date: "2026-12-22", close: 2 }];
    expect(dropOpenSession(b, new Date("2026-12-22T15:00:00Z"))).toHaveLength(1);
    expect(dropOpenSession(b, new Date("2026-12-22T22:30:00Z"))).toHaveLength(2);
  });
  it("shares one run between nearby requests and pauses when everything is refused", async () => {
    let runs = 0;
    const p = makeYfinance(async (r) => { runs++; return Object.fromEntries(r.map((x) => [x.symbol, x.symbol === "BAD" ? { error: "no data" } : { bars: [["2025-01-01", 1], ["2025-01-02", 2]] as [string, number][] }])); }, () => true);
    const [a, b, c] = await Promise.allSettled([p.history("A", "2025-01-02"), p.history("B", "2025-01-01"), p.history("BAD", "2025-01-01")]);
    expect([runs, (a as any).value.length, (b as any).value.length, c.status]).toEqual([1, 1, 2, "rejected"]);
    const q = makeYfinance(async (r) => Object.fromEntries(r.map((x) => [x.symbol, { error: "YFRateLimitError('Too Many Requests')" }])), () => true);
    await expect(q.history("A", "2025-01-01")).rejects.toThrow(/Too Many/);
    await expect(q.history("A", "2025-01-01")).rejects.toThrow(/paused/);
  });
});
