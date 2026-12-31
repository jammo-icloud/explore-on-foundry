/** The time window: scrubbing, resizing and playing. Every engine shares this one; none keeps its own clock. */
export const DAY = 86_400_000, WEEK = 7 * DAY, MIN_WINDOW = WEEK;
export type Why = 'drag' | 'init' | 'play';
export interface Timer { every(fn: () => void, ms: number): unknown; stop(handle: any): void }

export class Timeline {
  start = 0; end = 1; from = 0; to = 1;
  private handle: unknown = null; private heard: Array<(why: Why) => void> = [];
  constructor(private timer: Timer) {}
  onChange(fn: (why: Why) => void) { this.heard.push(fn); }
  get playing() { return this.handle !== null; }
  load(period: [number, number], window: [number, number]) { this.stop(); [this.start, this.end] = period; this.set(window[0], window[1], 'init'); }
  /** Keeps the span asked for, inside the period, and never shorter than a week. */
  set(a: number, b: number, why: Why = 'drag') {
    const span = Math.min(Math.max(b - a, MIN_WINDOW), Math.max(this.end - this.start, 1));
    this.from = Math.max(this.start, Math.min(a, this.end - span)); this.to = Math.min(this.end, this.from + span);
    if (why === 'drag') this.stop();
    this.tell(why);
  }
  move(ms: number) { this.set(this.from + ms, this.to + ms); }
  has(t: number) { return t >= this.from && t <= this.to; }
  play() {
    const span = this.to - this.from;
    if (this.to >= this.end) this.set(this.start, this.start + span, 'play');
    this.handle ??= this.timer.every(() => { if (this.to >= this.end) this.stop(); else this.set(this.from + WEEK, this.from + WEEK + span, 'play'); }, 350);
    this.tell('play');
  }
  stop() { if (this.handle === null) return; this.timer.stop(this.handle); this.handle = null; this.tell('play'); }
  private tell(why: Why) { for (const f of this.heard) f(why); }
}
