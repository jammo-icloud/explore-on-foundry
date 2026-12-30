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
