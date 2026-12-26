/** One search rule for every search box: the ticker, a common word for a commodity or theme, or the start of a word in the name. */
export const ALIASES: Record<string, string[]> = {
  oil: ["USO", "BNO", "XLE", "CL=F", "BZ=F"], crude: ["USO", "BNO", "CL=F"], petroleum: ["USO", "BNO"], brent: ["BNO", "BZ=F"], wti: ["USO", "CL=F"], energy: ["XLE"], silver: ["SLV", "SI=F"], gold: ["GLD", "GC=F"],
  copper: ["CPER", "HG=F"], gas: ["UNG", "NG=F"], "natural gas": ["UNG", "NG=F"], wheat: ["WEAT", "ZW=F"], corn: ["DBA"], food: ["DBA"], agriculture: ["DBA"], commodity: ["DBC", "PDBC"], commodities: ["DBC", "PDBC"],
  "s&p": ["SPY", "^GSPC"], "s&p 500": ["SPY", "^GSPC"], sp500: ["SPY", "^GSPC"], nasdaq: ["QQQ", "^NDX"], bonds: ["BND", "IEF", "TLT", "SHY"], israel: ["EIS"], "tel aviv": ["TA35.TA", "^TA125.TA"], fear: ["^VIX"], volatility: ["^VIX"], dollar: ["USDILS=X"], shekel: ["USDILS=X"], google: ["GOOGL", "GOOG"], facebook: ["META"],
};
const plain = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}&]+/gu, " ").trim();

/** How well a security fits the text, lower is better; null when it does not. */
export function searchRank(a: { symbol: string; name?: string | null }, text: string): number | null {
  const t = text.trim(); if (!t) return 0;
  const up = t.toUpperCase(), s = a.symbol.toUpperCase(), base = s.replace(/\.TA$/, ""), p = plain(t), words = ` ${plain(a.name ?? "")}`;
  if (s === up || base === up) return 0;
  const alias = Object.entries(ALIASES).filter(([k]) => k === p || (p.length >= 3 && k.startsWith(p))).flatMap(([, v]) => v).indexOf(s);
  if (alias >= 0) return 1 + alias / 100;
  if (base.startsWith(up)) return 2;
  if (p && words.startsWith(` ${p}`)) return 3;
  if (p.length >= 2 && words.includes(` ${p}`)) return 4;
  return null;
}
export function search<T extends { symbol: string; name?: string | null }>(list: T[], text: string): T[] {
  return list.map((a) => [a, searchRank(a, text)] as const).filter((x): x is readonly [T, number] => x[1] != null).sort((a, b) => a[1] - b[1]).map(([a]) => a);
}
