/**
 * The piece of ground under a map, so it is plain where the surface is: its area, how deep it goes, and where its grid
 * and depth lines fall. For an engine that draws depth. It covers the whole scene, so it stays still while time plays. Pure.
 */
import type { Box4, Scene } from './scene';

export interface Block {
  box: Box4;
  /** How far down it goes, in metres, positive. */
  depth_m: number;
  /** What its top is: the ground, or sea level when some place has no known ground height. */
  top: 'Ground' | 'Sea level';
  /** Lines on its top, in degrees, making squares `km` wide. */
  grid: { lons: number[]; lats: number[]; km: number };
  /** Lines round its sides and marks on the ruler: metres below the top, from the shallowest to the bottom. */
  levels: number[];
}
const KM = 111.2;
/** The smallest round step that gives at most `most` of them. */
const step = (length: number, most: number) => { const s = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500]; return s.find((x) => length / x <= most) ?? 1000; };
const spread = (from: number, to: number, by: number) => { const mid = (from + to) / 2, n = Math.floor((to - from) / 2 / by); return Array.from({ length: 2 * n + 1 }, (_, i) => mid + (i - n) * by); };

/** Null when nothing in the scene has a depth: a block would then show a depth nobody gave. */
export function blockOf(scene: Scene): Block | null {
  const places = scene.things.flatMap((t) => [t.at, ...(t.path ?? [])]), deepest = -Math.min(0, ...places.map((p) => p.z));
  if (!deepest) return null;
  const lons = places.map((p) => p.lon), lats = places.map((p) => p.lat), b = scene.bounds;
  if (b) { lons.push(b[0], b[2]); lats.push(b[1], b[3]); }
  const box: Box4 = [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)], across = Math.cos(((box[1] + box[3]) / 2) * Math.PI / 180) * KM;
  const km = step(Math.max((box[2] - box[0]) * across, (box[3] - box[1]) * KM), 8), by = step(deepest / 1000, 6), n = Math.ceil(deepest / 1000 / by);
  return {
    box, depth_m: Math.round(n * by * 1000), top: scene.level === 'ground' ? 'Ground' : 'Sea level',
    grid: { lons: spread(box[0], box[2], km / across), lats: spread(box[1], box[3], km / KM), km }, levels: Array.from({ length: n }, (_, i) => Math.round((i + 1) * by * 1000)),
  };
}
