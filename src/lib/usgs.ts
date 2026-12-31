/**
 * USGS earthquake catalog (FDSN event web service): https://earthquake.usgs.gov/fdsnws/event/1/
 * Public, free, no key, so we ask it for one thing: the whole region, at most once
 * a day (quake-cache.ts). Every search and lookup below runs against that saved copy.
 *
 * Fields map directly from USGS's GeoJSON (properties and geometry).
 */

import { DEPTHS_FROM, marked, SET_DEPTH } from './depths';
import { earthquakeCatalog } from './quake-cache';

const FDSN = 'https://earthquake.usgs.gov/fdsnws/event/1/query';

/** What the saved copy holds: the Permian Basin with room around it, two years, M1.5 and up. */
export const REGION = { south: 29, north: 35, west: -107, east: -99, min_magnitude: 1.5, days: 24 * 31 };
const REGION_TEXT = `the Permian Basin region (latitude ${REGION.south} to ${REGION.north}, longitude ${REGION.west} to ${REGION.east}), M${REGION.min_magnitude} and up`;

export interface Catalog { as_of: string; earthquakes: Earthquake[] } // newest first
export type LoadCatalog = () => Promise<Catalog>;

export const LIMITS = {
  maxRadiusKm: 500,
  maxDays: REGION.days, // all the saved copy holds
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
  order_by?: 'time' | 'magnitude';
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
  /** The depth was probably set by the locating program, not measured (depths.ts). Added when read, never saved. */
  depth_set?: true;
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
export function parseSearch(raw: Record<string, unknown> = {}, limits: Pick<typeof LIMITS, 'maxDays' | 'maxResults'> = LIMITS): Required<Pick<SearchParams, 'min_magnitude' | 'days' | 'limit' | 'order_by'>> & SearchParams {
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

  const order = raw.order_by === undefined || raw.order_by === '' ? 'time' : String(raw.order_by);
  if (order !== 'time' && order !== 'magnitude') throw new InputError('order_by must be time or magnitude');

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
    order_by: order,
  };
}

/** USGS's most per request. The biggest page means the fewest requests; the region is one page today. */
export const PAGE = 20_000;
const MAX_PAGES = 5;

export function catalogUrl(now = new Date(), offset = 1): string {
  const url = new URL(FDSN);
  const q = {
    format: 'geojson', starttime: new Date(now.getTime() - REGION.days * 86_400_000).toISOString(),
    minlatitude: REGION.south, maxlatitude: REGION.north, minlongitude: REGION.west, maxlongitude: REGION.east,
    minmagnitude: REGION.min_magnitude, orderby: 'time', limit: PAGE, offset, // offset counts from 1
  };
  for (const [k, v] of Object.entries(q)) url.searchParams.set(k, String(v));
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

/**
 * The only place this app calls USGS, and only quake-cache.ts calls it. A full page means there may
 * be more, so it asks for the next one, one at a time, until a short page. All or nothing: a failed
 * page throws, so a partial catalog is never saved as if it were whole.
 */
export async function fetchCatalog(fetchFn: typeof fetch = fetch, now = new Date(), page = PAGE): Promise<Catalog> {
  const all = new Map<string, Earthquake>(); // by id: an event added mid-way shifts the pages
  for (let n = 0; ; n++) {
    if (n === MAX_PAGES) throw new Error(`the USGS catalog for the region is over ${MAX_PAGES} pages; raise REGION.min_magnitude`);
    const res = await fetchFn(catalogUrl(now, n * page + 1), { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(60_000) });
    if (!res.ok && res.status !== 204) throw new Error(`USGS returned ${res.status}`);
    const features = res.status === 204 ? [] : ((await res.json()) as { features?: unknown[] }).features ?? [];
    for (const q of features.map(mapFeature)) if (q) all.set(q.id, q);
    if (features.length < page) break;
  }
  if (!all.size) throw new Error('USGS returned no events'); // never replace a good copy with an empty one
  return { as_of: now.toISOString(), earthquakes: [...all.values()] };
}

export async function searchEarthquakes(raw: Record<string, unknown>, load: LoadCatalog = earthquakeCatalog, now = new Date(), limits: Pick<typeof LIMITS, 'maxDays' | 'maxResults'> = LIMITS, around?: string) {
  const p = parseSearch(raw, limits);
  const inside = (lat: number, lon: number) => lat >= REGION.south && lat <= REGION.north && lon >= REGION.west && lon <= REGION.east;
  const point = p.latitude !== undefined;
  const box = p.north !== undefined;
  if (point && !inside(p.latitude!, p.longitude!)) throw new InputError(`earthquakes are only available for ${REGION_TEXT}`);
  if (box && (p.south! > REGION.north || p.north! < REGION.south || p.west! > REGION.east || p.east! < REGION.west)) throw new InputError(`earthquakes are only available for ${REGION_TEXT}`);

  const catalog = await load();
  const since = now.getTime() - p.days * 86_400_000;
  const found = catalog.earthquakes
    .map((q) => marked(q, catalog.earthquakes))
    .map((q) => (point ? { ...q, distance_km: Math.round(haversineKm(p.latitude!, p.longitude!, q.latitude, q.longitude) * 10) / 10 } : { ...q }))
    .filter((q) => q.occurred_at !== null && Date.parse(q.occurred_at) >= since
      && (q.magnitude ?? -9) >= p.min_magnitude
      && (p.max_depth_km === undefined || (q.depth_km !== null && q.depth_km <= p.max_depth_km))
      && (!point || q.distance_km! <= p.radius_km!)
      && (!box || (q.latitude >= p.south! && q.latitude <= p.north! && q.longitude >= p.west! && q.longitude <= p.east!)));
  if (p.order_by === 'magnitude') found.sort((a, b) => b.magnitude! - a.magnitude!);
  const quakes = found.slice(0, p.limit);
  // Worked out from every match, not from the rows returned: a model that counted rows, or took their largest, was wrong.
  const top = found.reduce<Earthquake | null>((m, q) => ((q.magnitude ?? -9) > (m?.magnitude ?? -9) ? q : m), null);
  const by_magnitude = Object.fromEntries([1.5, 2, 2.5, 3, 4, 5].filter((m) => m >= p.min_magnitude).map((m) => [`M${m}+`, found.filter((q) => q.magnitude! >= m).length]));
  const truncated = found.length > quakes.length;
  const set = quakes.filter((q) => q.depth_set).length;

  // Where the search reaches past the copy's edge, say so: "none found" must not mean "not looked".
  const reach = p.radius_km ?? 0;
  const dLat = reach / 111;
  const dLon = point ? reach / (111 * Math.cos((p.latitude! * Math.PI) / 180)) : 0;
  const past = point
    ? !inside(p.latitude! - dLat, p.longitude! - dLon) || !inside(p.latitude! + dLat, p.longitude! + dLon)
    : !box || !inside(p.south!, p.west!) || !inside(p.north!, p.east!);
  const notes = [
    truncated && (p.order_by === 'time'
      ? `The list has only the newest ${p.limit} of ${found.length} events. The totals and the largest cover them all. To list the largest ones, search again with order_by "magnitude".`
      : `The list has only the largest ${p.limit} of ${found.length} events. The totals cover them all.`),
    past && `Only events in ${REGION_TEXT}, are covered; the rest of the area asked about is not.`,
    !past && p.min_magnitude < REGION.min_magnitude && `Only M${REGION.min_magnitude} and up is covered; smaller events are missing.`,
    set && `${set} of these ${quakes.length} events ${set === 1 ? 'has' : 'have'} a depth that wasn't measured. ${SET_DEPTH}`,
    p.max_depth_km !== undefined && 'The depth filter also used set depths, so it may have kept or dropped events wrongly.',
  ].filter(Boolean);
  return {
    // Said back in words, so a search of the wrong place or period shows.
    searched: `${point ? `within ${p.radius_km} km of ${around ?? `the point ${p.latitude}, ${p.longitude}, which is not a named well`}` : box ? 'the box given' : 'the whole region'}, M${p.min_magnitude} and up, ${new Date(since).toISOString().slice(0, 10)} to ${now.toISOString().slice(0, 10)}`,
    query: { ...p, window_start: new Date(since).toISOString() },
    total: found.length,
    by_magnitude,
    largest: top && { id: top.id, magnitude: top.magnitude, occurred_at: top.occurred_at, place: top.place, ...(point ? { distance_km: (top as { distance_km?: number }).distance_km } : {}) },
    listed: quakes.length,
    truncated,
    ...(notes.length ? { warning: notes.join(' ') } : {}),
    earthquakes: quakes,
    depths_are: DEPTHS_FROM,
    data_as_of: catalog.as_of,
    source: 'USGS Earthquake Hazards Program (FDSN event service), copied at most once a day',
  };
}

export async function getEarthquake(eventId: unknown, load: LoadCatalog = earthquakeCatalog) {
  if (typeof eventId !== 'string' || !/^[a-z0-9]{4,40}$/i.test(eventId)) throw new InputError('event_id must be a USGS event id such as tx2026wlxsjc');
  const catalog = await load();
  const q = catalog.earthquakes.find((e) => e.id.toLowerCase() === eventId.toLowerCase());
  return q
    ? { found: true, earthquake: marked(q, catalog.earthquakes), depths_are: DEPTHS_FROM, data_as_of: catalog.as_of }
    : { found: false, event_id: eventId, note: `Not in the saved copy, which covers ${REGION_TEXT}, for two years up to ${catalog.as_of}.` };
}
