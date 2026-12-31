/**
 * One-off work on Google Cloud (Cloud Run Job) or from a terminal: npx tsx src/job.ts <what>
 *   nightly              the daily run, once per night however often it is started
 *   check                can this machine read Yahoo prices, Tel Aviv included?
 *   pull                 copy everything from the old server (OLD_URL; the same API_TOKEN) into an unused database
 *   save <file>          write an encrypted backup      restore <file>   load one into an unused database
 */
import "./env.js";
import { readFileSync, writeFileSync } from "node:fs";
import { claimNight, lastScheduledRun } from "./cron.js";
import { dbError, migrate, q } from "./db.js";
import { own, readTables, remote, seal, unseal, writeTables, type Table } from "./backup.js";

const need = (k: string) => { const v = process.env[k]; if (!v) throw new Error(`${k} is not set.`); return v; };
const ready = async () => { if (!(await migrate())) throw new Error(`Database: ${dbError()}`); };
const total = (d: Record<string, number>) => `${Object.keys(d).length} tables, ${Object.values(d).reduce((a, b) => a + b, 0)} rows`;
const replace = process.argv.includes("--replace");

const DO: Record<string, (arg?: string) => Promise<void>> = {
  async nightly() {
    await ready();
    if (!(await claimNight(lastScheduledRun().toISOString()))) { console.log("[job] this night was already started"); return; }
    const { seedUniverse } = await import("./data/universe.js"), { runCycle } = await import("./engine/cycle.js"), { loadLongHistory } = await import("./data/prices.js");
    await q(`UPDATE runs SET status = 'interrupted', finished_at = now() WHERE status = 'running' AND started_at < now() - interval '3 hours'`);
    await seedUniverse();
    await loadLongHistory().catch((e) => console.warn("[prices] early years:", e.message));
    const r = await runCycle({ trigger: "cron" });
    console.log(`[job] daily run ${r.ok ? "done" : "FAILED: " + r.error}`, JSON.stringify({ prices: r.steps?.prices && { updated: r.steps.prices.updated, failed: r.steps.prices.failedCount }, proposal: r.steps?.proposal }));
    if (!r.ok) throw new Error("The daily run failed.");
  },
  async check() {
    const { DEFAULT_UNIVERSE: UNIVERSE } = await import("./data/universe.js"), { yfinance } = await import("./data/yfinance.js"), from = new Date(Date.now() - 14 * 86400_000).toISOString().slice(0, 10);
    const pick = [...UNIVERSE.filter((a) => a.symbol.endsWith(".TA")), ...UNIVERSE.filter((a) => !a.symbol.endsWith(".TA")).slice(0, 60)];
    const r = await Promise.all(pick.map(async (a) => { try { return { s: a.symbol, n: (await yfinance.history(a.symbol, from)).length, e: "" }; } catch (e) { return { s: a.symbol, n: 0, e: e instanceof Error ? e.message : String(e) }; } }));
    for (const [name, il] of [["Tel Aviv", true], ["United States", false]] as const) {
      const g = r.filter((x) => x.s.endsWith(".TA") === il), ok = g.filter((x) => x.n > 3), bad = g.filter((x) => x.n <= 3);
      console.log(`YAHOO ${name}: ${ok.length} of ${g.length} answered${bad.length ? `. Missing: ${bad.slice(0, 8).map((x) => `${x.s} ${x.e.slice(0, 80)}`).join("; ")}` : ""}`);
      if (ok.length < g.length * 0.8) throw new Error(`Yahoo does not answer from here (${name}). Stop: the plan has to change.`);
    }
  },
  async pull() {
    await ready();
    console.log("[job] copied", total(await writeTables(readTables(remote(need("OLD_URL"), process.env.OLD_API_TOKEN || need("API_TOKEN"))), { replace })));
  },
  async save(file) {
    const all: Table[] = []; for await (const t of readTables(own)) all.push(t);
    writeFileSync(file!, seal(all, need("BACKUP_KEY")));
    console.log("[job] saved", total(Object.fromEntries(all.map((t) => [t.name, t.rows.length]))));
  },
  async restore(file) { await ready(); console.log("[job] restored", total(await writeTables(unseal(readFileSync(file!), need("BACKUP_KEY")), { replace }))); },
};

const [what, arg] = process.argv.slice(2), run = DO[what ?? ""];
if (!run || ((what === "save" || what === "restore") && !arg)) { console.error("Say what to do: nightly, check, pull, save <file> or restore <file>."); process.exit(2); }
run(arg).then(() => process.exit(0), (e) => { console.error("[job] FAILED:", e instanceof Error ? e.message : e); process.exit(1); });
