/**
 * Analyst ratings as the news states them. A headline counts only when it names a known research firm, the company it
 * was collected for, and a rating or a price target. Anything less clear is left out rather than guessed.
 */
export type Rating = "buy" | "hold" | "sell";
const WORDS: [Rating, RegExp][] = [
  ["buy", /\babove average\b/i],
  ["sell", /\b(sell|underperform(er)?|underweight|reduce|negative|below average|trim|avoid)\b/i],
  ["hold", /\b(hold|neutral|equal[- ]?weight|market perform(er)?|sector perform(er)?|peer perform(er)?|in[- ]?line|sector weight|market weight|perform|mixed|fair value|average|core)\b/i],
  ["buy", /\b(buy|outperform(er)?|overweight|positive|accumulate|add|top pick|conviction)\b/i],
];
/** The firm's own word as buy, hold or sell. A word that is not known is not guessed. */
export function ratingOf(grade: string): Rating | null {
  return WORDS.find(([, re]) => re.test(grade))?.[0] ?? null;
}

/** Firms under one name each, whichever way Yahoo or a headline writes them. */
const FIRMS: [string, RegExp][] = ([
  ["Goldman Sachs", "Goldman(?: Sachs)?"], ["Morgan Stanley", "Morgan Stanley"], ["JPMorgan", "J\\.?\\s?P\\.? ?Morgan(?: Chase)?"], ["Bank of America", "Bank of America(?: Securities)?|BofA(?: Securities)?|B of A(?: Securities)?"],
  ["Citigroup", "Citigroup|Citi"], ["UBS", "UBS(?: Group)?"], ["Barclays", "Barclays"], ["Deutsche Bank", "Deutsche Bank"], ["Wells Fargo", "Wells Fargo"], ["Jefferies", "Jefferies"], ["Mizuho", "Mizuho"],
  ["Evercore ISI", "Evercore(?: ISI)?(?: Group)?"], ["Piper Sandler", "Piper Sandler"], ["RBC Capital", "RBC(?: Capital)?(?: Markets)?|Royal Bank of Canada"], ["TD Cowen", "(?:TD )?Cowen"], ["KeyBanc", "Key[Bb]anc(?: Capital Markets)?"],
  ["Stifel", "Stifel(?: Nicolaus)?"], ["Raymond James", "Raymond James"], ["Needham", "Needham"], ["Wedbush", "Wedbush"], ["BTIG", "BTIG(?: Research)?"], ["Oppenheimer", "Oppenheimer"], ["Bernstein", "(?:Sanford C\\. )?Bernstein"],
  ["HSBC", "HSBC"], ["Truist", "Truist(?: Securities)?"], ["Susquehanna", "Susquehanna"], ["Rosenblatt", "Rosenblatt"], ["Loop Capital", "Loop Capital"], ["Canaccord", "Canaccord(?: Genuity)?"], ["Baird", "(?:Robert W\\. )?Baird"],
  ["BMO Capital", "BMO(?: Capital)?(?: Markets)?"], ["Scotiabank", "Scotiabank"], ["Citizens JMP", "Citizens JMP|JMP Securities"], ["Guggenheim", "Guggenheim"], ["Cantor Fitzgerald", "Cantor(?: Fitzgerald)?"], ["William Blair", "William Blair"],
  ["Wolfe Research", "Wolfe Research"], ["DA Davidson", "D\\.?\\s?A\\.? Davidson"], ["Stephens", "Stephens(?: & Co\\.?)?"], ["Northland", "Northland(?: Capital)?"], ["Argus", "Argus Research"], ["Erste Group", "Erste(?: Group)?"],
  ["Macquarie", "Macquarie"], ["Nomura", "Nomura"], ["Daiwa", "Daiwa"], ["BNP Paribas", "(?:BNP Paribas )?Exane|BNP Paribas"], ["Melius", "Melius"], ["Roth", "Roth (?:Capital|MKM)"], ["HC Wainwright", "H\\.?\\s?C\\.? Wainwright"],
  ["Leerink", "Leerink(?: Partners)?"], ["Craig-Hallum", "Craig[- ]Hallum"], ["CFRA", "CFRA"], ["Redburn", "Redburn(?: Atlantic)?|Rothschild & Co Redburn"], ["Berenberg", "Berenberg"], ["Morningstar", "Morningstar"], ["Freedom Capital", "Freedom Capital"],
] as [string, string][]).map(([name, re]) => [name, new RegExp(`(?<![\\w&])(?:${re})(?!\\w)`)]);
/** Every firm a text names. */
export const firmsIn = (text: string) => FIRMS.filter(([, re]) => re.test(text)).map(([n]) => n);
export const firmName = (raw: string) => { const f = firmsIn(raw.replace(/^Keybanc/, "KeyBanc").replace(/^JP Morgan/, "JPMorgan")); return f.length === 1 ? f[0] : raw.trim(); };

const GENERIC = new Set(["american", "first", "general", "united", "international", "global", "national", "the", "applied", "advanced", "public", "universal", "texas", "southern", "digital", "electronic", "western", "west", "east", "bank", "capital", "super", "world", "old", "new", "one", "best", "block", "target", "match", "gap", "ball", "news"]);
/** Whether a headline is about this company: its ticker in brackets, or its name. */
export function about(title: string, symbol: string, name: string): boolean {
  const t = symbol.replace(/\.TA$/, ""), esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (new RegExp(`(\\(|:|\\$)\\s?${esc(t)}\\b`).test(title)) return true;
  const words = name.replace(/\b(Inc|Corp|Corporation|Company|Co|Ltd|PLC|plc|Group|Holdings?|N\.?V|S\.?A)\b\.?/g, " ").split(/[\s,]+/).filter(Boolean); if (!words.length) return false;
  const need = GENERIC.has(words[0].toLowerCase()) || words[0].length < 3 ? words.slice(0, 2) : words.slice(0, 1);
  return new RegExp(`(?<!\\w)${need.map(esc).join("\\s+")}(?!\\w)`, "i").test(title);
}

const GRADE = "strong[- ]buy|buy|outperform(?:er)?|overweight|accumulate|positive|sector outperform|market outperform|hold|neutral|equal[- ]?weight|market perform|sector perform|peer perform|in[- ]line|sell|underperform(?:er)?|underweight|reduce|negative";
const TO = new RegExp(`\\b(?:to|at|with|as|its|their|an?|the|maintains?|reiterates?|keeps?|reaffirms?|reissues?)\\s+(?:an?\\s+)?["“'‘]?(${GRADE})["”'’]?(?=$|[\\s,.;:)])`, "gi"), RATED = new RegExp(`["“'‘]?\\b(${GRADE})["”'’]?\\s+(?:stock\\s+)?rating\\b`, "i"), FROM = new RegExp(`\\bfrom\\s+["“'‘]?(${GRADE})\\b`, "i");
const LIST = /\b(analyst calls|stocks? to watch|and more|these (?:\d+ )?stocks|biggest|movers|top (?:calls|upgrades|downgrades)|stock market today|consensus|average price target|price predictions?|forecast)\b/i;
const money = (x: string | undefined) => { const n = x ? Number(x.replace(/,/g, "").replace(/\.$/, "")) : NaN; return Number.isFinite(n) && n > 0 ? n : null; };

export interface Headline { firm: string; grade: string | null; rating: Rating | null; action: "new" | "up" | "down" | "same"; target: number | null; before: number | null }
export function readHeadline(raw: string, symbol: string, name: string): Headline | null {
  const title = raw.replace(/\s+[-–|]\s+[^-–|]{2,40}$/, "").replace(/\s+/g, " ").trim(), firms = firmsIn(title);
  if (firms.length !== 1 || LIST.test(title) || firmsIn(name).length || !about(title, symbol, name)) return null;
  const up = /\bupgrad(?:e[sd]?|ing)\b/i.test(title), down = /\bdowngrad(?:e[sd]?|ing)\b/i.test(title), start = /\b(initiat\w+|starts?|started|begins?|resum\w+|assum\w+)\b/i.test(title) && /\b(coverage|at|with)\b/i.test(title); if (up && down) return null;
  const targeted = /\b(?:price\s+)?(?:target|objective)|\bPT\b/i.test(title), acts = up || down || start || /\b(maintain\w*|reiterat\w*|keeps?|kept|reaffirm\w*|reissu\w*|restat\w*|sticks?|remains?|given|gives|rating|rates?|rated)\b/i.test(title);
  const from = FROM.exec(title)?.[1], tos = [...title.matchAll(TO)].map((m) => m[1]).filter((x) => x !== from), grade = acts || targeted ? (tos.length ? tos[tos.length - 1] : RATED.exec(title)?.[1] ?? null) : null;
  let target: number | null = null, before: number | null = null;
  if (targeted) {
    target = money(/\bto\s+\$([\d,]+(?:\.\d+)?)/i.exec(title)?.[1] ?? /\$([\d,]+(?:\.\d+)?)\s+(?:price\s+)?(?:target|objective|PT)/i.exec(title)?.[1] ?? /(?:target|objective|PT)\s+(?:of|at|is)?\s*\$([\d,]+(?:\.\d+)?)/i.exec(title)?.[1]);
    before = money(/\bfrom\s+\$([\d,]+(?:\.\d+)?)/i.exec(title)?.[1]);
  }
  if (!grade && target == null) return null;
  return { firm: firms[0], grade: grade ? grade.replace(/(^|[\s-])\w/g, (c) => c.toUpperCase()) : null, rating: grade ? ratingOf(grade) : null, action: up ? "up" : down ? "down" : start ? "new" : "same", target, before };
}
