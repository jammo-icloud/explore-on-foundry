/** A surface as points and triangles. Pure. */
export interface Mesh {
  /** x, y, z for each point, one after another. */
  points: number[];
  /** Three point numbers for each triangle, counted from 0. */
  triangles: number[];
}
/** Triangles sent to a map for one surface at most. Past this, points near each other become one. */
export const MOST_TRIANGLES = 20_000;

/** The same surface with no more than `most` triangles: points in one small box become their average. The box is flatter than wide, so the step at a fault stays. */
export function simplify(m: Mesh, most = MOST_TRIANGLES): Mesh {
  if (m.triangles.length / 3 <= most) return m;
  const span = (i: number) => { let lo = Infinity, hi = -Infinity; for (let k = i; k < m.points.length; k += 3) { lo = Math.min(lo, m.points[k]); hi = Math.max(hi, m.points[k]); } return hi - lo; };
  for (let size = Math.sqrt((Math.max(span(0), 1) * Math.max(span(1), 1)) / most); ; size *= 1.2) {
    const box = new Map<string, number>(), to: number[] = [], sums: number[][] = [];
    for (let k = 0; k < m.points.length; k += 3) {
      const [x, y, z] = [m.points[k], m.points[k + 1], m.points[k + 2]], key = `${Math.floor(x / size)},${Math.floor(y / size)},${Math.floor(z / (size / 6))}`; let i = box.get(key);
      if (i === undefined) { i = sums.length; box.set(key, i); sums.push([0, 0, 0, 0]); }
      const s = sums[i]; s[0] += x; s[1] += y; s[2] += z; s[3]++; to.push(i);
    }
    const seen = new Set<string>(), triangles: number[] = [];
    for (let k = 0; k < m.triangles.length; k += 3) {
      const [a, b, c] = [to[m.triangles[k]], to[m.triangles[k + 1]], to[m.triangles[k + 2]]]; if (a === b || b === c || a === c) continue;
      const key = [a, b, c].sort((p, q) => p - q).join(); if (!seen.has(key)) { seen.add(key); triangles.push(a, b, c); }
    }
    if (triangles.length / 3 <= most) return { points: sums.flatMap(([x, y, z, n]) => [x / n, y / n, z / n]), triangles };
  }
}

/** The surface's z at a point, or every z where it is folded over itself. Empty outside it. */
export function zAt(m: Mesh, x: number, y: number): number[] {
  const out: number[] = [], p = m.points, t = m.triangles;
  for (let k = 0; k < t.length; k += 3) {
    const [a, b, c] = [t[k] * 3, t[k + 1] * 3, t[k + 2] * 3], d = (p[b + 1] - p[c + 1]) * (p[a] - p[c]) + (p[c] - p[b]) * (p[a + 1] - p[c + 1]); if (!d) continue;
    const u = ((p[b + 1] - p[c + 1]) * (x - p[c]) + (p[c] - p[b]) * (y - p[c + 1])) / d, v = ((p[c + 1] - p[a + 1]) * (x - p[c]) + (p[a] - p[c]) * (y - p[c + 1])) / d;
    if (u < -1e-9 || v < -1e-9 || u + v > 1 + 1e-9) continue;
    const z = u * p[a + 2] + v * p[b + 2] + (1 - u - v) * p[c + 2]; if (!out.some((o) => Math.abs(o - z) < 1e-6)) out.push(z);
  }
  return out;
}
