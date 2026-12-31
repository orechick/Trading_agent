import http from "node:http";
import express from "express";
import { afterEach, describe, expect, it } from "vitest";
import { downloadToken, seal, unseal } from "../src/backup.js";
import { holdRoute, keepAlive, working } from "../src/cloud.js";
import { dueNow } from "../src/cron.js";

describe("encrypted backup", () => {
  const tables = [{ name: "a", rows: ['{"x":"שלום \\n 1.10"}', '{"x":null}'] }, { name: "empty", rows: [] }, { name: "b", rows: ["{}"] }];
  it("comes back exactly as it was", () => { expect(unseal(seal(tables, "key"), "key")).toEqual(tables); });
  it("shows nothing without the key and notices damage", () => {
    const f = seal(tables, "key"), broken = Buffer.from(f); broken[40] ^= 1;
    expect(f.includes(Buffer.from("table"))).toBe(false);
    expect(() => unseal(f, "other")).toThrow(/Wrong key/); expect(() => unseal(broken, "key")).toThrow(/damaged/); expect(() => unseal(Buffer.from("hello"), "key")).toThrow(/not an AutoTrader backup/);
  });
  it("downloads with a key that cannot open it", () => { const t = downloadToken("key"); expect(t).not.toBe("key"); expect(() => unseal(seal(tables, "key"), t)).toThrow(); });
});

describe("what a tick does", () => {
  const at = (s: string) => new Date(s), all = (t: string) => ({ quotes: t, prices: t, news: t });
  it("does everything the first time on a trading day", () => { expect(dueNow({}, at("2027-01-05T15:00:00Z"))).toEqual(["quotes", "prices", "news", "review", "push"]); });
  it("waits its turn", () => {
    expect(dueNow(all("2027-01-05T15:00:00Z"), at("2027-01-05T15:30:00Z"))).toEqual(["quotes", "review", "push"]);
    expect(dueNow(all("2027-01-05T15:00:00Z"), at("2027-01-05T17:00:00Z"))).toEqual(["quotes", "prices", "news", "review", "push"]);
  });
  it("leaves prices alone at night and on Saturday, but still delivers a late review", () => {
    expect(dueNow(all("2027-01-05T21:30:00Z"), at("2027-01-06T00:30:00Z"))).toEqual(["review", "push"]);
    expect(dueNow({}, at("2027-01-09T12:00:00Z"))).toEqual(["news", "review", "push"]);
  });
});

describe("work that outlives its request on Cloud Run", () => {
  let server: http.Server | undefined;
  afterEach(() => { server?.close(); delete process.env.K_SERVICE; delete process.env.SELF_URL; });
  it("keeps a request open until the work is done, also when the line drops", async () => {
    const app = express(); let opened = 0, open = 0, drop = true;
    app.post("/api/hold", (req, res) => { opened++; open++; res.once("close", () => open--); if (drop) { drop = false; res.write("."); setTimeout(() => res.destroy(), 30); return; } void holdRoute(req, res, 20); });
    server = app.listen(0); await new Promise((ok) => server!.once("listening", ok));
    process.env.K_SERVICE = "x"; process.env.SELF_URL = `http://localhost:${(server.address() as any).port}`;
    let finish!: () => void; const p = keepAlive(new Promise<void>((ok) => { finish = ok; }));
    await new Promise((ok) => setTimeout(ok, 1600)); expect(opened).toBe(2); expect(open).toBe(1); expect(working()).toBe(true);
    finish(); await p; await new Promise((ok) => setTimeout(ok, 120)); expect(open).toBe(0); expect(working()).toBe(false);
  });
});
