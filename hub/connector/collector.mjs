// Reads account balances from sites the user signs in to, and sends only those numbers to the Financial Hub.
import { chromium } from "playwright-core";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { dom } from "./dom.mjs";
import { parseAmount, parseDate } from "./parse.mjs";
import { canSchedule, schedule } from "./schedule.mjs";
import { panel } from "./panel.mjs";
import { vault } from "./vault.mjs";

const AUTO = process.argv.includes("--run");
const HERE = dirname(fileURLToPath(import.meta.url));
const HOME = process.env.HUB_CONNECTOR_HOME || join(homedir(), ".financial-hub-connector");
const FILE = join(HOME, "sites.json");
const USER_WAIT = Number(process.env.HUB_CONNECTOR_WAIT_MS) || 10 * 60_000;

mkdirSync(HOME, { recursive: true, mode: 0o700 });
chmodSync(HOME, 0o700);
const bundled = existsSync(join(HERE, "hub.json")) ? JSON.parse(readFileSync(join(HERE, "hub.json"), "utf8")) : {};
// What to read and where. Never holds passwords, tokens or balances.
const config = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : { hub: bundled.hub ?? "", every: "off", sites: [] };
const save = () => {
  writeFileSync(`${FILE}.tmp`, JSON.stringify(config, null, 1), { mode: 0o600 });
  renameSync(`${FILE}.tmp`, FILE);
};

const local = (u) => ["localhost", "127.0.0.1"].includes(u.hostname);
const webAddress = (s) => {
  const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
  if (u.protocol !== "https:" && !local(u)) throw new Error("אפשר רק כתובת https");
  return u;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- the Hub ----------
async function hub(method, body) {
  const token = vault.get("hub-token");
  if (!config.hub || !token) throw new Error("צריך לחבר קודם את ה-Hub");
  const res = await fetch(new URL("/api/connector", config.hub), {
    method, redirect: "error", signal: AbortSignal.timeout(60_000),
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
  });
  if (res.status === 401) throw new Error("ה-Hub לא מכיר את קוד החיבור. צרו קוד חדש");
  if (!res.ok) throw new Error(`ה-Hub ענה ${res.status}`);
  return res.json();
}

// ---------- the browser ----------
const options = {
  headless: process.env.HUB_CONNECTOR_HEADLESS === "1", viewport: null,
  // Playwright turns off the system key store for test runs; here the saved sign-ins should be encrypted by it.
  ignoreDefaultArgs: ["--password-store=basic", "--use-mock-keychain"],
};
async function open() {
  const tries = process.env.HUB_CONNECTOR_BROWSER ? [{ executablePath: process.env.HUB_CONNECTOR_BROWSER }] : [{ channel: "chrome" }, { channel: "msedge" }];
  let last;
  for (const t of tries) {
    try {
      return await chromium.launchPersistentContext(join(HOME, "browser"), { ...options, ...t });
    } catch (e) {
      last = e;
    }
  }
  console.error("Could not open Chrome or Edge. Install Chrome, or close another running copy of this tool.\n", String(last?.message ?? last).split("\n")[0]);
  process.exit(1);
}
const context = await open();
const control = context.pages()[0] ?? (await context.newPage());
const sitePages = () => context.pages().filter((p) => p !== control && !p.isClosed());
const frames = () => sitePages().flatMap((p) => p.frames());
const originOf = (frame) => {
  try {
    return new URL(frame.url()).origin;
  } catch {
    return "null";
  }
};

// ---------- the panel ----------
const state = { accounts: [], message: "", busy: "", picked: null, pickedDate: null, connected: false };
const render = () => control.evaluate((s) => window.render(s), {
  hub: config.hub, connected: state.connected, accounts: state.accounts, message: state.message, busy: state.busy, every: config.every, canSchedule: canSchedule(),
  picked: state.picked && { text: state.picked.text, amount: state.picked.amount }, pickedDate: state.pickedDate?.date ?? null,
  sites: config.sites.map((s) => ({ id: s.id, name: s.name, host: new URL(s.url).host, login: Boolean(s.login), result: s.result ?? "", fields: s.fields.map((f) => `${f.accountName} · ${f.field === "shares" ? "מניות" : "שווי"}`) })),
}).catch(() => {});
const say = (message) => {
  state.message = message;
  return render();
};
const siteOf = (id) => {
  const s = config.sites.find((x) => x.id === id);
  if (!s) throw new Error("האתר לא נמצא");
  return s;
};

async function pick() {
  const list = frames().filter((f) => originOf(f) !== "null");
  if (!list.length) throw new Error("פתחו קודם את האתר והגיעו לדף היתרות");
  await sitePages().at(-1).bringToFront();
  const result = await Promise.race([
    ...list.map((f) => f.evaluate(dom, { op: "pick" }).then((r) => r && { ...r, origin: originOf(f), page: f.page().url() }, () => new Promise(() => {}))),
    sleep(120_000).then(() => null),
  ]);
  for (const f of list) f.evaluate(dom, { op: "cancel" }).catch(() => {});
  await control.bringToFront();
  return result;
}

// ---------- reading ----------
/** Fills a remembered sign-in, only on the exact origin it was saved for. The user presses the button. */
async function fillLogin(site) {
  const login = site.login && vault.get(`login-${site.id}`);
  if (!login) return false;
  for (const f of frames().filter((x) => originOf(x) === login.origin)) {
    const handles = [];
    for (const field of login.fields) {
      const el = (await f.evaluateHandle(dom, { op: "find", path: field.path }).catch(() => null))?.asElement();
      if (el && (await el.isVisible().catch(() => false)) && (await el.evaluate((n) => n.localName === "input" && n.type === "password").catch(() => null)) === field.secret) handles.push([el, field.value]);
    }
    if (handles.length !== login.fields.length) continue;
    for (const [el, value] of handles) await el.fill(value).catch(() => {});
    return true;
  }
  return false;
}

async function readField(field) {
  let changed = false;
  for (const f of frames().filter((x) => originOf(x) === field.origin)) {
    const r = await f.evaluate(dom, { op: "read", path: field.path, label: field.label }).catch(() => null);
    if (r?.state === "changed") changed = true;
    if (r?.state !== "ok") continue;
    const amount = parseAmount(r.text);
    if (!amount) continue;
    let asOf = null;
    if (field.date) {
      const d = await f.evaluate(dom, { op: "read", path: field.date.path, label: field.date.label }).catch(() => null);
      asOf = d?.state === "ok" ? parseDate(d.text) : null;
      if (!asOf) continue;
    }
    return { amount, asOf, text: `${r.text}|${asOf}` };
  }
  return changed ? { changed } : null;
}

async function readSite(site) {
  const got = new Map();
  const seen = new Map();
  let changed = false;
  const missing = () => site.fields.filter((f) => !got.has(f));
  const poll = async (ms) => {
    for (const end = Date.now() + ms; missing().length && Date.now() < end; await sleep(1000)) {
      for (const f of missing()) {
        const r = await readField(f);
        if (r?.changed) changed = true;
        // The same text twice in a row: the page has finished loading its numbers.
        if (r?.amount && seen.get(f) === r.text) got.set(f, r);
        seen.set(f, r?.text);
      }
    }
  };
  const page = await context.newPage();
  const visit = async () => {
    for (const url of new Set(missing().map((f) => f.page))) {
      if (page.isClosed()) return;
      await page.goto(url, { waitUntil: "domcontentloaded" }).catch(() => {});
      await poll(12_000);
    }
  };
  await visit();
  if (missing().length) {
    const filled = await fillLogin(site);
    await say(`${site.name}: ${filled ? "פרטי הכניסה מולאו. השלימו את הכניסה בחלון האתר" : "היכנסו לאתר בחלון שנפתח"}. אם המספרים לא נקראים לבד, עברו לדף היתרות`);
    if (!page.isClosed()) await page.bringToFront();
    const signIn = page.isClosed() ? "" : page.url();
    for (const end = Date.now() + USER_WAIT; missing().length && Date.now() < end && sitePages().length; ) {
      await poll(3000);
      if (missing().length && !page.isClosed() && signIn && page.url() !== signIn) {
        // Signed in: go once to the saved pages; after that the user leads.
        await sleep(3000);
        await visit();
        break;
      }
    }
    for (const end = Date.now() + USER_WAIT; missing().length && Date.now() < end && sitePages().length; ) await poll(3000);
  }
  const readings = [...got].map(([f, r]) => ({ accountId: f.accountId, field: f.field, value: r.amount.value, currency: r.amount.currency, asOf: r.asOf, site: site.name }));
  const results = readings.length ? (await hub("POST", { readings })).results : [];
  const count = (s) => results.filter((r) => r.status === s).length;
  const errors = results.filter((r) => r.error).map((r) => r.error);
  site.result = [
    `${new Date().toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" })}: עודכנו ${count("saved")} מתוך ${site.fields.length}`,
    count("held") ? `${count("held")} ממתינים לאישור ב-Hub` : "", changed && missing().length ? "הדף השתנה, צריך לבחור שוב את המספר" : "", ...errors,
  ].filter(Boolean).join(" · ");
  save();
  for (const p of sitePages()) await p.close().catch(() => {});
  return missing().length === 0 && !errors.length;
}

async function readAll(only) {
  let ok = true;
  for (const site of config.sites.filter((s) => s.fields.length && (!only || s.id === only))) {
    try {
      ok = (await readSite(site)) && ok;
    } catch (e) {
      site.result = `נכשל: ${e.message}`;
      ok = false;
    }
    await render();
  }
  await say(ok ? "הכול עודכן" : "חלק מהמספרים לא עודכנו. הפרטים ליד כל אתר");
  return ok;
}

// ---------- what the panel can ask for ----------
const actions = {
  async connect({ address, token }) {
    config.hub = webAddress(address).origin;
    vault.set("hub-token", String(token).trim());
    state.accounts = (await hub("GET")).accounts;
    state.connected = true;
    save();
    return "מחובר ל-Hub";
  },
  async add({ name, url }) {
    if (!String(name).trim()) throw new Error("חסר שם לאתר");
    config.sites.push({ id: crypto.randomUUID(), name: String(name).trim().slice(0, 60), url: webAddress(url).href, fields: [], login: false });
    save();
    return "האתר נוסף. לחצו על פתח והיכנסו";
  },
  async open({ id }) {
    const site = siteOf(id);
    const page = await context.newPage();
    await page.goto(site.url, { waitUntil: "domcontentloaded" }).catch(() => {});
    await fillLogin(site);
    return "היכנסו לאתר, הגיעו לדף היתרות, חזרו לכאן ולחצו על בחר מספר";
  },
  async remember({ id }) {
    const site = siteOf(id);
    for (const f of frames()) {
      const fields = ((await f.evaluate(dom, { op: "login" }).catch(() => null)) ?? []).filter((x) => x.filled);
      if (!fields.length || originOf(f) === "null") continue;
      if (new URL(originOf(f)).protocol !== "https:" && !local(new URL(originOf(f)))) throw new Error("האתר לא מאובטח");
      if (fields.length > 4) throw new Error("זה לא נראה כמו דף כניסה");
      vault.set(`login-${id}`, { origin: originOf(f), fields: fields.map(({ path, secret, value }) => ({ path, secret, value })) });
      site.login = true;
      save();
      return `נשמרו ${fields.length} שדות כניסה במאגר הסיסמאות של המחשב, רק עבור ${new URL(originOf(f)).host}`;
    }
    throw new Error("מלאו קודם את שדות הכניסה באתר, בלי ללחוץ על כניסה, ואז חזרו לכאן");
  },
  async forget({ id }) {
    vault.remove(`login-${id}`);
    siteOf(id).login = false;
    save();
    return "פרטי הכניסה נמחקו";
  },
  async pick({ id }) {
    siteOf(id);
    state.picked = state.pickedDate = null;
    const r = await pick();
    if (!r) return "לא נבחר מספר";
    const amount = parseAmount(r.text);
    if (!amount) throw new Error("צריך ללחוץ על מספר אחד מדויק, בלי מספרים נוספים ולא מעוגל");
    state.picked = { ...r, amount, site: id };
    return "המספר נקרא. בחרו לאיזה חשבון הוא שייך";
  },
  async pickDate() {
    const r = await pick();
    if (!r) return "לא נבחר תאריך";
    const date = parseDate(r.text);
    if (!date) throw new Error("לא זוהה שם תאריך מלא");
    if (r.origin !== state.picked?.origin) throw new Error("התאריך צריך להיות באותו אתר");
    state.pickedDate = { path: r.path, label: r.label, date };
    return "התאריך נקרא";
  },
  async keep({ accountId, field }) {
    const p = state.picked;
    const account = state.accounts.find((a) => a.id === Number(accountId));
    if (!p || !account || !["value", "shares"].includes(field)) throw new Error("חסר מספר או חשבון");
    if (field === "value" && p.amount.currency && p.amount.currency !== account.currency) throw new Error("המטבע באתר שונה מהמטבע של החשבון ב-Hub");
    const site = siteOf(p.site);
    site.fields = site.fields.filter((f) => f.accountId !== account.id);
    site.fields.push({ accountId: account.id, accountName: account.name, field, origin: p.origin, page: p.page, path: p.path, label: p.label, date: state.pickedDate && { path: state.pickedDate.path, label: state.pickedDate.label } });
    state.picked = state.pickedDate = null;
    save();
    return `נשמר עבור ${account.name}. אפשר לבחור מספר נוסף, או ללחוץ על עדכן`;
  },
  async drop() {
    state.picked = state.pickedDate = null;
    return "";
  },
  async run({ id }) {
    await readAll(id);
    return state.message;
  },
  async remove({ id }) {
    vault.remove(`login-${id}`);
    config.sites = config.sites.filter((s) => s.id !== id);
    save();
    return "האתר והכניסה השמורה אליו נמחקו";
  },
  async every({ every }) {
    if (!["off", "day", "week"].includes(every)) throw new Error("תזמון לא מוכר");
    schedule(every, fileURLToPath(import.meta.url));
    config.every = every;
    save();
    return every === "off" ? "התזמון בוטל" : `ייפתח ${every === "day" ? "כל יום" : "כל יום ראשון"} ב-20:00, כשהמחשב דולק`;
  },
};

await control.exposeBinding("hub", async ({ frame }, action, payload) => {
  // Only the panel itself, never a website that was opened in its tab.
  if (frame !== control.mainFrame() || frame.url() !== "about:blank" || !Object.hasOwn(actions, action) || state.busy) return;
  state.busy = action;
  await say("");
  try {
    state.message = await actions[action](payload ?? {});
  } catch (e) {
    state.message = `לא הצליח: ${e.message}`;
  }
  state.busy = "";
  await render();
});
control.on("close", () => context.close().catch(() => {}));
context.on("close", () => process.exit(0));

if (control.url() !== "about:blank") await control.goto("about:blank");
await control.setContent(panel);
try {
  if (vault.get("hub-token")) {
    state.accounts = (await hub("GET")).accounts;
    state.connected = true;
  }
} catch (e) {
  state.message = e.message;
}
await render();
if (AUTO && state.connected) {
  state.busy = "run";
  const ok = await readAll();
  state.busy = "";
  await render();
  if (ok) {
    await sleep(2000);
    await context.close();
  }
}
