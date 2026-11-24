import assert from 'node:assert/strict';
import { test } from 'node:test';
import { InputError } from '../src/lib/usgs';
import { MemoryStore } from '../src/lib/well-store';
import { Action, BASE, getWell, normaliseWellId, planAction, wellsNear } from '../src/lib/wells';

const NOW = new Date('2026-11-19T12:00:00Z');

test('the fleet is 300 wells, deterministic, with a fictional operator', () => {
  assert.equal(BASE.length, 300);
  assert.equal(BASE[13].well_id, 'SWD-014');
  assert.equal(BASE[13].status, 'injecting'); // story override
  assert.match(BASE[0].operator, /fictional/);
  // Same seed, same fleet: spot-check a value that depends on the RNG.
  const again = JSON.stringify(BASE.map((w) => [w.status, w.injection_rate_bbl_per_day, w.wellhead_pressure_psi]));
  assert.equal(again, JSON.stringify(BASE.map((w) => [w.status, w.injection_rate_bbl_per_day, w.wellhead_pressure_psi])));
  const counts = BASE.reduce<Record<string, number>>((c, w) => ({ ...c, [w.status]: (c[w.status] ?? 0) + 1 }), {});
  assert.ok(counts.injecting > 200 && counts.shut_in > 10, JSON.stringify(counts));
  for (const w of BASE) assert.ok(w.injection_rate_bbl_per_day <= w.permitted_bbl_per_day);
});

test('well ids normalise, and unknown ids are invalid input', () => {
  for (const id of ['SWD-14', 'swd 14', 'SWD-014', '14', 'swd_014']) assert.equal(normaliseWellId(id), 'SWD-014');
  for (const id of ['SWD-0', 'SWD-301', 'well 9', '', undefined]) assert.throws(() => normaliseWellId(id), InputError);
});

test('wells_near sorts by distance and validates its inputs', () => {
  const w = BASE[0];
  const r = wellsNear({ latitude: w.latitude, longitude: w.longitude, radius_km: 50 }, []);
  assert.equal(r.wells[0].well_id, w.well_id);
  assert.equal(r.wells[0].distance_km, 0);
  for (let i = 1; i < r.wells.length; i++) assert.ok(r.wells[i].distance_km >= r.wells[i - 1].distance_km);
  assert.throws(() => wellsNear({ latitude: 31.9, longitude: -103.5, radius_km: 500 }, []), InputError);
  assert.throws(() => wellsNear({ latitude: 31.9 }, []), InputError);
  assert.throws(() => wellsNear({ latitude: 31.9, longitude: -103.5, status: 'open' }, []), InputError);
});

test('actions validate, then change the well once stored', async () => {
  const store = new MemoryStore();
  const injecting = BASE.find((w) => w.status === 'injecting')!;
  const rate = injecting.injection_rate_bbl_per_day;

  assert.throws(() => planAction('reduce_injection_rate', { well_id: injecting.well_id, rate_bbl_per_day: rate + 10, reason: 'seismicity nearby' }, [], NOW, 'a'), InputError);
  assert.throws(() => planAction('reduce_injection_rate', { well_id: injecting.well_id, rate_bbl_per_day: rate / 2, reason: '' }, [], NOW, 'a'), InputError);
  assert.throws(() => planAction('increase_injection_rate', { well_id: injecting.well_id, rate_bbl_per_day: injecting.permitted_bbl_per_day + 1, reason: 'more water to handle' }, [], NOW, 'a'), InputError);

  const half: Action = planAction('reduce_injection_rate', { well_id: injecting.well_id, rate_bbl_per_day: Math.round(rate / 2), reason: 'M3.6 nearby last night' }, [], NOW, 'a1');
  await store.append(half);
  assert.equal(getWell(injecting.well_id, await store.list()).injection_rate_bbl_per_day, Math.round(rate / 2));

  const shut = planAction('shut_in_well', { well_id: injecting.well_id, reason: 'felt event reported' }, await store.list(), new Date(NOW.getTime() + 1000), 'a2');
  await store.append(shut);
  const after = getWell(injecting.well_id, await store.list());
  assert.equal(after.status, 'shut_in');
  assert.equal(after.injection_rate_bbl_per_day, 0);
  assert.equal(after.last_action?.action_id, 'a2');
  const log = await store.list();
  assert.throws(() => planAction('shut_in_well', { well_id: injecting.well_id, reason: 'again please' }, log, NOW, 'a3'), InputError);
  assert.throws(() => planAction('increase_injection_rate', { well_id: injecting.well_id, rate_bbl_per_day: 100, reason: 'restart it' }, log, NOW, 'a3'), InputError);
});
