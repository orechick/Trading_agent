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

// ---------- is it about this company at all ----------
const GENERIC = new Set("the and of inc corp group holdings holding company companies systems system technologies technology international global energy financial bank bancorp insurance industries industrial brands foods resources partners communications software solutions services pharmaceuticals therapeutics motors airlines labs networks media capital realty properties trust stock stores general american united national first southern western northern eastern new public real best advanced applied universal digital health medical materials chemicals water power electric gas oil petroleum hotels resorts home old great big".split(" "));
/** Company names and tickers that are everyday words, or the names of other firms abroad. */
const EVERYDAY = new Set("matrix target gap match block visa delta nova one formula max summit electra fox phoenix strauss mega clal discount union key ball chase dollar monster progressive principal travelers citizens regions discover prudential constellation dominion ross waters republic lam fair arch carrier corning crown garmin zoom snap unity roku toast square twist paramount intuitive mirage dynamics equity essential extra federal fortune host hunt iron jacobs loews masco nucor paychex pool quest ralph rollins stanley steel synchrony tractor trade tyler vulcan west workday".split(" "));
const WORD_TICKERS = new Set("A ALL ARE CAT COST DAY F C T V O D K L J G ON IT SO NOW KEY LOW HAS WELL FAST ICE BIG ONE MA PM EL AM PH TEAM POOL TECH NICE CF ES HD IP MO RF RL AI EA GEN HAL HUM PEG PPL SEE TAP TEL WAT WM WY LIN SHOP APP SNAP NET PATH OPEN PLAY".split(" "));
const STOCK_TALK = /\b(stocks?|shares?|earnings|revenue|quarter(?:ly)?|q[1-4]|results|dividend|analysts?|upgrades?|downgrades?|price target|guidance|investors?|ceo|nyse|nasdaq|profit|sales|outlook|acquires?|acquisition)\b/i, ISRAEL = /\b(israel\w*|tel aviv|tase|nis|shekels?)\b/i;
/** Pages that list a price, an option or a machine-made forecast carry a headline but no news. */
const QUOTE_PAGE = /stock price,? (?:news|quote|today|live)|stock quote|share price today|live chart|quote (?:&|and) history|price (?:&|and) (?:news|forecast)|(?:stock|share) (?:price )?(?:forecasts?|predictions?)\b.*(?:20\d\d|should you buy|yahoo|coincodex)|\b(?:put|call) \([A-Z]+\d{6}|\bIPO date:|- Stock Analysis\b|持股/i;
export const isQuotePage = (title: string) => QUOTE_PAGE.test(title);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Does a headline speak about this company? A search for "Matrix" also finds a film and an Indian firm. */
export function isAbout(title: string, a: { symbol: string; name: string; market?: string; kind?: string }): boolean {
  if (a.kind === "etf") return true;                       // funds are searched by ticker, and their news is about the market they follow
  const t = a.symbol.replace(/\.TA$/, ""), cut = title.lastIndexOf(" - "), text = cut > 20 ? title.slice(0, cut) : title, tick = esc(t).replace("-", "[-. ]?");
  if (new RegExp(`(\\$|[(:]\\s?)${tick}\\b`).test(text)) return true;
  if (t.length > 1 && !WORD_TICKERS.has(t) && new RegExp(`(^|[^A-Za-z.])${tick}([^A-Za-z]|$)`).test(text)) return true;
  const name = a.name.replace(/[.,]/g, "").trim(), words = name.split(/\s+/), local = a.market !== "IL" || ISRAEL.test(title);
  if (words.length > 1 && text.includes(name)) return local || words.some((w) => !GENERIC.has(w.toLowerCase()) && !EVERYDAY.has(w.toLowerCase()));
  if (words.some((w) => /^[A-Z][A-Z&]+$/.test(w) && !WORD_TICKERS.has(w) && new RegExp(`\\b${esc(w)}\\b`).test(text))) return local;
  const own = words.filter((w) => w.length >= 4 && !GENERIC.has(w.toLowerCase())), has = (w: string) => new RegExp(`\\b${esc(w)}\\b`).test(text);
  if (own.some((w) => !EVERYDAY.has(w.toLowerCase()) && has(w))) return true;
  return own.some(has) && STOCK_TALK.test(text) && local;
}
/** News worth showing: about the company it is filed under, and more than a price page. */
export function relevant<T extends StoredItem & { symbol: string }>(rows: T[], assets: Map<string, { symbol: string; name: string; market?: string; kind?: string }>): T[] {
  return rows.filter((r) => r.source in KIND || (!isQuotePage(r.title) && (!assets.has(r.symbol) || isAbout(r.title, assets.get(r.symbol)!))));
}
