/**
 * Local development only: fills a dev database with the deterministic test fixture so the UI
 * can be exercised where real market data is unreachable. Never imported by the server.
 * Usage: DATABASE_URL=postgres://... npx tsx test/seed-dev.ts
 */
import { closeDb, migrate, q } from "../src/db.js";
import { setProviders } from "../src/data/providers.js";
import { seedUniverse } from "../src/data/universe.js";
import { refreshPrices } from "../src/data/prices.js";
import { fakeProvider } from "./fixtures.js";

if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "")) { console.error("Refusing to seed a non-local database."); process.exit(1); }
await migrate(); await seedUniverse();
setProviders([fakeProvider() as any]);
const r = await refreshPrices();
console.log(`prices: ${r.filter((x) => x.ok).length} symbols loaded`);
const now = Date.now();
const rows = [
  ["NVDA", "news", 0.7, 0.8, "FIXTURE: chipmaker beats estimates"], ["NVDA", "reddit", 0.5, 0.4, "FIXTURE: $NVDA calls"], ["NVDA", "stocktwits", 0.6, 0.5, "FIXTURE: bullish"],
  ["AAPL", "news", -0.5, 0.7, "FIXTURE: phone demand weak"], ["AAPL", "news", -0.4, 0.6, "FIXTURE: downgrade"], ["SPY", "news", 0.2, 0.6, "FIXTURE: index near highs"],
  ["TEVA.TA", "news", 0.4, 0.6, "FIXTURE: drug approval"], ["XOM", "stocktwits", -0.6, 0.5, "FIXTURE: bearish"], ["GLD", "news", 0.3, 0.5, "FIXTURE: gold bid"],
];
for (const [i, [symbol, source, score, conf, title]] of rows.entries())
  await q(`INSERT INTO signals (symbol, source, score, confidence, title, url, model, item_hash, published) VALUES ($1,$2,$3,$4,$5,$6,'test-fixture',$7,$8) ON CONFLICT DO NOTHING`,
    [symbol, source, score, conf, title, "https://example.com/fixture", `fixture-${i}`, new Date(now - i * 3600000).toISOString()]);
console.log("signals: fixture rows inserted");
await closeDb();
