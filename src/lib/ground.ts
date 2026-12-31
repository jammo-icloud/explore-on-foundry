/**
 * How high the ground is above sea level, from a small saved grid (data/ground.json). Wells are measured from the
 * ground and earthquakes from sea level, so putting them in one picture needs it. Pure: nothing is looked up online.
 * Outside the grid, or with no grid, the answer is null and nothing downstream may guess.
 */
import data from '../../data/ground.json';

export interface Grid { source: string | null; west: number; north: number; step_lon: number; step_lat: number; columns: number; rows: number; /** Metres, row by row from the north-west corner. */ metres: number[] }

export function heightIn(g: Grid, lat: number, lon: number): number | null {
  const x = (lon - g.west) / g.step_lon, y = (g.north - lat) / g.step_lat;
  if (!g.metres.length || !(x >= 0 && y >= 0 && x <= g.columns - 1 && y <= g.rows - 1)) return null;
  const i = Math.min(Math.floor(x), g.columns - 2), j = Math.min(Math.floor(y), g.rows - 2), u = x - i, v = y - j, at = (a: number, b: number) => g.metres[b * g.columns + a];
  return Math.round((at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v);
}
export const groundAt = (lat: number, lon: number) => heightIn(data as Grid, lat, lon);
