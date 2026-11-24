import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildSearchUrl, getEarthquake, haversineKm, InputError, parseSearch, searchEarthquakes } from '../src/lib/usgs';

const fixture = JSON.parse(readFileSync(join(__dirname, '../../test/fixtures/usgs-permian.json'), 'utf8'));
const okFetch = (body: unknown, status = 200) =>
  (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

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

test('point search builds an FDSN radius query', () => {
  const url = new URL(buildSearchUrl(parseSearch({ latitude: 31.9, longitude: -103, radius_km: 100, days: 30 }), new Date('2026-11-18T00:00:00Z')));
  assert.equal(url.searchParams.get('maxradiuskm'), '100');
  assert.equal(url.searchParams.get('starttime'), '2026-10-19T00:00:00.000Z');
});

test('box search builds min/max lat/lon', () => {
  const url = new URL(buildSearchUrl(parseSearch({ north: 33, south: 31, east: -101, west: -105 })));
  assert.equal(url.searchParams.get('minlatitude'), '31');
  assert.equal(url.searchParams.get('maxlongitude'), '-101');
});

test('rejects bad input', () => {
  assert.throws(() => parseSearch({ latitude: 31.9 }), InputError);
  assert.throws(() => parseSearch({ latitude: 31, longitude: -103, north: 33 }), InputError);
  assert.throws(() => parseSearch({ radius_km: 900, latitude: 1, longitude: 1 }), InputError);
  assert.throws(() => parseSearch({ days: 365 }), InputError);
  assert.throws(() => parseSearch({ latitude: 'abc', longitude: 1 }), InputError);
  assert.throws(() => parseSearch({ north: 30, south: 31, east: 1, west: 0 }), InputError);
});

test('maps USGS features and adds distance', async () => {
  const out = await searchEarthquakes({ latitude: 31.9, longitude: -103, radius_km: 150, days: 30, limit: 5 }, okFetch(fixture));
  assert.equal(out.count, 5);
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
  const out = await getEarthquake('tx2026nothere', okFetch({}, 404));
  assert.equal(out.found, false);
});
