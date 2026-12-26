import { q } from "./db";
import { today } from "./format";
import { netWorth, type InvestmentAccount } from "./queries";

export interface VestRow {
  account_id: number; grant_ref: string; granted_on: string | null; grant_fmv: number | null; tax_track: string | null; plan_type: string | null;
  vest_on: string; shares: number; vested: boolean; vest_fmv: number | null; shares_withheld: number | null; tax_withheld_usd: number | null;
  /** Vested by its date in the schedule, not yet confirmed by the broker; added_shares is what joined the count. */
  projected: boolean; added_shares: number | null;
  /** 24 months after the grant: earlier sales lose the capital-gains track of section 102. */
  capital_from: string | null;
}
export interface SaleRow { account_id: number; sale_ref: string; sold_on: string; shares: number; price: number | null; grant_ref: string | null; proceeds_usd: number | null; fees_usd: number | null; tax_withheld_ils: number | null; gain_usd: number | null }
export interface Holding {
  account: InvestmentAccount;
  verified: boolean;
  price: number;
  rate: number;
  vests: VestRow[];
  sales: SaleRow[];
  /** Shares still to vest, from the broker's schedule or, before it arrives, from dates the user typed. */
  coming: { vest_on: string; shares: number; id: number | null }[];
  /** The broker reported that nothing is left to vest. */
  settled: boolean;
  /** Cash at the same broker, as of its last pull. */
  cash: InvestmentAccount | null;
  /** When an optional look at the broker's site is worthwhile. Null until the first pull. */
  recheckOn: string | null;
  missing: string[];
}

/** Dividends, share plans and new grants do not show in a fixed schedule, so a rare check is suggested, never required. */
export const recheckDate = (verifiedOn: string) => {
  const d = new Date(`${verifiedOn}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 6);
  return d.toISOString().slice(0, 10);
};

const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export async function holdings(): Promise<Holding[]> {
  const [nw, vests, sales, typed] = await Promise.all([
    netWorth(),
    q<Record<string, unknown>>(
      `SELECT g.account_id, g.grant_ref, to_char(g.granted_on, 'YYYY-MM-DD') AS granted_on, g.grant_fmv, g.tax_track, g.plan_type, to_char(v.vest_on, 'YYYY-MM-DD') AS vest_on, v.shares, v.vested,
          v.vest_fmv, v.shares_withheld, v.tax_withheld_usd, v.projected, v.added_shares, to_char(g.granted_on + interval '24 months', 'YYYY-MM-DD') AS capital_from
       FROM rsu_vests v JOIN rsu_grants g ON g.id = v.grant_id ORDER BY v.vest_on, g.grant_ref`),
    q<Record<string, unknown>>(
      `SELECT account_id, sale_ref, to_char(sold_on, 'YYYY-MM-DD') AS sold_on, shares, price, grant_ref, proceeds_usd, fees_usd, tax_withheld_ils, gain_usd FROM rsu_sales ORDER BY sold_on DESC`),
    q<{ id: number; account_id: number; vest_on: string; shares: string }>("SELECT id, account_id, to_char(vest_on, 'YYYY-MM-DD') AS vest_on, shares FROM share_vests WHERE vest_on >= current_date ORDER BY vest_on"),
  ]);
  return nw.accounts.filter((a) => a.kind === "rsu").map((account) => {
    const mine = vests.filter((v) => v.account_id === account.id).map((v) => ({
      ...(v as unknown as VestRow), shares: Number(v.shares), grant_fmv: n(v.grant_fmv), vest_fmv: n(v.vest_fmv), shares_withheld: n(v.shares_withheld), tax_withheld_usd: n(v.tax_withheld_usd), added_shares: n(v.added_shares),
    }));
    const sold = sales.filter((s) => s.account_id === account.id).map((s) => ({
      ...(s as unknown as SaleRow), shares: Number(s.shares), price: n(s.price), proceeds_usd: n(s.proceeds_usd), fees_usd: n(s.fees_usd), tax_withheld_ils: n(s.tax_withheld_ils), gain_usd: n(s.gain_usd),
    }));
    const open = mine.filter((v) => !v.vested);
    const vested = mine.filter((v) => v.vested);
    const settled = Boolean(account.verified_on) && n(account.unvested_shares) === 0;
    const missing = [
      !account.verified_on && "מספר מניות מאומת מהברוקר",
      !mine.length && (settled ? "פירוט המענקים: תאריך, מחיר ומסלול מס" : "מענקים ולוח הבשלה"),
      mine.some((v) => !v.granted_on) && "תאריכי הענקה",
      mine.some((v) => v.grant_fmv === null) && "מחיר המניה ביום ההענקה",
      mine.some((v) => !v.tax_track) && "מסלול המס (102 הוני או פירותי)",
      vested.some((v) => v.vest_fmv === null) && "מחיר המניה ביום ההבשלה",
      vested.some((v) => v.tax_withheld_usd === null) && "מס שנוכה בהבשלה",
      sold.some((s) => s.gain_usd === null || s.tax_withheld_ils === null) && "רווח ומס במכירות",
    ].filter(Boolean) as string[];
    return {
      cash: nw.accounts.find((a) => a.kind === "brokerage" && a.currency === "USD" && a.provider !== "" && a.provider === account.provider) ?? null,
      recheckOn: account.verified_on ? recheckDate(account.verified_on) : null,
      account, verified: Boolean(account.verified_on), price: account.shares ? account.value / account.shares : 0, rate: account.value ? account.value_ils / account.value : 0,
      vests: mine, sales: sold, missing, settled,
      coming: settled ? [] : mine.length ? open.map((v) => ({ vest_on: v.vest_on, shares: v.shares, id: null })) : typed.filter((v) => v.account_id === account.id).map((v) => ({ vest_on: v.vest_on, shares: Number(v.shares), id: v.id })),
    };
  });
}

export interface Exposure { stock: number; unvested: number; ofInvested: number; ofNet: number; usd: number; usdOfInvested: number; usdNoted: boolean }

/** How much of the household's money rides on the two employers and on the dollar. */
export async function exposure(list: Holding[]): Promise<Exposure> {
  const [nw, foreign] = await Promise.all([
    netWorth(),
    q<{ account_id: number; s: string }>("SELECT account_id, sum(value) AS s FROM positions WHERE currency = 'USD' GROUP BY 1"),
  ]);
  const stock = list.reduce((s, h) => s + h.account.value_ils, 0);
  const unvested = list.filter((h) => h.verified).reduce((s, h) => s + h.coming.reduce((x, v) => x + v.shares, 0) * h.price * h.rate, 0);
  const rate = list.find((h) => h.rate)?.rate ?? 0;
  const inUsd = nw.accounts.filter((a) => a.currency === "USD").reduce((s, a) => s + a.value_ils, 0);
  const shekel = new Set(nw.accounts.filter((a) => a.currency === "ILS").map((a) => a.id));
  const usd = inUsd + foreign.filter((f) => shekel.has(f.account_id)).reduce((s, f) => s + Number(f.s) * rate, 0);
  const pct = (x: number, of: number) => (of > 0 ? (x / of) * 100 : 0);
  return { stock, unvested, ofInvested: pct(stock, nw.investments), ofNet: pct(stock, nw.net), usd, usdOfInvested: pct(usd, nw.investments), usdNoted: foreign.length > 0 };
}

export const daysTo = (day: string) => Math.round((Date.parse(day) - Date.parse(today())) / 86_400_000);
