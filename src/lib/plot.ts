/**
 * The plot inside a figure, found from its own ruled lines: a section or chart is framed by, and often ruled with,
 * level lines that start and stop at the same two places. Works on the picture's pixels, so no model says where things are.
 */
import { PNG } from 'pngjs';

/** One plot, in pixels: its sides, the height of each level line in it, and where ticks stand on its top edge. */
export interface Plot { x0: number; x1: number; lines: number[]; ticks: number[] }
export interface Plots { width: number; height: number; plots: Plot[] }

/** A ruled line is darker than what is just beside it, by this much, over most of a stretch. Noise isn't, and a thin grey line still is. */
const DARKER = 14, REACH = 3, WINDOW = 40, MOST = 0.6, SHORTEST = 0.5, GAP = 6, SAME = 0.02;
interface Ends { x0: number; x1: number }
/** `clear`: its ends, when nothing breaks it. */
interface Line extends Ends { y: number; n: number; clear: Ends | null }

export function findPlots(png: Buffer): Plots {
  const { width, height, data } = PNG.sync.read(png), light = new Float32Array(width * height);
  for (let i = 0; i < light.length; i++) { const o = i * 4, a = data[o + 3] / 255; light[i] = 255 * (1 - a) + a * (data[o] * 3 + data[o + 1] * 6 + data[o + 2]) / 10; }
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= width || y >= height ? 255 : light[y * width + x]);

  const lines: Line[] = [], on = new Uint8Array(width);
  for (let y = 0; y < height; y++) {
    let total = 0;
    for (let x = 0; x < width; x++) { on[x] = at(x, y) + DARKER < Math.min(at(x, y - REACH), at(x, y + REACH)) ? 1 : 0; total += on[x]; }
    if (total < width * SHORTEST * MOST) continue;
    const ends = mostly(on), clear = unbroken(on);
    if (!ends || ends.x1 - ends.x0 < width * SHORTEST) continue;
    const l = lines.at(-1); // a line can be a few pixels thick: its middle, and the ends of its clearest row
    if (l && y - (l.y + (l.n - 1) / 2) <= 1.5) { l.n++; l.y += 0.5; l.clear ??= clear; } else lines.push({ y, n: 1, ...ends, clear });
  }
  const groups: Line[][] = [];
  for (const l of lines) { const g = groups.find((q) => Math.abs(q[0].x0 - l.x0) <= width * SAME && Math.abs(q[0].x1 - l.x1) <= width * SAME); if (g) g.push(l); else groups.push([l]); }
  const middle = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1];
  return {
    width, height, plots: groups.filter((g) => g.length > 1).map((g) => {
      // The frame's top is drawn on bare paper, so its ends are exact. Lines under it are broken by the picture, or run into its ticks.
      const clear = g.flatMap((l) => l.clear ?? []), wide = Math.max(0, ...clear.map((c) => c.x1 - c.x0));
      const ends = clear.find((c) => c.x1 - c.x0 > wide * 0.95) ?? { x0: middle(g.map((l) => l.x0)), x1: middle(g.map((l) => l.x1)) }, top = g[0].y, foot = g.at(-1)!.y;
      // Ticks run on outside the frame. Where an upright line stands just inside an end, that is the side.
      const upright = (x: number) => { let n = 0; for (let y = Math.ceil(top) + 4; y < foot - 4; y++) if (at(x, y) + DARKER < Math.max(at(x - REACH, y), at(x + REACH, y)) && at(x, y) < 170) n++; return n / (foot - top - 8) > 0.7; };
      const side = (x: number, step: 1 | -1) => { for (let i = -2; i < width * 0.03; i++) if (upright(x + i * step)) return x + i * step; return x; };
      const stands = (x: number, y: number) => at(x, y) + DARKER < Math.min(at(x - REACH, y), at(x + REACH, y)), ticks: number[][] = [], lip = Math.floor(top) - 2;
      for (let x = Math.max(0, Math.round(ends.x0 - width * 0.03)); x <= Math.min(width - 1, ends.x1 + 4); x++) if (stands(x, lip) && stands(x, lip - 1) && stands(x, lip - 2)) { const t = ticks.at(-1); if (t && x - t.at(-1)! <= 2) t.push(x); else ticks.push([x]); }
      return { x0: side(ends.x0, 1), x1: side(ends.x1, -1), lines: g.map((l) => l.y), ticks: ticks.map((t) => (t[0] + t.at(-1)!) / 2) };
    }),
  };
}
/** The longest stretch with no real gap in it: a line over a plain background. */
function unbroken(on: Uint8Array) {
  let x0 = -1, last = -1, best = { x0: 0, x1: -1 };
  for (let x = 0; x <= on.length; x++) {
    if (x < on.length && on[x]) { if (x0 < 0) x0 = x; last = x; } else if (x0 >= 0 && (x - last > GAP || x === on.length)) { if (last - x0 > best.x1 - best.x0) best = { x0, x1: last }; x0 = -1; }
  }
  return best.x1 - best.x0 >= on.length * SHORTEST ? best : null;
}
/** From the first stretch that is mostly line to the last: a line over a busy picture. */
function mostly(on: Uint8Array) {
  let x0 = -1, x1 = -1, sum = 0;
  for (let x = 0; x < on.length; x++) { sum += on[x] - (x >= WINDOW ? on[x - WINDOW] : 0); if (x >= WINDOW - 1 && sum >= WINDOW * MOST) { if (x0 < 0) x0 = x - WINDOW + 1; x1 = x; } }
  if (x0 < 0) return null;
  while (!on[x0]) x0++; while (!on[x1]) x1--;
  return { x0, x1 };
}

/** Parts of a picture, enlarged and stacked, for a model to read small print from. Parts are in pixels. */
export function enlarged(png: Buffer, parts: Array<{ x: number; y: number; w: number; h: number }>, by: number): Buffer {
  const s = PNG.sync.read(png), width = Math.max(...parts.map((p) => p.w)) * by, out = new PNG({ width, height: parts.reduce((n, p) => n + p.h * by + 12, 0) }); out.data.fill(255);
  let top = 0;
  for (const p of parts) {
    for (let y = 0; y < p.h * by; y++) for (let x = 0; x < p.w * by; x++) {
      const fx = Math.max(0, Math.min(s.width - 1.001, p.x + x / by)), fy = Math.max(0, Math.min(s.height - 1.001, p.y + y / by)), i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j;
      for (let c = 0; c < 3; c++) { const q = (a: number, b: number) => s.data[(b * s.width + a) * 4 + c]; out.data[((top + y) * width + x) * 4 + c] = (q(i, j) * (1 - u) + q(i + 1, j) * u) * (1 - v) + (q(i, j + 1) * (1 - u) + q(i + 1, j + 1) * u) * v; }
    }
    top += p.h * by + 12;
  }
  return PNG.sync.write(out);
}
