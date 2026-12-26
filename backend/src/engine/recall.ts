/**
 * Results that only depend on past prices stay valid tomorrow. This keeps them in memory together with a print of the
 * prices they came from, and hands them back as long as that print still matches. A dividend rescales a whole price
 * history, so the print looks at growth inside the window, which such a rescaling leaves alone.
 */
export class Recall<T> {
  private kept = new Map<string, { print: number[]; value: T }>();
  constructor(private max: number) {}
  get(key: string, print: number[], make: () => T): T {
    const old = this.kept.get(key);
    if (old && old.print.length === print.length && print.every((x, i) => Math.abs(x - old.print[i]) <= 1e-6 * (1 + Math.abs(x)))) return old.value;
    const value = make();
    this.kept.delete(key);
    if (this.kept.size >= this.max) this.kept.delete(this.kept.keys().next().value!);
    this.kept.set(key, { print, value });
    return value;
  }
  get size() { return this.kept.size; }
}

export const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); return (h ^ (h >>> 15)) >>> 0; };

/** Average growth in each fifth of the window, every security with its own weight so that two changes cannot cancel out. */
export function pricePrint(symbols: string[], prices: number[][], idx = symbols.map((_, i) => i), last = prices.length - 1): number[] {
  const PARTS = 5, out = new Array<number>(PARTS + 1).fill(0), c = idx.map((i) => (0.5 + (hash(symbols[i]) % 1000) / 1000) / prices[0][i]);
  for (let t = 0; t <= last; t++) { const k = Math.min(PARTS - 1, Math.floor((t * PARTS) / (last + 1))), row = prices[t]; let s = 0; for (let j = 0; j < idx.length; j++) s += c[j] * row[idx[j]]; out[k] += (s * PARTS) / (last + 1); }
  out[PARTS] = hash(idx.map((i) => symbols[i]).join()) % 1e9;
  return out;
}
