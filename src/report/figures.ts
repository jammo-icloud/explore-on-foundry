/** Figures, drawn only from what the report cites. Pure: data in, a Drawing out. */
import type { Drawing, Mark } from './model';

const INK = '#191919', SOFT = '#5f5f5f', GRID = '#e4e4e4', BLUE = '#257de0', ORANGE = '#f47230', WASH = '#d3e5f9', WHITE = '#ffffff';
const W = 468;
const text = (x: number, y: number, s: string, o: Partial<Extract<Mark, { kind: 'text' }>> = {}): Mark => ({ kind: 'text', x, y, text: s, size: 10, ink: SOFT, ...o });
const line = (x1: number, y1: number, x2: number, y2: number, stroke = GRID, width = 1, dash = false): Mark => ({ kind: 'line', x1, y1, x2, y2, stroke, width, dash });
export const num = (v: number) => (Math.abs(v) >= 1000 ? Math.round(v).toLocaleString('en-US') : String(Number(v.toPrecision(4))));

/** Round numbers between two values, about `want` of them. */
export function ticks(lo: number, hi: number, want: number): number[] {
  const raw = (hi - lo) / want, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map((k) => k * p).find((s) => s >= raw * 0.999)!;
  const out: number[] = [];
  for (let i = Math.ceil(lo / step - 1e-9); i * step <= hi + step * 1e-9; i++) out.push(Number((i * step).toPrecision(12)));
  return out;
}

export interface Track { name: string; unit: string; values: Array<number | null> }
/** Log curves side by side, one scale each, down a shared depth axis. */
export function logTracks(depth: number[], unit: string, tracks: Track[]): Drawing {
  const H = 430, top = 48, bottom = H - 12, left = 62, gap = 18, marks: Mark[] = [];
  let lo = Infinity, hi = -Infinity;
  depth.forEach((d, i) => { if (tracks.some((t) => t.values[i] !== null)) { lo = Math.min(lo, d); hi = Math.max(hi, d); } });
  if (hi <= lo) hi = lo + 1;
  const y = (d: number) => top + ((d - lo) / (hi - lo)) * (bottom - top), wide = (W - left - 10 - gap * (tracks.length - 1)) / tracks.length;
  marks.push(text(left - 8, top - 12, `Depth (${unit})`, { anchor: 'end', size: 9 }));
  for (const d of ticks(lo, hi, 9)) marks.push(text(left - 8, y(d) + 3.5, num(d), { anchor: 'end' }));
  tracks.forEach((t, k) => {
    const x0 = left + k * (wide + gap), got = t.values.filter((v): v is number => v !== null);
    let a = Infinity, b = -Infinity; for (const v of got) { a = Math.min(a, v); b = Math.max(b, v); }
    if (b <= a) { a -= 1; b += 1; }
    const x = (v: number) => x0 + ((v - a) / (b - a)) * wide;
    marks.push(text(x0, 14, `${t.name}${t.unit ? ` (${t.unit})` : ''}`, { ink: INK, bold: true, size: 11 }), text(x0, top - 12, num(a), { size: 9 }), text(x0 + wide, top - 12, num(b), { anchor: 'end', size: 9 }));
    for (const d of ticks(lo, hi, 9)) marks.push(line(x0, y(d), x0 + wide, y(d)));
    marks.push(line(x0, top, x0, bottom), line(x0 + wide, top, x0 + wide, bottom));
    // Thousands of readings on a few hundred points of paper: each band keeps its lowest and highest, so no spike is lost.
    const BANDS = 380; let run: Array<[number, number]> = [];
    const flush = () => { if (run.length > 1) marks.push({ kind: 'poly', points: run, stroke: BLUE, width: 0.9 }); run = []; };
    const band = (d: number) => Math.min(BANDS - 1, Math.floor(((d - lo) / (hi - lo)) * BANDS));
    for (let i = 0; i < depth.length;) {
      if (t.values[i] === null) { flush(); i++; continue; }
      const here = band(depth[i]); let min = i, max = i;
      while (i < depth.length && t.values[i] !== null && band(depth[i]) === here) { if (t.values[i]! < t.values[min]!) min = i; if (t.values[i]! > t.values[max]!) max = i; i++; }
      for (const j of [...new Set([min, max])].sort((p, q) => p - q)) run.push([x(t.values[j]!), y(depth[j])]);
    }
    flush();
  });
  return { width: W, height: H, marks };
}

/** A permitted interval to scale below the surface, with any formation tops. */
export function interval(top: number, bottom: number, tops: Array<{ name: string; md_ft: number }>): Drawing {
  const H = 240, y0 = 26, y1 = H - 14, x0 = 70, x1 = 250, max = Math.max(bottom, ...tops.map((t) => t.md_ft)) * 1.08, y = (d: number) => y0 + (d / max) * (y1 - y0);
  const marks: Mark[] = [text(x0 - 8, 12, 'Depth (ft)', { anchor: 'end', size: 9 })];
  for (const d of ticks(0, max, 6)) marks.push(line(x0, y(d), x1, y(d)), text(x0 - 8, y(d) + 3.5, num(d), { anchor: 'end' }));
  marks.push({ kind: 'rect', x: x0, y: y(top), w: x1 - x0, h: y(bottom) - y(top), fill: WASH }, line(x0, y(top), x1, y(top), BLUE, 2), line(x0, y(bottom), x1, y(bottom), BLUE, 2));
  marks.push(line((x0 + x1) / 2, y(0), (x0 + x1) / 2, y(bottom), INK, 2), text(x0, 12, 'Ground level', { size: 9 }));
  marks.push(text(x1 + 12, y(top) + 3.5, `Top of interval, ${num(top)} ft`, { ink: INK, bold: true }), text(x1 + 12, Math.max(y(bottom) + 3.5, y(top) + 17), `Bottom of interval, ${num(bottom)} ft`, { ink: INK, bold: true }));
  const used = [y(top) + 3.5, Math.max(y(bottom) + 3.5, y(top) + 17)];
  for (const t of [...tops].sort((a, b) => a.md_ft - b.md_ft)) { marks.push(line(x0, y(t.md_ft), x1, y(t.md_ft), SOFT, 1.5, true)); const at = y(t.md_ft) + 3.5; if (used.every((u) => Math.abs(u - at) > 12)) { marks.push(text(x1 + 12, at, `${t.name}, ${num(t.md_ft)} ft`)); used.push(at); } }
  return { width: W, height: H, marks };
}

export interface Spot { kind: 'well' | 'earthquake'; label: string; lon: number; lat: number; magnitude?: number | null }
/** Places on a plain grid with a scale bar: no background map, so nothing is fetched. */
export function places(spots: Spot[]): Drawing {
  const H = 310, box = { x0: 58, y0: 30, x1: W - 12, y1: H - 30 }, lat0 = spots.reduce((s, p) => s + p.lat, 0) / spots.length, k = Math.cos((lat0 * Math.PI) / 180);
  const span = (v: number[]) => [Math.min(...v), Math.max(...v)], [a, b] = span(spots.map((s) => s.lon)), [c, d] = span(spots.map((s) => s.lat));
  const w = box.x1 - box.x0, h = box.y1 - box.y0, size = Math.max(((b - a) * k) / w, (d - c) / h, 0.02 / h) * 1.35; // degrees of latitude a point
  const cx = (a + b) / 2, cy = (c + d) / 2, X = (lon: number) => (box.x0 + box.x1) / 2 + ((lon - cx) * k) / size, Y = (lat: number) => (box.y0 + box.y1) / 2 - (lat - cy) / size;
  const marks: Mark[] = [];
  const deg = (v: number, pos: string, neg: string) => `${Number(Math.abs(v).toFixed(3))}° ${v < 0 ? neg : pos}`;
  for (const t of ticks(cx - (w / 2) * size / k, cx + (w / 2) * size / k, 4)) marks.push(line(X(t), box.y0, X(t), box.y1), text(X(t), box.y1 + 15, deg(t, 'E', 'W'), { anchor: 'middle', size: 9 }));
  for (const t of ticks(cy - (h / 2) * size, cy + (h / 2) * size, 4)) marks.push(line(box.x0, Y(t), box.x1, Y(t)), text(box.x0 - 6, Y(t) + 3, deg(t, 'N', 'S'), { anchor: 'end', size: 9 }));
  const r = (s: Spot) => (s.kind === 'well' ? 5 : 3 + 1.6 * Math.max(0, (s.magnitude ?? 1) - 1));
  const taken: number[][] = spots.map((s) => [X(s.lon) - r(s), Y(s.lat) - r(s), X(s.lon) + r(s), Y(s.lat) + r(s)]);
  for (const s of [...spots].sort((p, q) => r(q) - r(p))) marks.push({ kind: 'circle', x: X(s.lon), y: Y(s.lat), r: r(s) + 1.5, fill: WHITE }, { kind: 'circle', x: X(s.lon), y: Y(s.lat), r: r(s), fill: s.kind === 'well' ? BLUE : ORANGE, title: s.label });
  // A label goes right, left, above or below its mark, wherever there is room; otherwise it is left out.
  for (const s of spots) {
    const x = X(s.lon), y = Y(s.lat), wide = s.label.length * 5.6, g = r(s) + 5;
    for (const [lx, ly] of [[x + g, y + 3.5], [x - g - wide, y + 3.5], [x - wide / 2, y - g], [x - wide / 2, y + g + 8]]) {
      const b2 = [lx, ly - 9, lx + wide, ly + 3];
      if (b2[0] < box.x0 || b2[2] > box.x1 || b2[1] < box.y0 || b2[3] > box.y1 - 16 || taken.some((t) => t[0] < b2[2] && t[2] > b2[0] && t[1] < b2[3] && t[3] > b2[1])) continue;
      marks.push(text(lx, ly, s.label, { ink: INK })); taken.push(b2); break;
    }
  }
  const most = w * size * 111.2 * 0.3, p10 = 10 ** Math.floor(Math.log10(most)), km = [5, 2, 1].map((m) => m * p10).find((v) => v <= most)!, len = km / 111.2 / size;
  marks.push(line(box.x1 - len - 6, box.y1 - 8, box.x1 - 6, box.y1 - 8, INK, 2), text(box.x1 - 6, box.y1 - 13, `${num(km)} km`, { anchor: 'end', ink: INK, size: 9 }));
  if (new Set(spots.map((s) => s.kind)).size > 1) marks.push({ kind: 'circle', x: box.x0 + 5, y: 13, r: 5, fill: BLUE }, text(box.x0 + 15, 16.5, 'Wells'), { kind: 'circle', x: box.x0 + 65, y: 13, r: 5, fill: ORANGE }, text(box.x0 + 75, 16.5, 'Earthquakes, larger circles for larger magnitudes'));
  return { width: W, height: H, marks };
}

/** Monthly volumes. */
export function months(points: Array<{ t: string; v: number }>): Drawing {
  const H = 220, x0 = 48, x1 = W - 6, y0 = 26, y1 = H - 26, max = Math.max(1, ...points.map((p) => p.v)), t = ticks(0, max, 4), y = (v: number) => y1 - (v / max) * (y1 - y0), slot = (x1 - x0) / points.length;
  const marks: Mark[] = [text(x0 - 6, 12, 'bbl', { anchor: 'end', size: 9 })];
  for (const v of t) marks.push(line(x0, y(v), x1, y(v)), text(x0 - 6, y(v) + 3.5, v >= 10_000 ? `${num(v / 1000)}K` : num(v), { anchor: 'end' }));
  const each = Math.ceil(points.length / 6);
  points.forEach((p, i) => {
    const name = new Date(p.t).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
    if (p.v) marks.push({ kind: 'rect', x: x0 + i * slot + 1, y: y(p.v), w: Math.min(24, slot - 2), h: y1 - y(p.v), fill: BLUE, title: `${name}: ${num(p.v)} bbl` });
    if (i % each === 0) marks.push(text(x0 + i * slot + 1, y1 + 15, name, { size: 9 }));
  });
  return { width: W, height: H, marks };
}
