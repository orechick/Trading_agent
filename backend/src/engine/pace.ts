/**
 * How far a long calculation is and how long it still needs. The steps take very different times, so progress is
 * measured against how long each one took last time, corrected for how fast the server is today.
 */
export interface Timeline { marks: [string, number][]; total: number }
export class Pace {
  private marks: [string, number][] = []; private start: number;
  constructor(private before: Timeline | null, private now: () => number = Date.now) { this.start = now(); }
  mark(step: string) { this.marks.push([step, this.now() - this.start]); }
  view(): { progress: number; etaSec: number | null } {
    const spent = this.now() - this.start, last = this.marks[this.marks.length - 1], old = this.before;
    if (!old || !last || old.total <= 0) return { progress: 0, etaSec: null };
    const i = old.marks.findIndex(([s]) => s === last[0]); if (i < 0) return { progress: 0, etaSec: null };
    const at = old.marks[i][1], next = old.marks[i + 1]?.[1] ?? old.total, speed = at > 5000 ? Math.max(0.2, Math.min(4, last[1] / at)) : 1;
    // inside a step the clock moves on, but never past the step's own end
    const inside = Math.min(next, at + (spent - last[1]) / speed), left = (old.total - inside) * speed;
    return { progress: Math.max(0.01, Math.min(0.99, inside / old.total)), etaSec: Math.max(5, Math.round(left / 1000)) };
  }
  done(): Timeline { return { marks: this.marks, total: this.now() - this.start }; }
}
