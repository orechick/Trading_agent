/** Which stored headlines and posts are worth showing to an investor, and where each one came from. */
const PROFANITY = /\b(a\$\$|a\*\*|ass(?:hole|es)?|arse|bastards?|bitch\w*|bull\s?shit|crap\w*|cunt\w*|damn\w*|dick(?:head)\w*|dumb\s?ass\w*|f+u+c+k+\w*|f\*+k?\w*|fck\w*|fking|goddamn|hell no|horse\s?shit|motherf\w*|piss\w*|pussy|retard\w*|sh[i!*]t\w*|stfu|suck(?:s|ers?)?|tits|wtf|whore\w*)(?![\w$*])/i;
const PROMOTION = new RegExp([
  "contract selected", "buy zone", "target zone", "entry zone", "stop[- ]?loss", "potential upside", "\\btp ?\\d\\b", "take profit", "\\d+ ?% ?roi", "r/r ratio", "price target hit",
  "updates via", "join (?:us|our|my|the)", "sign ?up", "subscribe", "free trial", "discount", "promo code", "link in bio", "follow (?:me|us|for)", "dm me", "discord", "telegram", "\\bt\\.me/", "whatsapp", "patreon", "substack\\.com",
  "we flagged", "trade ideas?", "alerts?\\.com", "optionsflow", "option(?:s)? flow", "golden (?:call |put )?sweep", "flagged premium", "in premium", "call premium", "youtu\\.?be", "strategy guide", "\\bclosed \\$", "entry:", "gain: ?\\+", "the trades:", "for more (?:market )?insight", "not financ",
].join("|"), "i");

export interface Shown { title: string; publisher: string; kind: "News" | "StockTwits" | "Reddit" }
const KIND: Record<string, Shown["kind"]> = { stocktwits: "StockTwits", reddit: "Reddit" };

/** Google News puts the publisher after the last dash. */
export function sourceOf(title: string, source: string): Shown {
  const kind = KIND[source] ?? "News", cut = kind === "News" ? title.lastIndexOf(" - ") : -1;
  const publisher = cut > 0 ? title.slice(cut + 3).trim() : "";
  return publisher && publisher.length <= 45 ? { title: title.slice(0, cut).trim(), publisher, kind } : { title, publisher: kind === "News" ? "News" : kind, kind };
}

/** True for abuse, adverts, trade calls and posts that say nothing. */
export function isNoise(title: string, source: string): boolean {
  if (PROFANITY.test(title)) return true;
  if (!(source in KIND)) return false;                      // publishers are only checked for language
  if (/\bdicks?\b(?!['’])/i.test(title)) return true;           // a shop and a first name in headlines, abuse in posts
  const words = title.replace(/https?:\/\/\S+/g, " ").replace(/\$[A-Za-z.]+/g, " ").match(/[A-Za-z]{2,}/g) ?? [];
  if (words.length < 8) return true;                         // "MU going up" is not information
  if ((title.match(/\$[A-Za-z]{1,6}\b/g) ?? []).length > 4) return true;
  if ((title.match(/\p{Extended_Pictographic}/gu) ?? []).length > 2) return true;
  return PROMOTION.test(title);
}

export interface StoredItem { title: string; source: string; url?: string | null }
/** Drop noise and repeats, and name the publisher. */
export function cleanNews<T extends StoredItem>(rows: T[]): (T & Shown)[] {
  const seen = new Set<string>(), out: (T & Shown)[] = [];
  for (const r of rows) {
    if (isNoise(r.title, r.source)) continue;
    const s = sourceOf(r.title, r.source), key = s.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    if (seen.has(key)) continue;
    seen.add(key); out.push({ ...r, ...s });
  }
  return out;
}
