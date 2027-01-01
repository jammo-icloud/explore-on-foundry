// Surfaces from a 3D model. The small ones are made up and always run. The last test reads Geoscience Australia's model of
// the Capel and Faust basins (CC BY) and runs only when CAPEL_DIR holds model/files, its readings and its figures.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { PNG } from 'pngjs';
import profile from '../profiles/capel-faust.json';
import { components } from '../src/components';
import { readSurface } from '../src/components/surface/gocad';
import { inStore, privateTo } from '../src/core/access';
import { along } from '../src/core/geo';
import { ingest, type Core } from '../src/core/ingest';
import { Library } from '../src/core/library';
import { simplify, zAt, type Mesh } from '../src/core/mesh';
import { ProfileSchema } from '../src/core/profile';
import { MemoryIndex, MemoryStore } from '../src/core/store';
import { subsurfaceMap, summariseSubsurface } from '../src/lib/map';
import { blockOf } from '../src/map/block';
import { depthsHere, Frames, popup } from '../src/map/frame';
import { deepened, sceneOf } from '../src/map/scene';
import { skinOf } from '../src/map/skin';

const install = (read: (b: Buffer) => Promise<any> = async () => { throw new Error('no PDFs here'); }, more = {}): Core => ({ store: new MemoryStore(), index: new MemoryIndex(), profile: ProfileSchema.parse({ ...profile, stewards: ['sue'], ...more }), components: components({ read }) });
const as = (core: Core, id: string) => new Library(core, { id, groups: [] });
/** A square 10 km wide that dips east, from `top` to `top` + 1000, in two triangles. */
const file = (name: string, o: { crs?: string; units?: string; z?: string; top?: number; extra?: string; end?: string } = {}) => { const t = o.top ?? 1000, [x, y] = /km/.test(o.units ?? '') ? [[600, 610], [7000, 7010]] : [[600000, 610000], [7000000, 7010000]]; return Buffer.from(`GOCAD TSurf 1 
HEADER {
name:${name}
}
GOCAD_ORIGINAL_COORDINATE_SYSTEM
NAME ${o.crs ?? 'WGS84 UTM57S'}
AXIS_NAME "X" "Y" "Z"
AXIS_UNIT ${o.units ?? '"m" "m" "m"'}
ZPOSITIVE ${o.z ?? 'Depth'}
END_ORIGINAL_COORDINATE_SYSTEM
${o.extra ?? ''}
TFACE
VRTX 1 ${x[0]} ${y[0]} ${t} CNXYZ
PVRTX 2 ${x[1]} ${y[0]} ${t + 1000} 4.5 6
VRTX 3 ${x[1]} ${y[1]} ${t + 1000}
VRTX 4 ${x[0]} ${y[1]} ${t}
ATOM 5 3
TRGL 1 2 3
TRGL 1 5 4
${o.end ?? 'END'}
`); };
const load = (core: Core, name: string, bytes: Buffer, access = inStore()) => ingest(core, { name: `${name}.ts`, bytes, access, collection: access.scope === 'store' ? 'model' : null });

test('a GOCAD surface is read as it says, or refused', () => {
  const r = readSurface(file('S')); assert.deepEqual([r.name, r.line, r.crs, r.unit, r.parts, r.triangles], ['S', 3, 'WGS84 UTM57S', 'm', 1, [0, 1, 2, 0, 2, 3]], 'a point listed under a second number is the same point');
  assert.deepEqual(readSurface(file('S', { units: '"km" "km" "ms"', top: 2000 })).points.slice(3, 6), [610000, 7000000, 3]);
  assert.equal(readSurface(file('S', { z: 'Elevation', top: -3000 })).points[2], 3000, 'heights become depths');
  for (const own of ['Default', 'from_zmap', 'from_Shape']) assert.equal(readSurface(file('S', { crs: own })).crs, null, 'the program\'s own word for "not said"');
  assert.equal(readSurface(file('S', { crs: 'UTM' })).crs, 'UTM');
  assert.match(readSurface(file('S', { extra: 'TRGL 1 2 99' })).notes.join(), /1 of its triangles name a point/);
  assert.throws(() => readSurface(file('S', { end: '' })), /cut short/); assert.throws(() => readSurface(file('S', { units: '"ft" "ft" "ft"' })), /units/); assert.throws(() => readSurface(Buffer.from('export const x = 1;')), /isn't a GOCAD surface/);
});

test('a surface has a place and a depth only when its file, or a steward, says what they are in', async () => {
  const core = install(), ann = as(core, 'ann');
  await load(core, 'a', file('depth_Horizon7_Top_Pre-rift_Surface_gm')); await load(core, 'b', file('depth_Horizon7_Top_Pre-rift_Surface', { crs: 'Default' })); await load(core, 'c', file('Horizon7_Top_Pre-rift_Surface_gm', { units: '"m" "m" "ms"' })); await load(core, 'd', file('Odd_One', { crs: 'UTM' })); await load(core, 'e', file('depth_Fault_Surfaces_gm'));
  const all = await ann.surfaces(), of = (n: string) => all.find((s) => s.source_name === `${n}.ts`)!, why = (n: string) => of(n).gaps.map((g) => g.reason).join();
  assert.deepEqual([of('a').section, of('b').section, of('d').section, of('e').entities[0].type], ['Top pre-rift (seismic basement)', 'Top pre-rift (seismic basement), regional version', 'Odd One', 'fault']);
  assert.deepEqual([of('a').vertical, of('a').spatial!.status], [{ top: 1000, bottom: 2000, unit: 'm', reference: 'TVDSS', measured_from: { elevation: 0, unit: 'm', datum: 'sea level' }, status: 'inferred' }, 'stated']);
  assert.match(why('b'), /not stated, and none is approved/); assert.match(why('d'), /doesn't say its datum/); assert.deepEqual([of('c').vertical!.reference, of('c').vertical!.bottom], ['TWT', 2], 'travel time is never taken for depth');
  await as(core, 'sue').approve({ kind: 'coordinate-system', collection: 'model', crs: 'WGS84' }, 'x'); assert.match((await ann.surfaces()).find((s) => s.source_name === 'b.ts')!.gaps[0].reason, /grid that the file doesn't name/, 'a datum alone is not a grid');
  const id = (n: string) => of(n).doc_id; assert.ok(await ann.mesh(id('a'))); for (const n of ['b', 'c', 'd']) assert.equal(await ann.mesh(id(n)), null, `${n} can't be drawn`);
  assert.deepEqual((await ann.places()).unplaced, [], 'they are listed by surfaces(), not as places');
  const none = install(undefined, { surface_depths_from: null }); await load(none, 'a', file('S')); assert.match((await as(none, 'ann').surfaces())[0].gaps[0].reason, /doesn't say what its depths are measured from/);
  const hit = (await ann.search('seismic basement', { type: 'surface' }))[0]; assert.match(hit.text, /interpreted surface from a 3D model .* deepest at easting 610,000/);
});

test('someone else\'s private surface can\'t be seen, searched or drawn', async () => {
  const core = install(), { doc } = await load(core, 'mine', file('S'), privateTo('ann')), ann = as(core, 'ann'), bob = as(core, 'bob');
  assert.ok(await ann.mesh(doc.doc_id)); assert.deepEqual([await bob.mesh(doc.doc_id), await bob.surfaces(), await bob.search('surface')], [null, [], []]);
  await ann.forget(doc.doc_id); assert.equal(await ann.mesh(doc.doc_id), null);
});

test('surfaces on the map: from the top down, drawn deeper, lit, and a click gives the true depth', async () => {
  const core = install(), ann = as(core, 'ann'); await load(core, 'deep', file('Low', { top: 6000 })); await load(core, 'top', file('High')); await load(core, 'f', file('F', { extra: 'GEOLOGICAL_TYPE fault', top: 9000 })); await load(core, 't', file('T', { units: '"m" "m" "ms"' }));
  const { view, left } = subsurfaceMap({ placed: [], unplaced: [], surfaces: await ann.surfaces() }, null, null), scene = sceneOf(view), w = { from: 0, to: 9e15 };
  assert.deepEqual(scene.things.map((t) => [t.kind, t.label, t.sheet!.solid]), [['surface', 'High', false], ['surface', 'Low', true], ['fault', 'F', true]]);
  assert.match(left[0].reason, /two-way travel time/); assert.match(scene.subtitle, /^2 surfaces and 1 set of faults /); assert.match(summariseSubsurface(view, left), /Low \(6000 to 7000 m below sea level\).*not measurements/);
  assert.deepEqual(new Frames(scene).at(w).map((m) => [m.tone, m.label, m.size]), [['layer1', null, 0], ['layer2', null, 0], ['fault', null, 0]]);
  const five = deepened(scene, 5), low = five.things[1]; assert.deepEqual([low.sheet!.bottom, low.sheet!.deeper, blockOf(five)!.depth_m >= 50_000], [-35_000, 5, true]);
  assert.equal(popup(five, low, w, depthsHere(6500, [{ label: 'B', m: 4000 }, { label: 'A', m: 1500.4 }])).lines[1], 'Also here: A at 1,500 m, B at 4,000 m'); assert.equal(depthsHere(6500, [])[0], 'Here: 6,500 m below sea level'); assert.doesNotMatch(popup(five, low, w).lines[0], /Here/);
  const m = (await ann.mesh(low.sheet!.doc_id))!, s = skinOf(m, 5); assert.deepEqual([s.points[2], s.points[5], s.triangles.length], [-30_000, -35_000, 6]); assert.ok(s.light.every((l) => l > 0.2 && l <= 1) && s.light[0] > s.light[1], 'deeper is darker');
  const flip = skinOf({ points: m.points, triangles: m.triangles.flatMap((_, i, t) => (i % 3 ? [] : [t[i], t[i + 2], t[i + 1]])) }, 5); assert.deepEqual([...flip.light], [...s.light], 'either way round, it is lit the same');
});

test('a surface with too many triangles is made simpler, and stays where it was', () => {
  const n = 200, m: Mesh = { points: [], triangles: [] }, z = (x: number, y: number) => 3000 + 800 * Math.sin(x / 9000) + 500 * Math.cos(y / 7000) + (x > 50_000 ? 1500 : 0);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { m.points.push(i * 500, j * 500, z(i * 500, j * 500)); if (i && j) { const k = j * n + i; m.triangles.push(k, k - 1, k - n, k - 1, k - n - 1, k - n); } }
  const s = simplify(m, 20_000), off: number[] = []; assert.ok(s.triangles.length / 3 <= 20_000 && s.triangles.length / 3 > 8000, String(s.triangles.length / 3)); assert.equal(simplify(m, 1e6), m);
  for (let k = 0; k < 400; k++) { const x = 1500 + (k * 7919) % 96_000, y = 1500 + (k * 6101) % 96_000; if (Math.abs(x - 50_000) < 2000) continue; const got = zAt(s, x, y); assert.ok(got.length, `a hole at ${x}, ${y}`); off.push(Math.min(...got.map((g) => Math.abs(g - z(x, y))))); }
  assert.ok(Math.max(...off) < 60, `${Math.max(...off).toFixed(0)} m off`); assert.ok(zAt(s, 47_000, 30_000)[0] < zAt(s, 53_000, 30_000)[0] - 1000, 'the step at the fault is still there');
});

const dir = process.env.CAPEL_DIR ?? '', MODEL = join(dir, 'model', 'files', 'Interpretation');
test('the 3D model agrees with the sections in a report, and with the drill hole', { skip: !existsSync(join(MODEL, 'Horizons')) && 'CAPEL_DIR has no model' }, async (t) => {
  const json = (kind: string, n: string) => JSON.parse(readFileSync(join(dir, kind, `${n}.json`), 'utf8')), core = install(async (b) => ({ ...json('readings', b.toString()), looks: json('looks', b.toString()) })), sue = as(core, 'sue');
  for (const n of ['Rec2010_003', 'Rec2011_042']) await ingest(core, { name: `${n}.pdf`, bytes: Buffer.from(n), access: inStore(), collection: 'capel-faust' });
  const dirs = [join(MODEL, 'Horizons', 'Surfaces'), join(MODEL, 'Faults', 'Surfaces')], files = dirs.flatMap((d) => readdirSync(d).filter((f) => /^depth_(Horizon\d.*Surface_gm|Fault_Surfaces_gm)\.ts$/.test(f) || /^depth_Horizon7_Top_Pre-rift_Surface\.ts$/.test(f)).map((f) => join(d, f)));
  for (const f of files) await ingest(core, { name: f.split('/').pop()!, bytes: readFileSync(f), access: inStore(), collection: 'capel-faust' });
  await sue.approve({ kind: 'coordinate-system', collection: 'capel-faust', crs: 'WGS84' }, 'for this test');
  const all = await sue.surfaces(), ok = all.filter((s) => s.spatial && s.vertical); assert.deepEqual([ok.length, all.filter((s) => !s.spatial).map((s) => s.source_name)], [8, ['depth_Horizon7_Top_Pre-rift_Surface.ts']], 'the version that names no system stays off');
  const mesh = async (n: string) => (await sue.mesh(ok.find((s) => s.section === n)!.doc_id))!, sea = await mesh('Seafloor'), base = await mesh('Top pre-rift (seismic basement)'), places = (await sue.places()).placed, hole = places.find((p) => p.name === 'DSDP 208')!.wgs84;
  const atHole = zAt(sea, hole[0], hole[1])[0]; assert.ok(Math.abs(atHole - 1545) < 10, `the seafloor at the hole is ${atHole} m, and the hole's own record says 1545`);

  // The report prints its basement as a yellow line. Where it can be seen in the picture, how far is the model's from it?
  const sections = (await sue.sections()).filter((s) => s.source_name === 'Rec2011_042.pdf'), report: string[] = [];
  for (const [label, line] of [['Figure 8', 'GA-302-10'], ['Figure 9', 'GA-302-03']]) {
    const s = sections.find((x) => x.section === label)!, g = s.figure!.section!, [a, b] = s.spatial!.shape.coordinates as Array<[number, number]>, im = PNG.sync.read(readFileSync(join(dir, 'figures', 'Rec2011_042', `${s.figure!.id}.png`))), off: number[] = []; assert.equal(g.line.name, line);
    for (let k = 5; k < 395; k++) {
      const f = k / 400, x = Math.round((g.plot.x0 + f * (g.plot.x1 - g.plot.x0)) * im.width), [lon, lat] = along(a, b, f), model = zAt(base, lon, lat); if (!model.length) continue;
      const seen: number[] = []; for (let y = Math.ceil(g.plot.y0 * im.height); y < g.plot.y1 * im.height; y++) { const i = (y * im.width + x) * 4, [r, gr, bl] = im.data.subarray(i, i + 3); if (r > 225 && gr > 225 && bl < 70) seen.push(g.top + ((y + 0.5) / im.height - g.plot.y0) / (g.plot.y1 - g.plot.y0) * (g.bottom - g.top)); }
      if (seen.length && Math.max(...seen) - Math.min(...seen) < 250) off.push(model[0] - seen.reduce((p, q) => p + q, 0) / seen.length); // one clear line there
    }
    off.sort((p, q) => p - q); const mid = off[off.length >> 1], spread = off.map((o) => Math.abs(o)).sort((p, q) => p - q), typical = spread[spread.length >> 1], most = spread[Math.floor(spread.length * 0.9)];
    report.push(`${line}: ${off.length} places, usually ${typical.toFixed(0)} m apart, ${most.toFixed(0)} m or less at nine in ten, leaning ${mid.toFixed(0)} m`);
    assert.ok(off.length > 60 && typical < 150, report.at(-1));
  }
  t.diagnostic(report.join('; '));
  const { view } = subsurfaceMap({ placed: places, unplaced: [], sections, surfaces: ok }, 'T', null), scene = sceneOf(view); t.diagnostic(`${view.shapes!.filter((s) => s.mesh).length} surfaces; drawn ${scene.deeper} times deeper; block ${blockOf(scene)!.depth_m / scene.deeper} m`);
});
