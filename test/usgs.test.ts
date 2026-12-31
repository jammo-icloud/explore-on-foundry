import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { catalogUrl, fetchCatalog, getEarthquake, haversineKm, InputError, mapFeature, parseSearch, searchEarthquakes, type Earthquake } from '../src/lib/usgs';

const fixture = JSON.parse(readFileSync(join(__dirname, '../../test/fixtures/usgs-permian.json'), 'utf8'));
const NOW = new Date('2026-11-18T00:00:00Z');
const quake = (id: string, mag: number, at: string, lat = 31.9, lon = -103.5, depth = 5.2): Earthquake =>
  mapFeature({ id, geometry: { type: 'Point', coordinates: [lon, lat, depth] }, properties: { mag, time: Date.parse(at) } })!;
const copy = (...earthquakes: Earthquake[]) => async () => ({ as_of: '2026-11-17T20:00:00Z', earthquakes });

test('defaults: 7 days, M2.5, 50 results', () => {
  const p = parseSearch({});
  assert.equal(p.days, 7);
  assert.equal(p.min_magnitude, 2.5);
  assert.equal(p.limit, 50);
});

test('string arguments are accepted as numbers', () => {
  const p = parseSearch({ latitude: '31.9', longitude: '-103', radius_km: '25' });
  assert.equal(p.latitude, 31.9);
  assert.equal(p.radius_km, 25);
});

test('a USGS request asks for the whole region, in the largest page allowed', () => {
  const q = new URL(catalogUrl(NOW)).searchParams;
  assert.deepEqual([q.get('minlatitude'), q.get('maxlatitude'), q.get('minlongitude'), q.get('maxlongitude')], ['29', '35', '-107', '-99']);
  assert.equal(q.get('limit'), '20000');
});

test('searches filter the saved copy by distance, box, time, magnitude and depth', async () => {
  const load = copy(quake('near', 3, '2026-11-10T00:00:00Z'), quake('far', 3, '2026-11-10T00:00:00Z', 34, -100), quake('old', 4, '2026-08-01T00:00:00Z'),
    quake('small', 1.6, '2026-11-10T00:00:00Z'), quake('deep', 3, '2026-11-09T00:00:00Z', 31.9, -103.5, 20));
  const ids = async (a: Record<string, unknown>) => (await searchEarthquakes({ days: 30, ...a }, load, NOW)).earthquakes.map((q) => q.id);
  const at = { latitude: 31.9, longitude: -103.5, radius_km: 50 };
  assert.deepEqual(await ids(at), ['near', 'deep']);
  assert.deepEqual(await ids({ ...at, max_depth_km: 10 }), ['near']);
  assert.deepEqual(await ids({ ...at, min_magnitude: 1.5 }), ['near', 'small', 'deep']);
  assert.deepEqual(await ids({ north: 34.5, south: 33, east: -99.5, west: -101 }), ['far']);
});

test('a search says what the copy does not cover', async () => {
  const load = copy(quake('a', 3, '2026-11-10T00:00:00Z'));
  await assert.rejects(searchEarthquakes({ latitude: 36, longitude: -120 }, load, NOW), InputError);
  assert.match((await searchEarthquakes({ latitude: 34.8, longitude: -103, radius_km: 100 }, load, NOW)).warning ?? '', /not/);
  assert.match((await searchEarthquakes({ latitude: 31.9, longitude: -103.5, min_magnitude: 0 }, load, NOW)).warning ?? '', /M1.5 and up/);
  const r = await searchEarthquakes({ latitude: 31.9, longitude: -103.5 }, load, NOW);
  assert.equal(r.warning, undefined);
  assert.equal(r.data_as_of, '2026-11-17T20:00:00Z');
});

test('rejects bad input', () => {
  assert.throws(() => parseSearch({ latitude: 31.9 }), InputError);
  assert.throws(() => parseSearch({ latitude: 31, longitude: -103, north: 33 }), InputError);
  assert.throws(() => parseSearch({ radius_km: 900, latitude: 1, longitude: 1 }), InputError);
  assert.throws(() => parseSearch({ days: 745 }), InputError);
  assert.throws(() => parseSearch({ latitude: 'abc', longitude: 1 }), InputError);
  assert.throws(() => parseSearch({ north: 30, south: 31, east: 1, west: 0 }), InputError);
});

test('maps USGS features and adds distance', async () => {
  const catalog = await fetchCatalog((async () => new Response(JSON.stringify(fixture))) as unknown as typeof fetch, NOW);
  const newest = new Date(Math.max(...catalog.earthquakes.map((q) => Date.parse(q.occurred_at!))));
  const out = await searchEarthquakes({ latitude: 31.9, longitude: -103, radius_km: 150, days: 30, limit: 4 }, async () => catalog, newest);
  assert.equal(out.listed, 4); assert.ok(out.total > 4);
  const q = out.earthquakes[0];
  assert.ok(q.id && q.place && typeof q.magnitude === 'number');
  assert.ok(q.distance_km! > 0 && q.distance_km! <= 150);
  assert.equal(out.truncated, true);
});

test('haversine: Midland to Odessa is about 30 km', () => {
  const d = haversineKm(31.9973, -102.0779, 31.8457, -102.3676);
  assert.ok(d > 28 && d < 34, String(d));
});

test('get_earthquake validates the id and handles not found', async () => {
  await assert.rejects(() => getEarthquake('../etc'), InputError);
  const out = await getEarthquake('tx2026nothere', copy(quake('tx2026here', 3, '2026-11-10T00:00:00Z')));
  assert.equal(out.found, false);
});

test('order_by magnitude gives the largest first, and a cut-off result says so', async () => {
  assert.throws(() => parseSearch({ order_by: 'depth' }), InputError);
  const load = copy(quake('new', 3, '2026-11-17T00:00:00Z'), quake('big', 4, '2026-11-16T00:00:00Z'));
  const at = { latitude: 31.9, longitude: -103.5 };
  const byTime = await searchEarthquakes({ ...at, limit: 1 }, load, NOW);
  assert.equal(byTime.earthquakes[0].id, 'new');
  assert.match(byTime.warning ?? '', /order_by "magnitude"/);
  assert.deepEqual([byTime.total, byTime.listed, byTime.largest?.id, byTime.by_magnitude['M4+']], [2, 1, 'big', 1]); // the totals see past the cut
  assert.match(byTime.searched, /within 50 km of the point 31\.9, -103\.5, which is not a named well, M2\.5 and up/);
  assert.equal((await searchEarthquakes({ ...at, limit: 1, order_by: 'magnitude' }, load, NOW)).earthquakes[0].id, 'big');
  assert.equal((await searchEarthquakes({ ...at, limit: 2 }, load, NOW)).warning, undefined);
});

test('the catalog is read page by page until a short page, and a failed page saves nothing', async () => {
  const total = 5, page = 2;
  const usgs = (failAt?: number) => {
    const offsets: number[] = [];
    const fn = (async (url: string) => {
      const from = Number(new URL(url).searchParams.get('offset'));
      offsets.push(from);
      if (from === failAt) return new Response('', { status: 503 });
      const ids = Array.from({ length: total }, (_, i) => i + 1).slice(from - 1, from - 1 + page);
      return new Response(JSON.stringify({ features: ids.map((i) => ({ id: `tx${i}`, geometry: { type: 'Point', coordinates: [-103, 31, 5] }, properties: { mag: 3, time: 1 } })) }));
    }) as unknown as typeof fetch;
    return { fn, offsets };
  };
  const ok = usgs();
  assert.deepEqual((await fetchCatalog(ok.fn, NOW, page)).earthquakes.map((q) => q.id), ['tx1', 'tx2', 'tx3', 'tx4', 'tx5']);
  assert.deepEqual(ok.offsets, [1, 3, 5]);
  await assert.rejects(fetchCatalog(usgs(3).fn, NOW, page), /503/);
});

test('a depth too many events share is marked, wherever an event is read', async () => {
  const now = new Date('2026-12-01T00:00:00Z'), one = (i: number, depth_km: number) => ({ id: `tx${1000 + i}`, place: '', magnitude: 3, magnitude_type: 'ml', depth_km, latitude: 31.7, longitude: -103.5, occurred_at: new Date(now.getTime() - (i + 1) * 60_000).toISOString(), review_status: null, felt_reports: null, alert_level: null, significance: null, tsunami: false, url: null });
  const all = { as_of: now.toISOString(), earthquakes: Array.from({ length: 100 }, (_, i) => one(i, i < 25 ? 6.0999 : 4 + i / 100)) }, load = async () => all;
  const r = await searchEarthquakes({ limit: 30 }, load, now);
  assert.equal(r.earthquakes.filter((q) => q.depth_set).length, 25); assert.match(r.warning!, /25 of these 30 events have a depth that wasn't measured/); assert.match(r.depths_are, /below sea level/);
  const a = await getEarthquake('tx1000', load), b = await getEarthquake('tx1050', load);
  assert.deepEqual([a.earthquake!.depth_set, b.earthquake!.depth_set], [true, undefined]); assert.ok(!('depth_set' in all.earthquakes[0]), 'the saved copy is left alone');
});
