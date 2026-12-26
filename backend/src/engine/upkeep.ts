/** Keeps the list of securities current: who is in the indexes, prices for whoever is new, and tidying up afterwards. */
import { getSetting, setSetting } from "../db.js";
import { membersDue, refreshMembers, tidyMembers } from "../data/members.js";
import { refreshPrices, refreshQueue } from "../data/prices.js";
import { forgetTable, refreshQuotes } from "../data/quotes.js";

let working: Promise<any> | null = null;
/** Prices were still on their way when the server last stopped. */
export const tidyPending = () => getSetting<boolean>("members_loading", false);

/** Once a month, or now when forced. With `prices` it also loads the history of new members, which takes a few minutes. */
export function updateMembers(force = false, prices = true) {
  return (working ??= (async () => {
    const due = force || (await membersDue()), out: Record<string, unknown> = {};
    if (due) { const s = await refreshMembers(); out.current = s.current; out.added = s.added; out.left = s.left; if (Object.keys(s.errors).length) out.errors = s.errors; await setSetting("members_loading", true); }
    if (prices && (due || (await tidyPending()))) {
      const r = await refreshPrices(await refreshQueue(), { budgetMs: 40 * 60_000 });
      out.prices = { asked: r.length, ok: r.filter((x) => x.ok).length, failed: r.filter((x) => !x.ok).length };
      out.tidy = await tidyMembers(); await setSetting("members_loading", false);
      out.quotes = await refreshQuotes();
    }
    forgetTable();
    return due || Object.keys(out).length ? out : { upToDate: true };
  })().finally(() => { working = null; }));
}
