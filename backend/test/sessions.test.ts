import { expect, it } from "vitest";
import { freshSince, lastExpectedSession } from "../src/data/prices.js";

const at = (s: string) => new Date(s + "Z");
it("asks for the day's own close once both markets are shut", () => {
  expect(lastExpectedSession(at("2026-12-23T20:05:00"))).toBe("2026-12-22");
  expect(lastExpectedSession(at("2026-12-23T22:30:00"))).toBe("2026-12-23");
  expect(lastExpectedSession(at("2026-12-26T23:00:00"))).toBe("2026-12-25");   // Saturday night: Friday
  expect(lastExpectedSession(at("2026-12-28T09:00:00"))).toBe("2026-12-25");   // Monday morning: Friday
});
it("does not let an afternoon fetch stand in for the close", () => {
  expect(freshSince(at("2026-12-23T22:30:00")).toISOString()).toBe("2026-12-23T22:00:00.000Z");
  expect(freshSince(at("2026-12-23T18:05:00")).toISOString()).toBe("2026-12-23T10:05:00.000Z");
  expect(freshSince(at("2026-12-24T02:00:00")).toISOString()).toBe("2026-12-23T22:00:00.000Z");
});
