import { sharePrice } from "./backend";
import { q, q1, transaction } from "./db";
import { today } from "./format";
import { FUND_KINDS, providerName, type FundDetails } from "./funds";
import { mergeHome } from "./home";
import { fxRate, shareDrift, syncShares, LIQUID_KINDS, isSymbol, writeSnapshot } from "./investments";
import { LOAN_KINDS } from "./loans";

export const SCHEMA_VERSION = 1;
const KINDS = ["pension", "gemel", "hishtalmut", "gemel_invest", "savings_policy", "other"];
const MAX_ITEMS = 200;

export interface ItemResult {
  section: string;
  item: string;
  status: "saved" | "held" | "failed";
  accountId?: number;
  /** Fields the caller did not provide. The Hub shows them as missing and never fills them in. */
  missing?: string[];
  warnings?: string[];
  error?: string;
}
export interface IngestResult { ok: boolean; dryRun: boolean; schemaVersion: number; results: ItemResult[] }

type Obj = Record<string, unknown>;
class Bad extends Error {}

const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && v >= "1980-01-01" && new Date(v).toISOString().slice(0, 10) === v;

/** Reads typed fields from one item: a wrong type is an error, an absent or null field is recorded as missing. */
class Reader {
  missing: string[] = [];
  constructor(readonly o: Obj) {}
  private raw(k: string, want: boolean) {
    const v = this.o[k];
    if (v === undefined || v === null || v === "") {
      if (want) this.missing.push(k);
      return null;
    }
    return v;
  }
  num(k: string, { min = -1e10, max = 1e10, want = true } = {}): number | null {
    const v = this.raw(k, want);
    if (v === null) return null;
    if (typeof v !== "number" || !Number.isFinite(v)) throw new Bad(`${k} must be a number`);
    if (v < min || v > max) throw new Bad(`${k} is out of range`);
    return v;
  }
  text(k: string, max = 120, want = true): string | null {
    const v = this.raw(k, want);
    if (v === null) return null;
    if (typeof v !== "string") throw new Bad(`${k} must be text`);
    return v.trim().slice(0, max) || null;
  }
  day(k: string, { want = true, future = true } = {}): string | null {
    const v = this.raw(k, want);
    if (v === null) return null;
    if (!isDay(v)) throw new Bad(`${k} must be a date, YYYY-MM-DD`);
    if (!future && v > today()) throw new Bad(`${k} is in the future`);
    return v;
  }
  bool(k: string, want = false): boolean | null {
    const v = this.raw(k, want);
    if (v === null) return null;
    if (typeof v !== "boolean") throw new Bad(`${k} must be true or false`);
    return v;
  }
  need<T>(k: string, v: T | null): T {
    if (v === null) throw new Bad(`${k} is required`);
    return v;
  }
  list(k: string): Obj[] {
    const v = this.o[k];
    if (v === undefined || v === null) return [];
    if (!Array.isArray(v) || v.length > MAX_ITEMS || v.some((x) => typeof x !== "object" || x === null || Array.isArray(x))) throw new Bad(`${k} must be a list of objects`);
    return v as Obj[];
  }
}

const SECRET = /pass(word|code|wd)?$|^(otp|pin|cvv|cookie|cookies|secret|credential|credentials|session|token)$|one.?time.?code|(access|session|auth|api).?(token|key)/i;
/** The Hub must never hold site credentials, so a payload that carries one is refused before anything is read. */
export function findSecret(v: unknown, path = ""): string | null {
  if (Array.isArray(v)) {
    for (const [i, x] of v.entries()) { const hit = findSecret(x, `${path}[${i}]`); if (hit) return hit; }
  } else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) {
      if (SECRET.test(k)) return `${path}.${k}`.replace(/^\./, "");
      const hit = findSecret(x, `${path}.${k}`);
      if (hit) return hit;
    }
  }
  return null;
}

interface Ctx { source: string; site: string; pulledOn: string; asOf: string; out: ItemResult[] }
interface Row { id: number; currency: string; last: string | null; shares: string | null; shares_estimated: boolean }

const ROW = `SELECT a.id, a.currency, a.shares, a.shares_estimated, s.value AS last FROM investment_accounts a
  LEFT JOIN LATERAL (SELECT value FROM investment_snapshots WHERE account_id = a.id ORDER BY as_of DESC LIMIT 1) s ON true`;

/** A change this large in one pull is more often a misread than a real move. */
const odd = (before: number, after: number) => before > 0 && (after / before < 0.6 || after / before > 1.67);

/** Later pulls find the account by this reference alone. */
async function remember(id: number, ref: string) {
  await q("UPDATE investment_accounts SET agent_ref = NULL WHERE agent_ref = $2 AND id <> $1", [id, ref]);
  await q("UPDATE investment_accounts SET agent_ref = $2 WHERE id = $1", [id, ref]);
}

/**
 * Finds the Hub account an item is about: by id, by the caller's own reference, or when it is the only account of
 * that company, type and owner. A doubtful match is an error, because a wrong one would count money twice.
 */
async function findAccount(r: Reader, ref: string, where: { provider: string; kinds: string[]; owner: string | null; symbol?: string }): Promise<Row | null> {
  const id = r.num("accountId", { want: false });
  if (id !== null) {
    const row = await q1<Row>(`${ROW} WHERE a.id = $1 AND a.active AND NOT a.aggregate`, [id]);
    if (!row) throw new Bad(`accountId ${id} does not exist`);
    await remember(row.id, ref);
    return row;
  }
  const known = await q1<Row>(`${ROW} WHERE a.active AND a.agent_ref = $1`, [ref]);
  if (known) return known;
  const alike = await q<Row & { provider: string }>(
    `${ROW.replace("a.id,", "a.id, a.provider,")} WHERE a.active AND NOT a.aggregate AND a.kind = ANY($1) AND a.counted
       AND ($2::text IS NULL OR a.symbol = $2) AND ($3::text IS NULL OR a.owner = '' OR a.owner = $3) AND a.agent_ref IS NULL`,
    [where.kinds, where.symbol ?? null, where.owner],
  );
  const mine = where.symbol ? alike : alike.filter((a) => providerName(a.provider) === where.provider);
  if (mine.length > 1) throw new Bad(`${mine.length} accounts fit; send accountId (${mine.map((a) => a.id).join(", ")}, see GET) or "new": true`);
  if (mine.length === 1 && r.o.new !== true) {
    await remember(mine[0].id, ref);
    return mine[0];
  }
  return null;
}

async function saveValue(ctx: Ctx, a: Row, value: number, asOf: string, details: object | null): Promise<"saved" | "held"> {
  const before = Number(a.last ?? 0);
  if (odd(before, value)) {
    await q("UPDATE connector_readings SET status = 'rejected' WHERE account_id = $1 AND status = 'held'", [a.id]);
    await q("INSERT INTO connector_readings (account_id, field, value, previous, as_of, site, status, source, details) VALUES ($1,'value',$2,$3,$4,$5,'held',$6,$7)",
      [a.id, value, before, asOf, ctx.site, ctx.source, details ? JSON.stringify(details) : null]);
    return "held";
  }
  const error = await writeSnapshot(a.id, value, a.currency, asOf, ctx.source, { pulledOn: ctx.pulledOn, details });
  if (error) throw new Bad(error);
  return "saved";
}

const OWNERS: Record<string, string> = { self: "אור", spouse: "איילת", joint: "אור ואיילת" };

// ---------- pension, gemel, study funds ----------
async function fund(ctx: Ctx, r: Reader): Promise<Partial<ItemResult> & { provider: string; balance: number }> {
  const provider = providerName(r.need("provider", r.text("provider")));
  const kind = r.need("kind", r.text("kind"));
  if (!KINDS.includes(kind)) throw new Bad(`kind must be one of ${KINDS.join(", ")}`);
  const own = r.need("externalRef", r.text("externalRef", 40));
  const balance = r.need("balance", r.num("balance", { min: 0 }));
  const currency = r.text("currency", 3, false) ?? "ILS";
  if (currency !== "ILS" && currency !== "USD") throw new Bad("currency must be ILS or USD");
  const ownerKey = r.text("owner", 40, false) ?? "self";
  const child = ownerKey.startsWith("child");
  const owner = OWNERS[ownerKey] ?? ownerKey.replace(/^child:?/, "").trim();
  const asOf = r.day("asOf", { want: false, future: false }) ?? ctx.asOf;
  const pension = kind === "pension";
  const details: FundDetails = {
    track: r.text("track"),
    feeFromBalancePct: r.num("feeFromBalancePct", { min: 0, max: 3 }),
    feeFromDepositsPct: r.num("feeFromDepositsPct", { min: 0, max: 8, want: pension }),
    depositsYtd: r.num("depositsYtd", { min: 0 }),
    monthlyDeposit: r.num("monthlyDeposit", { min: 0 }),
    lastDepositOn: r.day("lastDepositOn", { want: false }),
    expectedPensionMonthly: r.num("expectedPensionMonthly", { min: 0, want: pension }),
    expectedPensionAge: r.num("expectedPensionAge", { min: 50, max: 75, want: false }),
    liquidFrom: r.day("liquidFrom", { want: kind === "hishtalmut" }),
  };
  const ref = `agent:${provider}:${own}`;
  const found = await findAccount(r, ref, { provider, kinds: [kind], owner: child ? owner : null });
  if (found && found.currency !== currency) throw new Bad("currency differs from the saved account");
  const a = found ?? (await q1<Row>(
    `INSERT INTO investment_accounts (name, provider, kind, owner, currency, liquid, counted, agent_ref) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     RETURNING id, currency, shares, shares_estimated, NULL AS last`,
    [r.text("name", 80, false) ?? `${provider} ${own}`, provider, kind, owner, currency, LIQUID_KINDS.includes(kind), !child, ref],
  ))!;
  if (details.monthlyDeposit != null) await q("UPDATE investment_accounts SET monthly_deposit = $2 WHERE id = $1", [a.id, details.monthlyDeposit]);
  const status = await saveValue(ctx, a, balance, asOf, details);
  return { accountId: a.id, status, provider, balance: status === "saved" && !child ? balance : 0 };
}

async function providerTotal(ctx: Ctx, r: Reader, sums: Map<string, { sum: number; ids: number[] }>): Promise<Partial<ItemResult>> {
  const provider = providerName(r.need("provider", r.text("provider")));
  const total = r.need("total", r.num("total", { min: 0 }));
  const asOf = r.day("asOf", { want: false, future: false }) ?? ctx.asOf;
  const complete = r.bool("fundsComplete") ?? false;
  const warnings: string[] = [];
  const mine = sums.get(provider);
  if (complete) {
    // Only a list that adds up to the provider's own total may close the funds it leaves out.
    if (!mine || Math.abs(mine.sum - total) > Math.max(1, total * 0.01)) {
      warnings.push(`the funds add up to ${Math.round(mine?.sum ?? 0)}, not ${Math.round(total)}; the total is used and no fund was closed`);
    } else {
      const gone = await q<{ id: number; name: string }>(
        "SELECT id, name FROM investment_accounts WHERE active AND NOT aggregate AND counted AND provider = $1 AND kind = ANY($2) AND NOT (id = ANY($3))", [provider, FUND_KINDS, mine.ids]);
      for (const g of gone) {
        const error = await writeSnapshot(g.id, 0, "ILS", asOf, ctx.source, { pulledOn: ctx.pulledOn, details: { closed: true } });
        if (error) throw new Bad(error);
        warnings.push(`account ${g.id} is no longer listed and was set to 0`);
      }
    }
  }
  const ref = `total:${provider}`;
  const row =
    (await q1<{ id: number }>("SELECT id FROM investment_accounts WHERE external_ref = $1", [ref])) ??
    (await q1<{ id: number }>("INSERT INTO investment_accounts (name, provider, kind, owner, currency, liquid, aggregate, external_ref) VALUES ($1,$2,'mixed','אור','ILS',false,true,$3) RETURNING id", [`${provider}: סך הכול`, provider, ref]));
  const error = await writeSnapshot(row!.id, total, "ILS", asOf, ctx.source, { pulledOn: ctx.pulledOn });
  if (error) throw new Bad(error);
  return { status: "saved", accountId: row!.id, warnings };
}

// ---------- loans ----------
async function loan(ctx: Ctx, r: Reader): Promise<Partial<ItemResult>> {
  const ref = `agent:${r.need("externalRef", r.text("externalRef", 60))}`;
  if (r.bool("closed")) {
    await q("UPDATE loans SET active = false, balance = 0, pulled_on = $2 WHERE external_ref = $1", [ref, ctx.pulledOn]);
    return { status: "saved" };
  }
  const kind = r.need("kind", r.text("kind"));
  if (!(kind in LOAN_KINDS) || kind === "mortgage") throw new Bad(`kind must be one of ${Object.keys(LOAN_KINDS).filter((k) => k !== "mortgage").join(", ")} (the mortgage comes from RiseUp)`);
  await q(
    `INSERT INTO loans (external_ref, name, lender, kind, balance, rate_pct, rate_type, monthly_payment, start_on, end_on, as_of, pulled_on, source, note)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
     ON CONFLICT (external_ref) DO UPDATE SET name = EXCLUDED.name, lender = EXCLUDED.lender, kind = EXCLUDED.kind, balance = coalesce(EXCLUDED.balance, loans.balance),
       rate_pct = coalesce(EXCLUDED.rate_pct, loans.rate_pct), rate_type = coalesce(EXCLUDED.rate_type, loans.rate_type), monthly_payment = coalesce(EXCLUDED.monthly_payment, loans.monthly_payment),
       start_on = coalesce(EXCLUDED.start_on, loans.start_on), end_on = coalesce(EXCLUDED.end_on, loans.end_on),
       as_of = CASE WHEN EXCLUDED.balance IS NULL THEN loans.as_of ELSE EXCLUDED.as_of END, pulled_on = EXCLUDED.pulled_on, source = EXCLUDED.source,
       note = coalesce(EXCLUDED.note, loans.note), active = true`,
    [ref, r.need("name", r.text("name")), r.text("lender") ?? "", kind, r.num("balance", { min: 0 }), r.num("ratePct", { min: 0, max: 30 }), r.text("rateType", 40), r.num("monthlyPayment", { min: 0 }),
      r.day("startDate", { want: false }), r.day("endDate"), r.day("asOf", { want: false, future: false }) ?? ctx.asOf, ctx.pulledOn, ctx.source, r.text("note", 300, false)],
  );
  return { status: "saved" };
}

/** Yearly tax figures as the broker reports them; the same shape for an investment account and for employer stock. */
async function saveTax(ctx: Ctx, r: Reader, accountId: number, asOf: string): Promise<void> {
  for (const t of r.list("tax")) {
    const x = new Reader(t);
    const year = x.need("year", x.num("year", { min: 2015, max: 2100 }));
    await q(
      `INSERT INTO tax_reports (account_id, year, currency, realised_gain, realised_loss, tax_withheld, dividends, dividend_tax, interest, loss_carried, form_867, as_of, pulled_on, source, note)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       ON CONFLICT (account_id, year) DO UPDATE SET currency = EXCLUDED.currency, realised_gain = EXCLUDED.realised_gain, realised_loss = EXCLUDED.realised_loss, tax_withheld = EXCLUDED.tax_withheld,
         dividends = EXCLUDED.dividends, dividend_tax = EXCLUDED.dividend_tax, interest = EXCLUDED.interest, loss_carried = EXCLUDED.loss_carried, form_867 = EXCLUDED.form_867,
         as_of = EXCLUDED.as_of, pulled_on = EXCLUDED.pulled_on, source = EXCLUDED.source, note = EXCLUDED.note`,
      [accountId, year, x.text("currency", 3, false) ?? "ILS", x.num("realisedGain", { min: 0 }), x.num("realisedLoss", { min: 0 }), x.num("taxWithheld", { min: 0 }), x.num("dividends", { min: 0 }), x.num("dividendTax", { min: 0 }),
        x.num("interest", { min: 0 }), x.num("lossCarriedForward", { min: 0 }), x.bool("form867Received", true), asOf, ctx.pulledOn, ctx.source, x.text("note", 500, false)],
    );
    r.missing.push(...x.missing.map((m) => `tax ${year}: ${m}`));
  }
  if (!r.list("tax").length) r.missing.push("tax");
}

// ---------- employer stock ----------
async function rsu(ctx: Ctx, r: Reader): Promise<Partial<ItemResult>> {
  const symbol = r.need("symbol", r.text("symbol", 10)).toUpperCase();
  if (!isSymbol(symbol)) throw new Bad("symbol is not valid");
  // A stock has one broker. A pull from another one is refused, since it would replace the right share count.
  const broker = providerName(r.need("broker", r.text("broker", 40)));
  const known = await q1<{ id: number; provider: string }>("SELECT id, provider FROM investment_accounts WHERE active AND kind = 'rsu' AND symbol = $1 ORDER BY id LIMIT 1", [symbol]);
  if (r.bool("setBroker")) {
    if (!known) throw new Bad(`${symbol} is not in the Hub yet`);
    await q("UPDATE investment_accounts SET provider = $2 WHERE id = $1", [known.id, broker]);
    if (r.o.vestedSharesHeld === undefined) return { status: "saved", accountId: known.id };
  } else if (known?.provider && providerName(known.provider) !== broker) {
    throw new Bad(`${symbol} is held at ${known.provider}, not ${broker}; if it moved, send "setBroker": true`);
  }
  const reportedHeld = r.need("vestedSharesHeld", r.num("vestedSharesHeld", { min: 0, max: 1e7 }));
  const unvested = r.num("unvestedShares", { min: 0, max: 1e7 });
  const warnings: string[] = [];
  const a = (await findAccount(r, `agent:rsu:${symbol}`, { provider: "", kinds: ["rsu"], owner: null, symbol })) ??
    (await q1<Row>("INSERT INTO investment_accounts (name, provider, kind, owner, currency, liquid, symbol, agent_ref) VALUES ($1,$2,'rsu','אור','USD',false,$3,$4) RETURNING id, currency, shares, shares_estimated, NULL AS last",
      [`RSU ${symbol}`, broker, symbol, `agent:rsu:${symbol}`]))!;

  // The first broker count replaces the user's estimate; later ones are checked against the count the broker last gave.
  // Nothing of a pull that waits for approval is stored, so that the schedule and the count always belong together.
  if (!a.shares_estimated && odd(Number(a.shares ?? 0) - (await shareDrift(a.id, ctx.asOf)).net, reportedHeld)) {
    await q("UPDATE connector_readings SET status = 'rejected' WHERE account_id = $1 AND status = 'held'", [a.id]);
    await q("INSERT INTO connector_readings (account_id, field, value, previous, as_of, site, status, source) VALUES ($1,'shares',$2,$3,$4,$5,'held',$6)", [a.id, reportedHeld, a.shares, ctx.asOf, ctx.site, ctx.source]);
    return { status: "held", accountId: a.id, warnings: ["only the share count waits for approval; send the pull again after it is approved, to store grants and sales"] };
  }

  const grants = r.list("grants");
  if (!grants.length) r.missing.push("grants");
  let open = 0;
  for (const g of grants) {
    const x = new Reader(g);
    const grantRef = x.need("grantRef", x.text("grantRef", 60));
    const granted = x.num("sharesGranted", { min: 0, max: 1e7 });
    const vestedShares = x.num("sharesVested", { min: 0, max: 1e7, want: false });
    if (granted !== null && vestedShares !== null && vestedShares > granted) throw new Bad(`grant ${grantRef}: sharesVested is more than sharesGranted`);
    const saved = (await q1<{ id: number }>(
      `INSERT INTO rsu_grants (account_id, grant_ref, plan_type, granted_on, shares, grant_fmv, tax_track, vested_shares) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (account_id, grant_ref) DO UPDATE SET plan_type = coalesce(EXCLUDED.plan_type, rsu_grants.plan_type), granted_on = coalesce(EXCLUDED.granted_on, rsu_grants.granted_on),
         shares = coalesce(EXCLUDED.shares, rsu_grants.shares), grant_fmv = coalesce(EXCLUDED.grant_fmv, rsu_grants.grant_fmv), tax_track = coalesce(EXCLUDED.tax_track, rsu_grants.tax_track),
         vested_shares = coalesce(EXCLUDED.vested_shares, rsu_grants.vested_shares) RETURNING id`,
      [a.id, grantRef, x.text("planType", 20, false), x.day("grantDate", { future: false }), granted, x.num("fmvAtGrantUsd", { min: 0, max: 1e5 }), x.text("taxTrack", 30), vestedShares],
    ))!;
    const vests = x.list("vests");
    if (!vests.length && (vestedShares === null || vestedShares !== granted)) x.missing.push("vests");
    // The broker's schedule replaces the stored one, so a cancelled vest disappears.
    if (vests.length) await q("DELETE FROM rsu_vests WHERE grant_id = $1", [saved.id]);
    const gaps = new Set<string>();
    for (const v of vests) {
      const y = new Reader(v);
      const on = y.need("vestDate", y.day("vestDate"));
      const shares = y.need("shares", y.num("shares", { min: 0, max: 1e7 }));
      const vested = y.bool("vested") ?? on <= ctx.asOf;
      if (!vested) open += shares;
      await q(
        `INSERT INTO rsu_vests (grant_id, vest_on, shares, vested, vest_fmv, shares_withheld, tax_withheld_usd) VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (grant_id, vest_on) DO UPDATE SET shares = rsu_vests.shares + EXCLUDED.shares`,
        [saved.id, on, shares, vested, y.num("fmvAtVestUsd", { min: 0, max: 1e5, want: vested }), y.num("sharesWithheld", { min: 0, max: 1e7, want: vested }), y.num("taxWithheldUsd", { min: 0, want: vested })],
      );
      y.missing.forEach((m) => gaps.add(`vests.${m}`));
    }
    r.missing.push(...[...x.missing, ...gaps].map((m) => `grant ${grantRef}: ${m}`));
  }
  if (unvested !== null && grants.length && Math.abs(open - unvested) > 0.5) warnings.push(`unvested vests add up to ${open}, unvestedShares is ${unvested}`);

  // A complete list replaces what is stored, so that one sale reported by two sites is not kept twice.
  if (r.bool("salesComplete") && r.list("sales").length) await q("DELETE FROM rsu_sales WHERE account_id = $1 AND sale_ref NOT LIKE 'manual:%'", [a.id]);
  for (const s of r.list("sales")) {
    const x = new Reader(s);
    const ref = x.need("saleRef", x.text("saleRef", 80));
    await q(
      `INSERT INTO rsu_sales (account_id, sale_ref, sold_on, shares, price, grant_ref, vest_on, proceeds_usd, fees_usd, tax_withheld_ils, gain_usd, ordinary_usd, capital_usd) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       ON CONFLICT (account_id, sale_ref) DO UPDATE SET sold_on = EXCLUDED.sold_on, shares = EXCLUDED.shares, price = EXCLUDED.price, grant_ref = EXCLUDED.grant_ref, vest_on = EXCLUDED.vest_on,
         proceeds_usd = EXCLUDED.proceeds_usd, fees_usd = EXCLUDED.fees_usd, tax_withheld_ils = EXCLUDED.tax_withheld_ils, gain_usd = EXCLUDED.gain_usd,
         ordinary_usd = EXCLUDED.ordinary_usd, capital_usd = EXCLUDED.capital_usd`,
      [a.id, ref, x.need("saleDate", x.day("saleDate", { future: false })), x.need("shares", x.num("shares", { min: 0, max: 1e7 })), x.num("priceUsd", { min: 0, max: 1e5 }), x.text("grantRef", 60), x.day("vestDate"),
        x.num("proceedsUsd", { min: 0 }), x.num("feesUsd", { min: 0 }), x.num("taxWithheldIls", { min: 0 }), x.num("realisedGainUsd", { want: false }), x.num("ordinaryIncomeUsd", { min: 0 }), x.num("capitalGainUsd")],
    );
    r.missing.push(...x.missing.map((m) => `sale ${ref}: ${m}`));
  }

  await saveTax(ctx, r, a.id, ctx.asOf);

  // Sales the user typed: the broker's list replaces those it covers, and later ones still reduce the count.
  if (r.list("sales").length) await q("DELETE FROM rsu_sales WHERE account_id = $1 AND sale_ref LIKE 'manual:%' AND sold_on <= $2", [a.id, ctx.asOf]);
  // Grants in this pull start again from its schedule; vests of the others that came later than it still count.
  const drift = await shareDrift(a.id, ctx.asOf);
  const held = Math.max(0, reportedHeld + drift.net);

  // A value already saved for a later day was computed with the old count, so it is recomputed too.
  const later = await q1<{ day: string }>("SELECT to_char(max(as_of), 'YYYY-MM-DD') AS day FROM investment_snapshots WHERE account_id = $1 AND as_of > $2 HAVING max(as_of) IS NOT NULL", [a.id, ctx.asOf]);
  const reported = r.num("priceUsd", { min: 0, max: 1e5, want: false });
  const quote = reported && !later ? { price: reported, asOf: ctx.asOf } : (await sharePrice(symbol)) ?? (reported ? { price: reported, asOf: ctx.asOf } : null);
  if (!quote) throw new Bad(`no price for ${symbol}; send priceUsd`);
  await q("UPDATE investment_accounts SET symbol = $2, shares = $3, shares_estimated = false, verified_on = $4, provider = $5, unvested_shares = $6, broker_note = coalesce($7, broker_note), sellable_from = $8 WHERE id = $1", [a.id, symbol, held, ctx.pulledOn, broker, unvested === null ? null : Math.max(0, unvested - drift.vested), r.text("note", 400, false), r.day("sellableFrom", { want: false })]);
  if (later) await q("DELETE FROM investment_snapshots WHERE account_id = $1 AND as_of > $2 AND source = 'market'", [a.id, ctx.asOf]);
  const error = await writeSnapshot(a.id, held * quote.price, "USD", quote.asOf > today() ? today() : quote.asOf, "market", { pulledOn: ctx.pulledOn });
  if (error) throw new Bad(error);
  return { status: "saved", accountId: a.id, warnings };
}

// ---------- brokerage and its tax figures ----------
async function brokerage(ctx: Ctx, r: Reader): Promise<Partial<ItemResult>> {
  const provider = providerName(r.need("provider", r.text("provider")));
  const currency = r.text("currency", 3, false) ?? "ILS";
  if (currency !== "ILS" && currency !== "USD") throw new Bad("currency must be ILS or USD");
  const account = r.text("externalRef", 40, false) ?? "main";
  const total = r.num("totalValue", { min: 0 });
  const asOf = r.day("asOf", { want: false, future: false }) ?? ctx.asOf;
  const a = (await findAccount(r, `agent:${provider}:${account}`, { provider, kinds: ["brokerage"], owner: null })) ??
    (await q1<Row>("INSERT INTO investment_accounts (name, provider, kind, currency, liquid, agent_ref) VALUES ($1,$1,'brokerage',$2,true,$3) RETURNING id, currency, shares, shares_estimated, NULL AS last", [provider, currency, `agent:${provider}:${account}`]))!;
  if (a.currency !== currency) throw new Bad("currency differs from the saved account");
  const warnings: string[] = [];
  const positions = r.list("positions");
  if (!positions.length) r.missing.push("positions");
  if (positions.length) {
    const own = new Set((await q<{ symbol: string }>("SELECT symbol FROM investment_accounts WHERE active AND kind = 'rsu' AND symbol IS NOT NULL")).map((x) => x.symbol));
    const twice = positions.find((p) => own.has(String(p.symbol).toUpperCase()));
    if (twice) throw new Bad(`${twice.symbol} is employer stock and is counted under rsu; leave it out of positions and totalValue`);
    await q("DELETE FROM positions WHERE account_id = $1", [a.id]);
    let sum = 0;
    const gaps = new Set<string>();
    const usd = await fxRate("USD");
    for (const p of positions) {
      const x = new Reader(p);
      const value = x.need("value", x.num("value"));
      const cur: string = x.text("currency", 3, false) ?? currency;
      const cash = x.o.symbol === "CASH";
      const rate = cur === currency ? 1 : cur === "USD" ? usd : usd && 1 / usd;
      sum += rate ? value * rate : NaN;
      const cost = x.num("costBasis", { min: 0, want: !cash });
      await q(
        `INSERT INTO positions (account_id, symbol, name, quantity, value, currency, cost, gain, as_of) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (account_id, symbol) DO UPDATE SET quantity = positions.quantity + EXCLUDED.quantity, value = positions.value + EXCLUDED.value, cost = positions.cost + EXCLUDED.cost, gain = positions.gain + EXCLUDED.gain`,
        // Cash is one row per currency.
        [a.id, cash && cur !== currency ? `CASH ${cur}` : x.need("symbol", x.text("symbol", 24)), x.text("name", 80, false), x.num("quantity", { want: !cash }), value, cur, cost, x.num("unrealisedGain", { want: false }) ?? (cost === null ? null : value - cost), asOf],
      );
      x.missing.forEach((m) => gaps.add(`positions.${m}`));
    }
    r.missing.push(...gaps);
    if (total !== null && Number.isFinite(sum) && Math.abs(sum - total) > Math.max(1, total * 0.01)) warnings.push(`positions add up to ${Math.round(sum)}, totalValue is ${Math.round(total)}`);
  }
  const note = r.text("note", 500, false);
  if (note) await q("UPDATE investment_accounts SET broker_note = $2 WHERE id = $1", [a.id, note]);
  const sales = r.list("sales").map((s) => {
    const x = new Reader(s);
    return [a.id, x.need("saleDate", x.day("saleDate", { future: false })), x.need("symbol", x.text("symbol", 24)), x.num("quantity", { want: false }), x.num("proceeds", { want: false }), x.need("realisedGain", x.num("realisedGain")), x.text("currency", 3, false) ?? currency, x.text("note", 300, false)] as const;
  });
  // The years that were sent are replaced whole, so sending the same pull twice changes nothing.
  if (sales.length) await q("DELETE FROM broker_sales WHERE account_id = $1 AND extract(year FROM sold_on) = ANY($2::int[])", [a.id, [...new Set(sales.map((s) => Number(s[1].slice(0, 4))))]]);
  for (const s of sales) await q("INSERT INTO broker_sales (account_id, sold_on, symbol, quantity, proceeds, gain, currency, note) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [...s]);
  await saveTax(ctx, r, a.id, asOf);
  const status = total === null ? "saved" : await saveValue(ctx, a, total, asOf, null);
  // Days the Hub filled in with the previous cash amount give way to the new one.
  if (total !== null && status === "saved") await q("DELETE FROM investment_snapshots WHERE account_id = $1 AND as_of > $2 AND source = 'market'", [a.id, asOf]);
  return { status, accountId: a.id, warnings };
}

async function deadline(_ctx: Ctx, r: Reader): Promise<Partial<ItemResult>> {
  await q(
    `INSERT INTO deadlines (key, title, due_on, note) VALUES ($1,$2,$3,$4) ON CONFLICT (key) DO UPDATE SET title = EXCLUDED.title, note = EXCLUDED.note,
       done_at = CASE WHEN deadlines.due_on = EXCLUDED.due_on THEN deadlines.done_at END, due_on = EXCLUDED.due_on`,
    [r.need("key", r.text("key", 60)), r.need("title", r.text("title")), r.need("dueDate", r.day("dueDate")), r.text("note", 300, false)],
  );
  return { status: "saved" };
}

/**
 * Stores one pull. Each item stands alone: a bad one is reported and undone, and the rest are kept. Sending the same
 * pull twice changes nothing. With dryRun everything is checked and then rolled back.
 */
export async function ingest(body: Obj, actor: string): Promise<IngestResult | { error: string }> {
  if (body.schemaVersion !== SCHEMA_VERSION) return { error: `schemaVersion must be ${SCHEMA_VERSION}` };
  const secret = findSecret(body);
  if (secret) return { error: `field "${secret}" looks like a credential; nothing was read or stored` };
  const source = typeof body.source === "string" && /^[a-z]{2,20}$/.test(body.source) ? body.source : null;
  if (!source) return { error: "source is required (lowercase letters, for example \"muse\")" };
  const pulled = typeof body.pulledAt === "string" ? body.pulledAt.slice(0, 10) : null;
  if (!isDay(pulled) || pulled > today()) return { error: "pulledAt is required: when the data was read, not in the future" };
  const asOf = body.asOf ?? pulled;
  if (!isDay(asOf) || asOf > today()) return { error: "asOf must be a date that is not in the future" };
  const dryRun = body.dryRun === true;
  const ctx: Ctx = { source, site: typeof body.site === "string" ? body.site.slice(0, 60) : "", pulledOn: pulled, asOf, out: [] };
  const sums = new Map<string, { sum: number; ids: number[] }>();

  try {
    await transaction(async () => {
      const each = async (section: string, name: (o: Obj) => unknown, run: (r: Reader) => Promise<Partial<ItemResult>>) => {
        for (const o of new Reader(body).list(section)) {
          const r = new Reader(o);
          const item = String(name(o) ?? "?").slice(0, 80);
          await q("SAVEPOINT item");
          try {
            const res = await run(r);
            ctx.out.push({ section, item, status: "saved", ...res, missing: [...new Set(r.missing)], warnings: res.warnings ?? [] });
          } catch (e) {
            await q("ROLLBACK TO SAVEPOINT item");
            if (!(e instanceof Bad)) console.error("[hub] ingest:", e);
            ctx.out.push({ section, item, status: "failed", error: e instanceof Bad ? e.message : "could not be stored" });
          }
          await q("RELEASE SAVEPOINT item");
        }
      };
      await each("funds", (o) => `${o.provider} ${o.externalRef}`, async (r) => {
        const { provider, balance, ...res } = await fund(ctx, r);
        const s = sums.get(provider) ?? { sum: 0, ids: [] };
        s.sum += balance;
        s.ids.push(res.accountId!);
        sums.set(provider, s);
        return res;
      });
      await each("providerTotals", (o) => o.provider, (r) => providerTotal(ctx, r, sums));
      await each("loans", (o) => o.name, (r) => loan(ctx, r));
      await each("rsu", (o) => o.symbol, (r) => rsu(ctx, r));
      await each("brokerage", (o) => o.provider, (r) => brokerage(ctx, r));
      await each("deadlines", (o) => o.title, (r) => deadline(ctx, r));
      if (body.home !== undefined) {
        const error = await mergeHome(body.home, ctx);
        ctx.out.push({ section: "home", item: "home", status: error ? "failed" : "saved", ...(error ? { error } : {}) });
      }
      const summary = ctx.out.map(({ section, item, status, missing, warnings, error }) => ({ section, item, status, missing: missing?.length ?? 0, warnings, error }));
      await q("INSERT INTO ingest_log (actor, source, site, pulled_on, summary) VALUES ($1,$2,$3,$4,$5)", [actor, source, ctx.site, pulled, JSON.stringify(summary)]);
    }, !dryRun);
  } catch (e) {
    if (e instanceof Bad) return { error: e.message };
    throw e;
  }
  // Vests that came due since the pull, and today's price and exchange rate.
  if (!dryRun && ctx.out.some((r) => r.status === "saved" && (r.section === "rsu" || r.section === "brokerage"))) {
    await syncShares().catch((e) => console.error("[hub] share prices:", e));
  }
  if (!ctx.out.length) return { error: "nothing to store: send at least one of funds, providerTotals, loans, rsu, brokerage, deadlines, home" };
  return { ok: ctx.out.every((r) => r.status !== "failed"), dryRun, schemaVersion: SCHEMA_VERSION, results: ctx.out };
}
