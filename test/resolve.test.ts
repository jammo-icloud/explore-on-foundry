// Never guessed: places whose sources don't bear each other out stay off the map, each with its reason.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inStore } from '../src/core/access';
import { claim } from '../src/core/component';
import { between } from '../src/core/geo';
import { ProfileSchema, Rulebook } from '../src/core/profile';
import { Resolver } from '../src/core/resolve';
import type { DocRecord } from '../src/core/types';
import otway from '../profiles/otway.json';

const deg = (v: number, [plus, minus]: string) => `${Math.abs(v)} ${v < 0 ? minus : plus}`;
type Said = Record<string, string | number>;
/** Where a thing is, by what each file says of it. */
function place(type: string, files: Said[]) {
  const entity = { type, key: 'x', name: 'X' }, docs = new Map(files.map((_, i) => [`d${i}`, { doc_id: `d${i}`, collection: null, access: inStore([], 'AU') } as unknown as DocRecord]));
  const claims = files.flatMap((f, i) => Object.entries({ crs: 'WGS84', ...f }).map(([property, value]) => claim({ doc_id: `d${i}`, entity, property, value, unit: null, raw: String(value), locator: { page: 1 }, method: 't', status: 'stated' })));
  return new Resolver(new Rulebook(ProfileSchema.parse(otway)), docs, claims, () => []).spatial(`${type}:x`) as { ok?: any; gap?: string };
}

test('a well whose sources are 10 km apart is not placed, whichever comes first', () => {
  const well = (lat: number): Said => ({ latitude: deg(lat, 'NS'), longitude: '141.7 E' });
  assert.deepEqual(place('well', [well(-38.5), well(-38.5004)]).ok.wgs84, [141.7, -38.5], 'fifty metres is the same place');
  for (const two of [[-38.5, -38.59], [-38.59, -38.5]]) assert.match(place('well', two.map(well)).gap!, /its sources place it 100\d\d m apart/);
  assert.match(place('well', [-38.5, -38.5, -38.59].map(well)).gap!, /apart/, 'two against one is still not settled');
});

const A: [number, number] = [158, -26], B: [number, number] = [160, -27], real = between(A, B), km = real.metres / 1000;
const line = (more: Said = {}, a = A, b = B): Said => ({ start_longitude: deg(a[0], 'EW'), start_latitude: deg(a[1], 'NS'), end_longitude: deg(b[0], 'EW'), end_latitude: deg(b[1], 'NS'), length: km.toFixed(1), heading: real.bearing.toFixed(1), ...more });

test('a survey line is placed only when its length and heading bear out its ends', () => {
  assert.deepEqual(place('survey-line', [line()]).ok.shape.coordinates, [A, B]);
  for (const off of [0.98, 1.02, 10]) assert.match(place('survey-line', [line({ length: (km * off).toFixed(1) })]).gap!, /km long, but its ends are 22\d\.\d km apart/, `length times ${off}`);
  for (const off of [-2, 2, 90, 180]) assert.match(place('survey-line', [line({ heading: (real.bearing + off).toFixed(1) })]).gap!, /gives a heading of .*, but its ends give 11\d\.\d/, `${off} degrees off`);
  for (const near of [{ length: (km * 1.005).toFixed(1) }, { heading: (real.bearing + 0.5).toFixed(1) }] as Said[]) assert.ok(place('survey-line', [line(near)]).ok, 'rounding is not a mistake');
  const north = (heading: string) => place('survey-line', [line({ heading, length: between([158, -27], [157.999, -26]).metres / 1000 }, [158, -27], [157.999, -26])]);
  assert.ok(north('0.4').ok, 'just either side of north is close'); assert.match(north('5').gap!, /heading/);
  // One misread digit moves an end by kilometres. The length shows it.
  assert.match(place('survey-line', [line({}, A, [161, -27])]).gap!, /km long/);
});

test('a survey line whose sources put an end 10 km apart is not placed', () => {
  const bare = (b: [number, number]) => { const { length: _, heading: __, ...rest } = line({}, A, b); return rest; };
  assert.ok(place('survey-line', [bare(B), bare([160, -27.0004])]).ok);
  assert.match(place('survey-line', [bare(B), bare([160, -27.09])]).gap!, /its sources place its last end 100\d\d m apart/);
  const other = { ...bare(B), start_latitude: '26.09 S' }; assert.match(place('survey-line', [bare(B), other]).gap!, /its first end 100\d\d m apart/);
});
