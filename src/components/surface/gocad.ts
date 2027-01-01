/** Reads a GOCAD TSurf file: a surface of triangles, as text. The format says what its numbers are in, and this keeps to that. Pure. */
import type { Mesh } from '../../core/mesh';

export interface SurfaceReading extends Mesh {
  /** As its header gives it, and the line that does. Points are in metres across; z is down, in `unit`. */
  name: string; line: number;
  /** GEOLOGICAL_TYPE, e.g. "fault" or "top". Null when it gives none. */
  geology: string | null;
  /** What it calls its coordinate system. Null when it names none: the program's own "Default" and "from_..." say nothing. */
  crs: string | null;
  unit: 'm' | 's';
  parts: number;
  notes: string[];
}
const ACROSS: Record<string, number> = { m: 1, km: 1000 }, DOWN: Record<string, [number, 'm' | 's']> = { m: [1, 'm'], km: [1000, 'm'], s: [1, 's'], ms: [0.001, 's'] };

export function readSurface(bytes: Buffer): SurfaceReading {
  const lines = bytes.toString('latin1').split(/\r?\n/);
  if (!/^GOCAD\s+TSurf\b/i.test(lines[0] ?? '')) throw new Error('it isn\'t a GOCAD surface (TSurf) file');
  let name = '', line = 1, geology: string | null = null, said: string | null = null, axes: string[] = [], up = false, system = false, parts = 0, lost = 0, others = false, ended = false;
  const points: number[] = [], triangles: number[] = [], index = new Map<string, number>(), corners: string[][] = [];
  for (let i = 1; i < lines.length; i++) {
    const text = lines[i].trim(), w = text.split(/\s+/);
    if (w[0] === 'VRTX' || w[0] === 'PVRTX') { const p = w.slice(2, 5).map(Number); if (p.length === 3 && p.every(Number.isFinite)) { index.set(w[1], points.length / 3); points.push(...p); } }
    else if (w[0] === 'TRGL') corners.push(w.slice(1, 4));
    else if (w[0] === 'ATOM' || w[0] === 'PATOM') { const same = index.get(w[2]); if (same !== undefined) index.set(w[1], same); } // another number for a point already given
    else if (w[0] === 'TFACE') parts++;
    else if (!name && /^name:/i.test(text)) { name = text.slice(5).trim(); line = i + 1; }
    else if (w[0] === 'GOCAD_ORIGINAL_COORDINATE_SYSTEM') system = true;
    else if (w[0] === 'END_ORIGINAL_COORDINATE_SYSTEM') system = false;
    else if (system && w[0] === 'NAME') said = text.slice(4).trim().replace(/^"|"$/g, '');
    else if (system && w[0] === 'AXIS_UNIT') axes = [...text.matchAll(/"([^"]*)"/g)].map((m) => m[1].toLowerCase());
    else if (system && w[0] === 'ZPOSITIVE') up = /^elevation$/i.test(w[1] ?? '');
    else if (w[0] === 'GEOLOGICAL_TYPE') geology = w[1]?.toLowerCase() ?? null;
    else if (w[0] === 'PROPERTIES') others = true;
    else if (w[0] === 'GOCAD') throw new Error('it holds more than one object');
    else if (w[0] === 'END') ended = true;
  }
  if (!ended) throw new Error('the file is cut short: it has no END');
  const across = ACROSS[axes[0]], down = DOWN[axes[2]];
  if (!across || axes[1] !== axes[0] || !down) throw new Error(`its units aren't ones we know: ${axes.join(', ') || 'none are given'}`);
  for (const c of corners) { const t = c.map((k) => index.get(k)); if (t.length === 3 && t.every((k) => k !== undefined)) triangles.push(...(t as number[])); else lost++; }
  if (!triangles.length) throw new Error('it has no triangles');
  for (let k = 0; k < points.length; k += 3) { points[k] *= across; points[k + 1] *= across; points[k + 2] *= down[0] * (up ? -1 : 1); }
  return {
    name, line, geology, crs: said && !/^(default|unknown|none|from_\w*)$/i.test(said) ? said : null, unit: down[1], parts, points, triangles,
    notes: [...(lost ? [`${lost} of its triangles name a point that isn't in the file, and were left out`] : []), ...(others ? ['it has other values at its points, which are not used yet'] : [])],
  };
}
