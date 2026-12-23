/**
 * What an investor would have got over a week, a month … five years, starting on any day after the
 * learning cut-off. Every number comes from days the strategy choice never saw.
 */
export const FORWARD_HORIZONS = [
  { label: "1 week", days: 7 }, { label: "1 month", days: 30 }, { label: "3 months", days: 91 }, { label: "6 months", days: 182 },
  { label: "1 year", days: 365 }, { label: "1.5 years", days: 548 }, { label: "2 years", days: 730 }, { label: "5 years", days: 1826 },
];
export interface ForwardRow {
  label: string; days: number;
  /** Start days tried, and how many windows fit without overlapping: the second is how much evidence there really is. */
  starts: number; independent: number;
  avg: number | null; median: number | null; worst: number | null; best: number | null; positive: number | null;
  benchmark: number | null; beat: number | null;
}
export interface Line { dates: string[]; equity: number[] }

const DAY = 86400000;
export function forwardWindows(curve: Line, bench: Line | null, after: string): ForwardRow[] {
  const T = curve.dates.length - 1, t = curve.dates.map((d) => Date.parse(d));
  // the last learning day is the first day money could have been invested
  let from = 0; while (from < T && curve.dates[from + 1] <= after) from++;
  const benchAt = bench ? new Map(bench.dates.map((d, i) => [d, bench.equity[i]])) : null;
  return FORWARD_HORIZONS.map(({ label, days }) => {
    const r: number[] = [], b: number[] = []; let beat = 0, end = from;
    for (let i = from; i < T; i++) {
      const due = t[i] + days * DAY;
      if (due > t[T]) break;
      while (t[end] < due) end++;
      const x = curve.equity[end] / curve.equity[i] - 1; r.push(x);
      const p = benchAt?.get(curve.dates[i]), q = benchAt?.get(curve.dates[end]);
      if (p && q) { b.push(q / p - 1); if (x > q / p - 1) beat++; }
    }
    const n = r.length, sorted = [...r].sort((x, y) => x - y), mean = (v: number[]) => (v.length ? v.reduce((x, y) => x + y, 0) / v.length : null);
    return { label, days, starts: n, independent: n ? Math.max(1, Math.floor((t[T] - t[from]) / (days * DAY))) : 0,
      avg: mean(r), median: n ? (sorted[(n - 1) >> 1] + sorted[n >> 1]) / 2 : null, worst: n ? sorted[0] : null, best: n ? sorted[n - 1] : null,
      positive: n ? r.filter((x) => x > 0).length / n : null, benchmark: mean(b), beat: b.length ? beat / b.length : null };
  });
}
