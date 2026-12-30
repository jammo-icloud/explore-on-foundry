import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CacheStore, catalogReader, REFRESH_HOURS } from '../src/lib/quake-cache';
import type { Catalog } from '../src/lib/usgs';

// One storage account shared by every instance, a clock, and a USGS that counts its requests.
function world() {
  const w = { now: Date.parse('2026-12-01T00:00:00Z'), calls: 0, up: true, saved: null as Catalog | null, tried: -Infinity, storage: true };
  const store: CacheStore = {
    async read() { if (!w.storage) throw new Error('storage down'); return w.saved; },
    async write(c) { w.saved = c; },
    async claim(now, gap) { if (now.getTime() - w.tried < gap) return false; w.tried = now.getTime(); return true; },
  };
  const usgs = (async () => {
    w.calls++;
    await new Promise((r) => setTimeout(r, 5));
    if (!w.up) return new Response('', { status: 503 });
    return new Response(JSON.stringify({ features: [{ id: `tx${w.calls}`, geometry: { type: 'Point', coordinates: [-103, 31, 5] }, properties: { mag: 3, time: w.now } }] }));
  }) as unknown as typeof fetch;
  return { w, instance: () => catalogReader(store, usgs, () => new Date(w.now), 2) };
}
const HOUR = 3_600_000;

test('many calls on two instances at once make one USGS request, and restarts make none', async () => {
  const { w, instance } = world();
  const [a, b] = [instance(), instance()];
  await Promise.all(Array.from({ length: 50 }, (_, i) => (i % 2 ? a() : b())));
  assert.equal(w.calls, 1);
  await instance()();
  assert.equal(w.calls, 1);
});

test('a copy is not refreshed for more than 24 hours, then once', async () => {
  const { w, instance } = world();
  assert.ok(REFRESH_HOURS > 24);
  const read = instance();
  await read();
  w.now += 24.5 * HOUR;
  await read();
  assert.equal(w.calls, 1);
  w.now += HOUR;
  await Promise.all([read(), instance()()]);
  assert.equal(w.calls, 2);
});

test('when USGS is down the old copy is served, and tries are spaced out', async () => {
  const { w, instance } = world();
  const read = instance();
  const first = await read();
  w.up = false;
  w.now += 30 * HOUR;
  for (let i = 0; i < 60; i++) { assert.equal((await read()).as_of, first.as_of); w.now += 60_000; }
  assert.ok(w.calls <= 1 + 5, String(w.calls)); // an hour of steady traffic: a try every 15 minutes
});

test('when storage is down there is no USGS request', async () => {
  const { w, instance } = world();
  w.storage = false;
  await assert.rejects(instance()());
  assert.equal(w.calls, 0);
});
