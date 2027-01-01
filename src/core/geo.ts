/** Coordinates and dates, computed by code and never by a model. Pure. */

/** Degrees, minutes and seconds in any of the usual typings, or signed decimal degrees. Null if unclear. */
export function parseAngle(raw: string, axis: 'lat' | 'lon'): number | null {
  const s = raw.trim();
  const hemi = /([NSEW])\s*$/i.exec(s)?.[1].toUpperCase() ?? /^([NSEW])\b/i.exec(s)?.[1].toUpperCase() ?? null;
  if (hemi && (axis === 'lat') !== 'NS'.includes(hemi)) return null;
  const nums = s.match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  if (!nums.length || nums.length > 3) return null;
  if (nums.length > 1 && !hemi && !/^-/.test(s)) return null; // DMS without a hemisphere: could be either side
  const [d, m = 0, sec = 0] = nums;
  if (m >= 60 || sec >= 60) return null;
  let v = d + m / 60 + sec / 3600;
  if (hemi === 'S' || hemi === 'W' || (!hemi && /^-/.test(s))) v = -v;
  return Math.abs(v) <= (axis === 'lat' ? 90 : 180) ? v : null;
}

/**
 * Systems we can turn into WGS 84. These differ from it by less than the accuracy given, so the numbers
 * pass through unchanged. Others (NAD27, AGD66, AGD84) need a real transformation, which isn't built: a
 * place in one stays unresolved rather than landing a couple of hundred metres off.
 */
const SAME_AS_WGS84: Record<string, number> = { WGS84: 1, GDA2020: 1, GDA94: 2, NAD83: 3 };
export function normalCrs(name: string): string { return name.toUpperCase().replace(/[^A-Z0-9]/g, ''); }
export function toWgs84(lon: number, lat: number, crs: string): { point: [number, number]; accuracy_m: number } | null {
  const acc = SAME_AS_WGS84[normalCrs(crs)];
  return acc === undefined ? null : { point: [round(lon, 7), round(lat, 7)], accuracy_m: acc };
}

/**
 * A UTM grid: its datum, zone and side of the equator, from names like "WGS84 UTM57S" and "GDA94 / UTM zone 54S".
 * A zone alone doesn't say which datum it is on, so "UTM57S" is refused.
 */
export function gridOf(name: string): { datum: string; zone: number; south: boolean } | null {
  const m = /^(.+?)UTM(?:ZONE)?(\d{1,2})([NS])$/.exec(normalCrs(name));
  if (!m || SAME_AS_WGS84[m[1]] === undefined || +m[2] < 1 || +m[2] > 60) return null;
  return { datum: m[1], zone: +m[2], south: m[3] === 'S' };
}
/** Grid metres to WGS 84 degrees. Kruger's series: under a millimetre inside a zone, and still fine a zone away. */
export function fromGrid(east: number, north: number, crs: string): { point: [number, number]; accuracy_m: number } | null {
  const g = gridOf(crs); if (!g) return null;
  const a = 6378137, f = 1 / 298.257223563, n = f / (2 - f), e = Math.sqrt(f * (2 - f)), A = (a / (1 + n)) * (1 + n ** 2 / 4 + n ** 4 / 64), k = 0.9996;
  const x = (east - 500_000) / (k * A), y = (north - (g.south ? 10_000_000 : 0)) / (k * A);
  const b = [n / 2 - (2 / 3) * n ** 2 + (37 / 96) * n ** 3, n ** 2 / 48 + n ** 3 / 15, (17 / 480) * n ** 3];
  let xi = y, eta = x;
  b.forEach((c, i) => { const j = 2 * (i + 1); xi -= c * Math.sin(j * y) * Math.cosh(j * x); eta -= c * Math.cos(j * y) * Math.sinh(j * x); });
  const chi = Math.asin(Math.sin(xi) / Math.cosh(eta)); let lat = chi;
  for (let i = 0; i < 6; i++) lat = 2 * Math.atan(Math.exp(Math.atanh(Math.sin(chi)) + e * Math.atanh(e * Math.sin(lat)))) - Math.PI / 2;
  const lon = (g.zone * 6 - 183) + Math.atan2(Math.sinh(eta), Math.cos(xi)) * 180 / Math.PI;
  return { point: [round(((lon + 540) % 360) - 180, 7), round(lat * 180 / Math.PI, 7)], accuracy_m: SAME_AS_WGS84[g.datum] };
}

/** Along the earth's surface, in metres, and the compass bearing to start on. */
export function between(a: [number, number], b: [number, number]): { metres: number; bearing: number } {
  const r = Math.PI / 180, [x, y, u, v] = [a[0] * r, a[1] * r, b[0] * r, b[1] * r];
  const h = Math.sin((v - y) / 2) ** 2 + Math.cos(y) * Math.cos(v) * Math.sin((u - x) / 2) ** 2;
  return { metres: 2 * 6371008.8 * Math.asin(Math.sqrt(h)), bearing: ((Math.atan2(Math.sin(u - x) * Math.cos(v), Math.cos(y) * Math.sin(v) - Math.sin(y) * Math.cos(v) * Math.cos(u - x)) / r) + 360) % 360 };
}
/** The point a fraction of the way along the great circle from a to b. A fraction outside 0 to 1 carries on past the end. */
export function along(a: [number, number], b: [number, number], t: number): [number, number] {
  const r = Math.PI / 180, v = ([lon, lat]: [number, number]) => [Math.cos(lat * r) * Math.cos(lon * r), Math.cos(lat * r) * Math.sin(lon * r), Math.sin(lat * r)];
  const p = v(a), q = v(b), w = Math.acos(Math.min(1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2])); if (!w) return a;
  const [i, j] = [Math.sin((1 - t) * w) / Math.sin(w), Math.sin(t * w) / Math.sin(w)], [x, y, z] = p.map((c, n) => c * i + q[n] * j);
  return [round(Math.atan2(y, x) / r, 7), round(Math.atan2(z, Math.hypot(x, y)) / r, 7)];
}

export function metresApart(a: [number, number], b: [number, number]): number {
  const r = Math.PI / 180, x = (b[0] - a[0]) * r * Math.cos(((a[1] + b[1]) / 2) * r), y = (b[1] - a[1]) * r;
  return Math.hypot(x, y) * 6371008.8;
}
export const round = (v: number, dp: number) => Number(v.toFixed(dp));

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** A date as YYYY-MM-DD. All-number dates need the profile's order, since 09/12 is two different days. */
export function parseDate(raw: string, order: 'dmy' | 'mdy' | null): string | null {
  const s = raw.trim();
  let y: number, m: number, d: number, x: RegExpExecArray | null;
  if ((x = /^(\d{4})-(\d{2})-(\d{2})/.exec(s))) [y, m, d] = [+x[1], +x[2], +x[3]];
  else if ((x = /^(\d{1,2})(?:st|nd|rd|th)?[\s-]+([a-z]{3})[a-z]*\.?,?[\s-]+(\d{4})$/i.exec(s))) [y, m, d] = [+x[3], MONTHS.indexOf(x[2].toLowerCase()) + 1, +x[1]];
  else if ((x = /^([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/i.exec(s))) [y, m, d] = [+x[3], MONTHS.indexOf(x[1].toLowerCase()) + 1, +x[2]];
  else if (order && (x = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s))) [y, m, d] = order === 'dmy' ? [+x[3], +x[2], +x[1]] : [+x[3], +x[1], +x[2]];
  else return null;
  const t = new Date(Date.UTC(y, m - 1, d));
  return m >= 1 && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null;
}
