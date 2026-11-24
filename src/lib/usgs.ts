/**
 * USGS earthquake catalog (FDSN event web service), queried live.
 * https://earthquake.usgs.gov/fdsnws/event/1/  — public, no key.
 *
 * Fields map directly from USGS's GeoJSON (properties and geometry).
 */

const FDSN = 'https://earthquake.usgs.gov/fdsnws/event/1/query';

export const LIMITS = {
  maxRadiusKm: 500,
  maxDays: 90,
  maxResults: 200,
  defaultDays: 7,
  defaultMinMagnitude: 2.5,
  defaultLimit: 50,
};

export interface SearchParams {
  latitude?: number;
  longitude?: number;
  radius_km?: number;
  north?: number;
  south?: number;
  east?: number;
  west?: number;
  min_magnitude?: number;
  max_depth_km?: number;
  days?: number;
  limit?: number;
}

export interface Earthquake {
  id: string;
  place: string;
  magnitude: number | null;
  magnitude_type: string | null;
  depth_km: number | null;
  latitude: number;
  longitude: number;
  occurred_at: string | null;
  review_status: string | null;
  felt_reports: number | null;
  alert_level: string | null;
  significance: number | null;
  tsunami: boolean;
  url: string | null;
  distance_km?: number;
}

export class InputError extends Error {}

function num(v: unknown, name: string): number | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) throw new InputError(`${name} must be a number`);
  return n;
}

function inRange(n: number | undefined, lo: number, hi: number, name: string) {
  if (n !== undefined && (n < lo || n > hi)) throw new InputError(`${name} must be between ${lo} and ${hi}`);
}

/** Normalise raw tool arguments (strings or numbers) and validate them. */
export function parseSearch(raw: Record<string, unknown> = {}, limits: Pick<typeof LIMITS, 'maxDays' | 'maxResults'> = LIMITS): Required<Pick<SearchParams, 'min_magnitude' | 'days' | 'limit'>> & SearchParams {
  const p: SearchParams = {};
  for (const k of ['latitude', 'longitude', 'radius_km', 'north', 'south', 'east', 'west', 'min_magnitude', 'max_depth_km', 'days', 'limit'] as const) {
    p[k] = num(raw[k], k);
  }
  inRange(p.latitude, -90, 90, 'latitude');
  inRange(p.north, -90, 90, 'north');
  inRange(p.south, -90, 90, 'south');
  inRange(p.longitude, -180, 180, 'longitude');
  inRange(p.east, -180, 180, 'east');
  inRange(p.west, -180, 180, 'west');
  inRange(p.radius_km, 1, LIMITS.maxRadiusKm, 'radius_km');
  inRange(p.min_magnitude, -1, 10, 'min_magnitude');
  inRange(p.days, 1, limits.maxDays, 'days');
  inRange(p.limit, 1, limits.maxResults, 'limit');

  const hasPoint = p.latitude !== undefined || p.longitude !== undefined;
  const hasBox = [p.north, p.south, p.east, p.west].some((v) => v !== undefined);
  if (hasPoint && hasBox) throw new InputError('give either latitude/longitude/radius_km or north/south/east/west, not both');
  if (hasPoint && (p.latitude === undefined || p.longitude === undefined)) throw new InputError('latitude and longitude go together');
  if (hasPoint && p.radius_km === undefined) p.radius_km = 50;
  if (!hasPoint && p.radius_km !== undefined) throw new InputError('radius_km needs latitude and longitude');
  if (hasBox && [p.north, p.south, p.east, p.west].some((v) => v === undefined)) throw new InputError('a box needs all of north, south, east and west');
  if (hasBox && p.south! >= p.north!) throw new InputError('south must be less than north');

  return {
    ...p,
    min_magnitude: p.min_magnitude ?? LIMITS.defaultMinMagnitude,
    days: p.days ?? LIMITS.defaultDays,
    limit: p.limit ?? LIMITS.defaultLimit,
  };
}

export function buildSearchUrl(p: ReturnType<typeof parseSearch>, now = new Date()): string {
  const url = new URL(FDSN);
  url.searchParams.set('format', 'geojson');
  url.searchParams.set('starttime', new Date(now.getTime() - p.days * 86_400_000).toISOString());
  url.searchParams.set('minmagnitude', String(p.min_magnitude));
  url.searchParams.set('orderby', 'time');
  url.searchParams.set('limit', String(p.limit));
  if (p.latitude !== undefined) {
    url.searchParams.set('latitude', String(p.latitude));
    url.searchParams.set('longitude', String(p.longitude));
    url.searchParams.set('maxradiuskm', String(p.radius_km));
  }
  if (p.north !== undefined) {
    url.searchParams.set('minlatitude', String(p.south));
    url.searchParams.set('maxlatitude', String(p.north));
    url.searchParams.set('minlongitude', String(p.west));
    url.searchParams.set('maxlongitude', String(p.east));
  }
  if (p.max_depth_km !== undefined) url.searchParams.set('maxdepth', String(p.max_depth_km));
  return url.toString();
}

/** Great-circle distance in km. */
export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lon2 - lon1) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapFeature(f: any): Earthquake | null {
  if (f?.geometry?.type !== 'Point') return null;
  const [lon, lat, depth] = f.geometry.coordinates as number[];
  const p = f.properties ?? {};
  return {
    id: String(f.id ?? p.code),
    place: p.place ?? 'Unknown location',
    magnitude: p.mag ?? null,
    magnitude_type: p.magType ?? null,
    depth_km: depth ?? null,
    latitude: lat,
    longitude: lon,
    occurred_at: p.time ? new Date(p.time).toISOString() : null,
    review_status: p.status ?? null,
    felt_reports: p.felt ?? null,
    alert_level: p.alert ?? null,
    significance: p.sig ?? null,
    tsunami: p.tsunami === 1,
    url: p.url ?? null,
  };
}

type Fetch = typeof fetch;

export async function searchEarthquakes(raw: Record<string, unknown>, fetchFn: Fetch = fetch, now = new Date(), limits: Pick<typeof LIMITS, 'maxDays' | 'maxResults'> = LIMITS) {
  const p = parseSearch(raw, limits);
  const url = buildSearchUrl(p, now);
  const res = await fetchFn(url, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`USGS returned ${res.status}`);
  const body = (await res.json()) as { features?: unknown[] };
  const quakes = (body.features ?? []).map(mapFeature).filter((q): q is Earthquake => q !== null);
  if (p.latitude !== undefined) {
    for (const q of quakes) q.distance_km = Math.round(haversineKm(p.latitude, p.longitude!, q.latitude, q.longitude) * 10) / 10;
  }
  return {
    query: { ...p, window_start: url.match(/starttime=([^&]+)/)?.[1] && decodeURIComponent(url.match(/starttime=([^&]+)/)![1]) },
    count: quakes.length,
    truncated: quakes.length >= p.limit,
    earthquakes: quakes,
    source: 'USGS Earthquake Hazards Program (FDSN event service)',
  };
}

export async function getEarthquake(eventId: unknown, fetchFn: Fetch = fetch) {
  if (typeof eventId !== 'string' || !/^[a-z0-9]{4,40}$/i.test(eventId)) throw new InputError('event_id must be a USGS event id such as tx2026wlxsjc');
  const url = new URL(FDSN);
  url.searchParams.set('format', 'geojson');
  url.searchParams.set('eventid', eventId);
  const res = await fetchFn(url.toString(), { headers: { accept: 'application/json' } });
  if (res.status === 404 || res.status === 204) return { found: false, event_id: eventId };
  if (!res.ok) throw new Error(`USGS returned ${res.status}`);
  const q = mapFeature(await res.json());
  return q ? { found: true, earthquake: q } : { found: false, event_id: eventId };
}
