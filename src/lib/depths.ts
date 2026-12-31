/**
 * What an earthquake's depth is worth, decided once for the map, the tools and reports. Pure.
 *
 * Measured from: sea level. USGS uses the geoid, which is sea level to within about a metre. It says other networks
 * may differ and doesn't say for each event. Nearly all of ours come from the Texas network (TexNet), and a
 * 2025 study here gives TexNet's depths below sea level (https://ecastillot.github.io/files/srl-2025288.1.pdf, seen
 * only in a search extract, not read). So for those it is an assumption. If it is wrong, depths are out by the ground's height, about 1 km here.
 *
 * Measured at all: many aren't. When the readings can't fix a depth, the locating program is given one.
 */
export const DEPTHS_FROM = 'Kilometres below sea level, not below ground. That is assumed for the Texas network\'s events, which don\'t state it.';
export const SET_DEPTH = 'depth_set marks a depth the locating program probably set, because it is one of the usual set depths or too many events share it exactly. It isn\'t a measurement, so don\'t compare it with a well\'s interval or use it in a depth trend.';

type Deep = { depth_km: number | null };
/**
 * Depths that look set, not measured: USGS's usual 5, 10 and 33 km, and any exact depth held by at least 3% of the
 * whole catalog and 20 events. The 3% is our choice. In the copy of 28 December 2026 one depth, 6.0999 km, has 12%
 * and no other passes 1.3%; those smaller piles look like steps in the locating program's grid.
 */
export function sharedDepths(all: ReadonlyArray<Deep>): number[] {
  const n = new Map<number, number>();
  for (const { depth_km: d } of all) if (d !== null) n.set(d, (n.get(d) ?? 0) + 1);
  return [...n].filter(([d, c]) => [5, 10, 33].includes(d) || c >= Math.max(20, all.length * 0.03)).map(([d]) => d).sort((a, b) => a - b);
}

const known = new WeakMap<ReadonlyArray<Deep>, Set<number>>();
/** Marks set depths. `catalog` is always the whole copy: a search's own results are too few to show a pile. */
export function marked<T extends Deep>(q: T, catalog: ReadonlyArray<Deep>): T & { depth_set?: true } {
  let set = known.get(catalog); if (!set) known.set(catalog, (set = new Set(sharedDepths(catalog))));
  return q.depth_km !== null && set.has(q.depth_km) ? { ...q, depth_set: true } : q;
}

/** A depth in words, for a popup or a cited source. `ground_m`: the ground's height above sea level there. */
export function depthText(km: unknown, set: unknown, ground_m?: unknown): string {
  if (typeof km !== 'number') return 'depth not known';
  if (set) return `depth not measured (${km} km was probably set by the locating program)`;
  return `depth ${km} km below sea level${typeof ground_m === 'number' ? `, about ${(km + ground_m / 1000).toFixed(1)} km below ground` : ''}`;
}
