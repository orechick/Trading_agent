const clean = (s) => s.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/[\u00a0\u202f]/g, " ").trim();

/** One exact amount out of a piece of page text, or null when there is none, several, or only a rounded one ("234K"). */
export function parseAmount(raw) {
  const s = clean(raw);
  const found = s.match(/\d(?:[\d.,'’]*\d)?/g) ?? [];
  if (found.length !== 1) return null;
  if (/\d\s*(?:[KMB]\b|אלף|מיליון|מ['׳]|%)/i.test(s)) return null;
  let n = found[0].replace(/['’]/g, "");
  const comma = n.lastIndexOf(",");
  const dot = n.lastIndexOf(".");
  if (comma >= 0 && dot >= 0) n = comma > dot ? n.replace(/\./g, "").replace(",", ".") : n.replace(/,/g, "");
  else if (comma >= 0) n = /^\d{1,3}(,\d{3})+$/.test(n) ? n.replace(/,/g, "") : n.replace(",", ".");
  else if (n.split(".").length > 2) n = n.replace(/\./g, "");
  const value = Number(n);
  if (!Number.isFinite(value)) return null;
  const negative = /[-−]\s*[₪$]?\s*\d|\d\s*[-−]\s*$|\(\s*[₪$]?\s*\d[^)]*\)/.test(s);
  const currency = /₪|ש["״]ח|\bILS\b|\bNIS\b/.test(s) ? "ILS" : /\$|\bUSD\b/.test(s) ? "USD" : /[€£]|\b(EUR|GBP)\b/.test(s) ? "OTHER" : null;
  return { value: negative ? -value : value, currency };
}

/** A day-first or ISO date in the text, as YYYY-MM-DD; null when there is none or it is in the future. */
export function parseDate(raw, today = new Date().toISOString().slice(0, 10)) {
  const s = clean(raw);
  const iso = /(\d{4})-(\d{2})-(\d{2})/.exec(s);
  const dmy = /(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?!\d)/.exec(s);
  const [y, m, d] = iso ? iso.slice(1) : dmy ? [dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3], dmy[2], dmy[1]] : [];
  if (!y) return null;
  const out = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  const at = new Date(`${out}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === out && out <= today ? out : null;
}
