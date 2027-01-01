import assert from 'node:assert/strict';
import { test } from 'node:test';
import { searchQuakes } from '../src/lib/quake-search';
import { buildMapView, MAX_QUAKES, MAX_SERIES, summarise } from '../src/lib/map';
import { bboxOf, injectionHistory, monthStart, RISING } from '../src/lib/ontology';
import { InputError, searchEarthquakes } from '../src/lib/usgs';
import { BASE, getWell } from '../src/lib/wells';

const NOW = new Date('2026-11-19T12:00:00Z');
const swd14 = BASE.find((w) => w.well_id === RISING)!;

// Three quakes near SWD-014: two in the period, one too old. No network.
const fakeSearch = (async (raw: Record<string, unknown>) => {
  fakeSearch.last = raw;
  const q = (id: string, mag: number, at: string, dLat: number) => ({
    id, place: 'near Mentone, Texas', magnitude: mag, magnitude_type: 'ml', depth_km: 6, latitude: swd14.latitude + dLat,
    longitude: swd14.longitude, occurred_at: at, review_status: 'reviewed', felt_reports: null, alert_level: null, significance: null, tsunami: false, url: null,
  });
  return { query: {}, count: 3, truncated: false, earthquakes: [q('tx1', 3.1, '2026-10-02T03:00:00Z', 0.05), q('tx2', 2.4, '2026-03-11T09:00:00Z', -0.04), q('tx0', 4.0, '2024-01-01T00:00:00Z', 0.01)], source: 'fake' };
}) as any;

test('injection history is deterministic, monthly, and ends at the current rate', () => {
  const a = injectionHistory(swd14, 24, NOW), b = injectionHistory(swd14, 24, NOW);
  assert.deepEqual(a, b);
  assert.equal(a.points.length, 24);
  assert.equal(a.points[0].t, '2024-12-01');
  assert.equal(a.points[23].t, '2026-11-01');
  assert.equal(a.unit, 'bbl/month');
  assert.equal(a.points[23].v, Math.round((swd14.injection_rate_bbl_per_day * 30) / 100) * 100);
  // The story well rises: the last year averages well above the first.
  const avg = (xs: { v: number }[]) => xs.reduce((s, p) => s + p.v, 0) / xs.length;
  assert.ok(avg(a.points.slice(12, 23)) > avg(a.points.slice(0, 11)) * 1.4);
  // A month's value doesn't depend on how many months were asked for.
  assert.deepEqual(injectionHistory(swd14, 6, NOW).points.slice(0, 5), a.points.slice(18, 23));
});

test('a well that was shut in has zeros after it stopped, and a reduction shows in the current month', () => {
  const shut = BASE.find((w) => w.status === 'shut_in')!;
  const h = injectionHistory(shut, 24, NOW);
  assert.equal(h.points[23].v, 0);
  assert.ok(h.points[0].v > 0);
  const reduced = { ...swd14, injection_rate_bbl_per_day: Math.round(swd14.injection_rate_bbl_per_day / 2) };
  assert.ok(injectionHistory(reduced, 3, NOW).points[2].v < injectionHistory(swd14, 3, NOW).points[2].v);
});

test('the box fits every point with padding, and one point still gets a view', () => {
  const b = bboxOf([{ id: 'a', kind: 'well', label: 'a', geometry: { type: 'Point', coordinates: [-103.5, 31.9] }, properties: {} }])!;
  assert.ok(b[0] < -103.5 && b[2] > -103.5 && b[1] < 31.9 && b[3] > 31.9);
  assert.equal(bboxOf([]), null);
});

test('show_map around the focus well: features, box, period, series and summary', async () => {
  const v = await buildMapView({ focus_well: 'SWD-14', months: 12 }, [], { search: fakeSearch, now: NOW });
  assert.equal(v.kind, 'explore.map_view');
  assert.equal(v.focus, RISING);
  assert.equal(v.time_extent[0], monthStart(NOW, 11) + 'T00:00:00Z');
  assert.ok(v.window[0] >= v.time_extent[0] && v.window[1] === v.time_extent[1]);
  const quakes = v.features.filter((f) => f.kind === 'earthquake');
  assert.deepEqual(quakes.map((q) => q.id).sort(), ['tx1', 'tx2']); // tx0 is before the period
  assert.ok(v.features.some((f) => f.id === RISING));
  for (const f of v.features) {
    const [x, y] = f.geometry.coordinates;
    assert.ok(x >= v.bbox![0] && x <= v.bbox![2] && y >= v.bbox![1] && y <= v.bbox![3], f.id);
  }
  assert.equal(v.series[0].entity_id, RISING);
  assert.ok(v.series.length <= MAX_SERIES);
  assert.equal(v.summary.largest!.id, 'tx1');
  assert.ok(v.summary.focus_change_pct! > 0);
  assert.equal(v.maps, null);
  // The search asked for the whole period, around the focus well.
  assert.ok(fakeSearch.last.days >= 300 && fakeSearch.last.days <= 372);
  assert.equal(fakeSearch.last.latitude, swd14.latitude);
  // The model gets a few lines, not the payload.
  const text = summarise(v);
  assert.ok(text.length < 600, String(text.length));
  assert.match(text, /SWD-014 monthly injection changed \+\d+%/);
});

// 1,200 quakes over a year, newest first like the saved copy, sizes spread evenly over time; the largest is the oldest.
const many = Array.from({ length: 1200 }, (_, i) => ({
  id: `tx${i}`, place: 'near Mentone, Texas', magnitude: i === 1199 ? 4 : Math.round((1.5 + (i % 10) / 10) * 10) / 10, magnitude_type: 'ml', depth_km: 6,
  latitude: swd14.latitude + 0.05, longitude: swd14.longitude, occurred_at: new Date(NOW.getTime() - i * 0.29 * 86_400_000).toISOString(),
  review_status: 'reviewed', felt_reports: null, alert_level: null, significance: null, tsunami: false, url: null,
}));

test('with too many earthquakes, the map keeps the largest across the whole period and says so', async () => {
  // The real search, over a made-up saved copy: its own limit must not bite first.
  const search = ((raw: Record<string, unknown>, _: unknown, now: Date, limits: any) => searchEarthquakes(raw, async () => ({ as_of: NOW.toISOString(), earthquakes: many }), now, limits)) as any;
  const v = await buildMapView({ focus_well: RISING, min_magnitude: 1.5 }, [], { search, now: NOW });
  const drawn = v.features.filter((f) => f.kind === 'earthquake');
  const from = v.summary.drawn_from_magnitude!;
  assert.ok(drawn.length > MAX_QUAKES / 2 && drawn.length <= MAX_QUAKES, String(drawn.length));
  assert.equal(v.summary.earthquakes, drawn.length);
  assert.equal(v.summary.earthquakes_matching, 1200);
  assert.equal(v.summary.largest!.id, 'tx1199'); // the oldest one, which "newest 500" lost
  // Complete from that size up, so no month looks quieter than it was.
  assert.equal(drawn.length, many.filter((q) => q.magnitude >= from).length);
  const early = drawn.filter((q) => Date.parse(q.time!) < NOW.getTime() - 174 * 86_400_000).length;
  assert.ok(Math.abs(early - drawn.length / 2) < drawn.length * 0.05, `${early} of ${drawn.length} in the first half`);
  assert.match(summarise(v), /1200 earthquakes of M1\.5 or more[\s\S]*largest \d+, M[\d.]+ and up[\s\S]*left out/);
});

test('the map and the advisor\'s search agree about the same well, whatever coordinates come with it', async () => {
  const load = async () => ({ as_of: NOW.toISOString(), earthquakes: many });
  const search = ((raw: Record<string, unknown>, _: unknown, now: Date, limits: any) => searchEarthquakes(raw, load, now, limits)) as any;
  for (const months of [1, 5, 12]) for (const min_magnitude of [1.5, 2]) {
    const v = await buildMapView({ focus_well: RISING, months, min_magnitude, radius_km: 15 }, [], { search, now: NOW });
    const r = await searchQuakes({ well_id: 'SWD-14', latitude: 31.9, longitude: -103.5, months, min_magnitude, radius_km: 15 }, load, NOW);
    assert.equal(r.total, v.summary.earthquakes_matching); assert.equal(r.largest?.id, v.summary.largest?.id); assert.match(r.searched, /within 15 km of SWD-014 \(/);
    assert.ok(r.listed <= 50 && r.total >= r.listed);
  }
  await assert.rejects(searchQuakes({ well_id: 'SWD-999', radius_km: 15, days: 30, min_magnitude: 2 }, load, NOW), /well_id/); await assert.rejects(searchQuakes({ well_id: 'SWD-1', months: 36 }, load, NOW), /months/);
  // Never a quiet default: the search says what is missing.
  await assert.rejects(searchQuakes({ well_id: 'SWD-1', days: 744, min_magnitude: 2 }, load, NOW), /missing radius_km/);
  await assert.rejects(searchQuakes({ latitude: 31.9, longitude: -103.5 }, load, NOW), /missing radius_km \(in km\), days or months, min_magnitude/);
  assert.ok((await searchQuakes({ days: 30, min_magnitude: 2 }, load, NOW)).searched.startsWith('within') === false, 'the whole region needs no radius');
});

test('when they all fit, nothing is left out and nothing is said about it', async () => {
  const v = await buildMapView({ focus_well: RISING }, [], { search: fakeSearch, now: NOW });
  assert.equal(v.summary.drawn_from_magnitude, null);
  assert.equal(v.summary.earthquakes, v.summary.earthquakes_matching);
  assert.doesNotMatch(summarise(v), /left out/);
});

test('show_map validates its inputs', async () => {
  const bad = [{}, { latitude: 31.9 }, { latitude: 31.9, longitude: -103.5, radius_km: 500 }, { focus_well: 'SWD-999' }, { focus_well: 'SWD-1', months: 36 }];
  for (const raw of bad) await assert.rejects(buildMapView(raw, [], { search: fakeSearch, now: NOW }), InputError, JSON.stringify(raw));
});

test('named wells reflect actions already taken', async () => {
  const action = { action_id: 'a1', at: '2026-11-19T10:00:00Z', tool: 'shut_in_well' as const, well_id: RISING, reason: 'test', before: { status: 'injecting' as const, injection_rate_bbl_per_day: swd14.injection_rate_bbl_per_day }, after: { status: 'shut_in' as const, injection_rate_bbl_per_day: 0 } };
  const v = await buildMapView({ well_ids: 'SWD-014, SWD-015' }, [action], { search: fakeSearch, now: NOW });
  assert.equal(v.features.find((f) => f.id === RISING)!.properties.status, 'shut_in');
  assert.equal(v.series.find((s) => s.entity_id === RISING)!.points.at(-1)!.v, 0);
  assert.equal(getWell(RISING, [action]).status, 'shut_in');
});

test('the map opens on the last three months, or on everything when those have no earthquakes', async () => {
  const open = async (occurred_at: string) => {
    const search = (async () => ({ earthquakes: [{ id: 'tx9', magnitude: 3.1, depth_km: 5, latitude: swd14.latitude, longitude: swd14.longitude, occurred_at, place: '' }] })) as never;
    return buildMapView({ focus_well: 'SWD-14', months: 12 }, [], { search, now: NOW });
  };
  const recent = await open(monthStart(NOW, 1) + 'T12:00:00Z'), old = await open(monthStart(NOW, 8) + 'T12:00:00Z');
  assert.equal(recent.window[0], monthStart(NOW, 2) + 'T00:00:00Z');
  assert.deepEqual(old.window, old.time_extent);
});
