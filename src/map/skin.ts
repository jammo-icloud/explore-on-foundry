/**
 * A surface or fault ready to draw, for any engine: each point with its height in the picture, and how bright it is there.
 * The light comes from the north-west and above, as on printed relief maps, and deeper is darker, so the shape shows in one colour. Pure.
 */
import { shade } from './look';

export interface Skin {
  /** Longitude, latitude (WGS 84) and the height to draw at (as Position.z), one after another. */
  points: Float64Array;
  /** 0 to 1 for each point. The colour is the mark's tone times this. */
  light: Float32Array;
  /** Red, green and blue for each point, in place of the tone, when a style colours it by depth. */
  rgb?: Uint8Array;
  triangles: Uint32Array;
}
/** From a mesh of longitude, latitude and metres below sea level, drawn `deeper` times deeper than life. */
export function skinOf(m: { points: ArrayLike<number>; triangles: ArrayLike<number> }, deeper: number, tint?: Array<[number, string]>): Skin {
  const n = m.points.length / 3, points = Float64Array.from(m.points), up = new Float64Array(n * 3), light = new Float32Array(n), triangles = Uint32Array.from(m.triangles);
  let top = Infinity, bottom = -Infinity; for (let i = 0; i < n; i++) { const z = points[i * 3 + 2]; top = Math.min(top, z); bottom = Math.max(bottom, z); points[i * 3 + 2] = -z * deeper; }
  const east = 111_320 * Math.cos((points[1] * Math.PI) / 180), north = 110_950;
  for (let k = 0; k < triangles.length; k += 3) {
    const [a, b, c] = [triangles[k] * 3, triangles[k + 1] * 3, triangles[k + 2] * 3], side = (p: number) => [(points[p] - points[a]) * east, (points[p + 1] - points[a + 1]) * north, points[p + 2] - points[a + 2]], [u, v] = [side(b), side(c)];
    let q = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; if (q[2] < 0) q = q.map((x) => -x); // a file may list corners either way round
    for (const p of [a, b, c]) for (const i of [0, 1, 2]) up[p + i] += q[i];
  }
  const L = [-0.5, 0.5, Math.SQRT1_2];
  for (let i = 0; i < n; i++) {
    const [x, y, z] = [up[i * 3], up[i * 3 + 1], up[i * 3 + 2]], size = Math.hypot(x, y, z) || 1, facing = Math.max(0, (x * L[0] + y * L[1] + z * L[2]) / size), deep = (-points[i * 3 + 2] / deeper - top) / (bottom - top || 1);
    light[i] = (0.35 + 0.75 * facing) * (tint ? 1 : 1 - 0.35 * deep); light[i] = Math.min(1, light[i]);
  }
  if (!tint) return { points, light, triangles };
  const rgb = new Uint8Array(n * 3); for (let i = 0; i < n; i++) { const c = parseInt(shade(m.points[i * 3 + 2] / 1000, tint).slice(1), 16); rgb.set([c >> 16, (c >> 8) & 255, c & 255], i * 3); }
  return { points, light, triangles, rgb };
}
