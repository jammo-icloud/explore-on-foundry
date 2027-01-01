import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { depthText } from '../src/lib/depths';
import { groundAt, heightIn } from '../src/lib/ground';
import type { MapView } from '../src/lib/map';
import { ENGINES, engineOf } from '../src/map/engines';
import { blockOf } from '../src/map/block';
import { changes, Frames, nearestMark, popup, windowStats } from '../src/map/frame';
import { deepened, sceneOf } from '../src/map/scene';
import { quakeSize, wellSize } from '../src/map/style';
import { DAY, Timeline, WEEK } from '../src/map/timeline';

const at = (s: string) => Date.parse(`${s}T00:00:00Z`);
const view: MapView = {
  kind: 'explore.map_view', version: 1, title: 'T', generated_at: '2026-12-31T00:00:00Z', bbox: [-104, 31, -103, 32], time_extent: ['2026-01-01T00:00:00Z', '2026-12-31T00:00:00Z'], window: ['2026-10-01T00:00:00Z', '2026-12-31T00:00:00Z'], focus: 'SWD-1', maps: null, sources: ['s'],
  query: { months: 12, min_magnitude: 2, radius_km: 25, center: [-103.5, 31.5] }, summary: { wells: 2, injecting: 1, earthquakes: 2, earthquakes_matching: 2, drawn_from_magnitude: null, largest: null, focus_change_pct: null },
  series: [{ id: 's', entity_id: 'SWD-1', variable: 'injection', unit: 'bbl/month', points: [{ t: '2026-03-01', v: 304_000 }, { t: '2026-11-01', v: 608_000 }] }],
  features: [
    { id: 'SWD-1', kind: 'well', label: 'SWD-1', geometry: { type: 'Point', coordinates: [-103.5, 31.5] }, properties: { status: 'injecting', rate_bbl_per_day: 100 } },
    { id: 'SWD-2', kind: 'well', label: 'SWD-2', geometry: { type: 'Point', coordinates: [-103.6, 31.6] }, properties: { status: 'shut_in', rate_bbl_per_day: 0 } },
    { id: 'q1', kind: 'earthquake', label: 'M3.0 near <b>x</b>', time: '2026-11-10T01:02:00Z', geometry: { type: 'Point', coordinates: [-103.4, 31.4] }, properties: { magnitude: 3, depth_km: 6 } },
    { id: 'q2', kind: 'earthquake', label: 'M2.0 y', time: '2026-03-10T00:00:00Z', geometry: { type: 'Point', coordinates: [-103.3, 31.3] }, properties: { magnitude: 2, depth_km: null } },
  ],
};

test('a frame holds only what is in the window, sized by what happened in it', () => {
  const scene = sceneOf(view), f = new Frames(scene), late = f.at({ from: at('2026-10-01'), to: at('2026-12-31') });
  assert.deepEqual(late.map((m) => m.key), ['well:SWD-1', 'well:SWD-2', 'earthquake:q1']);
  assert.equal(late[0].size, wellSize(20_000)); assert.equal(late[2].size, quakeSize(3));
  assert.deepEqual(late.map((m) => [m.tone, m.label]), [['well', 'SWD-1'], ['idle', null], ['quake', null]]);
  assert.deepEqual([late[2].at.height, late[2].at.z, scene.level, late[2].guess], [{ m: -6000, from: 'sea level' }, -6000, 'sea level', false]);
  const early = f.at({ from: at('2026-03-01'), to: at('2026-03-31') }), c = changes(new Map(late.map((m) => [m.key, m])), early);
  assert.deepEqual([c.add.map((m) => m.key), c.change.map((m) => m.key), c.remove], [['earthquake:q2'], ['well:SWD-1'], ['earthquake:q1']]);
  assert.equal(early[1], late[1], 'an unchanged mark is the same object, so an engine can skip it');
  assert.match(windowStats(scene, { from: at('2026-10-01'), to: at('2026-12-31') }), /^1 earthquake in window · largest M3\.0 on 2026-11-10$/);
});

test('every depth is on one level, and a depth nobody measured says so', () => {
  const [w1, w2, q1, q2] = view.features, on = (f: typeof q1, more: object) => ({ ...f, properties: { ...f.properties, ...more } });
  const known = sceneOf({ ...view, features: [on(w1, { ground_m: 900 }), on(w2, { ground_m: 800 }), on(q1, { ground_m: 1000, depth_set: true }), on(q2, { ground_m: 1000 })] });
  assert.deepEqual([known.level, known.things.map((t) => t.at.z)], ['ground', [0, 0, -7000, 0]]);
  const w = { from: at('2026-10-01'), to: at('2026-12-31') }; assert.equal(new Frames(known).at(w)[2].guess, true);
  assert.equal(popup(known, known.things[2], w).lines[1], 'depth not measured (6 km was probably set by the locating program)');
  assert.equal(depthText(6, undefined, 1000), 'depth 6 km below sea level, about 7.0 km below ground'); assert.equal(depthText(null, undefined), 'depth not known');
  const mixed = sceneOf({ ...view, features: [on(q1, { ground_m: 1000 }), { ...q1, id: 'q9' }] });
  assert.deepEqual([mixed.level, mixed.things.map((t) => t.at.z)], ['sea level', [-6000, -6000]], 'one unknown ground height, so one level for all');
});

test('the block of ground holds everything, in round numbers, and is not drawn where no depth is known', () => {
  const [w1, , q1] = view.features, deep = (km: number | null, more = {}) => sceneOf({ ...view, features: [w1, { ...q1, properties: { ...q1.properties, depth_km: km, ...more } }] });
  const b = blockOf(deep(6))!;
  assert.deepEqual([b.top, b.depth_m, b.levels, b.box, b.grid.km], ['Sea level', 6000, [1000, 2000, 3000, 4000, 5000, 6000], [-104, 31, -103, 32], 20]);
  const g = blockOf(deep(6.0999, { ground_m: 1000 }))!; assert.deepEqual([g.top, g.depth_m, g.levels], ['Ground', 8000, [2000, 4000, 6000, 8000]]);
  assert.ok(g.grid.lons.every((x) => x >= -104 && x <= -103) && g.grid.lats.length === 5); assert.equal(blockOf(deep(null)), null);
  const far = deep(6); far.things[0].at.lon = -105; assert.equal(blockOf(far)!.box[0], -105, 'it reaches a place outside the box asked for');
});

test('lines, areas and sections: one scene, drawn deeper than life, and named as they are', () => {
  const source = 'R.pdf, page 23, Figure 9', plan: MapView = { ...view, about: 'subsurface', bbox: [160, -29, 163, -26], series: [], focus: null, summary: { ...view.summary, wells: 1, earthquakes: 0 }, features: [{ id: 'D', kind: 'well', label: 'DSDP 208', geometry: { type: 'Point', coordinates: [161.2, -26.1] }, properties: { source_crs: 'WGS84', location_status: 'inferred', basis: 'b', source: 'R.pdf, page 8' } }], shapes: [
    { id: 'L', kind: 'line', label: 'GA-302-03', points: [[160, -28], [163, -27]], properties: { source_crs: 'WGS84', location_status: 'inferred', basis: 'approved', source: 'R.pdf, page 11', length_km: 314.2, first_shot: 1001, last_shot: 9387 } },
    { id: 'S', kind: 'section', label: 'GA-302-03, Figure 9', points: [[160, -28], [163, -27]], properties: { line: 'GA-302-03', length_km: 314.9, first_shot: 981, last_shot: 9385, within_km: 3.7, axis: 'depth', top: 1000, bottom: 8000, unit: 'm', doubts: null, source }, wall: { top_m: 1000, bottom_m: 8000, picture: { doc_id: 'd', figure: '23.2', plot: { x0: 0, y0: 0, x1: 1, y1: 1 } } } },
    { id: 'A', kind: 'area', label: 'Area', points: [[160, -29], [163, -29], [163, -26], [160, -29]], properties: { source_crs: 'UTM', location_status: 'stated', basis: 'b', source: 'R.pdf, page 40' } },
  ] };
  const scene = sceneOf(plan), [d, l, s, a] = scene.things, w = { from: 0, to: 9e15 }, b = blockOf(scene)!;
  assert.deepEqual([scene.deeper, scene.level, scene.subtitle], [5, 'sea level', '1 well, 1 survey line, 1 section and 1 area with an established location']);
  assert.deepEqual([s.wall!.top, s.wall!.bottom, s.at.z, l.at.z], [-5000, -40_000, -40_000, 0]); assert.ok(l.path!.length > 6, 'cut up, to follow the curve of the earth');
  assert.equal(b.facing, 0); assert.deepEqual([b.depth_m, b.deeper, b.levels], [40_000, 5, [10_000, 20_000, 30_000, 40_000]], 'as drawn; the ruler divides by 5');
  const south = blockOf(sceneOf({ ...plan, shapes: [...plan.shapes!, { ...plan.shapes![1], id: 'S2', points: [[161.5, -28], [161.6, -26]] }] }))!; assert.ok(Math.abs(south.facing) >= 20, 'turned, so that a section running north isn\'t seen edge on');
  const real = deepened(scene, 1); assert.deepEqual([real.things[2].wall!.bottom, blockOf(real)!.depth_m, deepened(real, 5).things[2].wall!.bottom], [-8000, 8000, -40_000]);
  const marks = new Frames(scene).at(w); assert.deepEqual(marks.map((m) => [m.kind, m.tone, m.size > 0, m.label]), [['well', 'well', true, 'DSDP 208'], ['line', 'survey', true, 'GA-302-03'], ['section', 'survey', false, null], ['area', 'idle', false, 'Area']]);
  assert.deepEqual(popup(scene, l, w).lines, ['Survey line, 314.2 km, shots 1001 to 9387', 'inferred: approved', 'Source: R.pdf, page 11']);
  assert.deepEqual(popup(scene, s, w).lines, ['Interpreted section, 314.9 km of GA-302-03, shots 981 to 9385', '1 km to 8 km below sea level', 'Placed from the numbers read along its top, to within 3.7 km', `Source: ${source}`]);
  assert.match(popup(scene, { ...s, facts: { ...s.facts, unit: 's', top: 1, bottom: 9, doubts: 'x' } }, w).lines.join('|'), /two-way travel time, so its depth is not known[|].*[|]Doubt: x/);
  assert.match(popup(scene, d, w).lines.at(-1)!, /page 8$/); assert.match(popup(scene, a, w).lines[0], /^Area \(from UTM\)$/);
  const flat = (p: { lon: number; lat: number }) => ({ x: p.lon * 100, y: -p.lat * 100 }), hit = (lon: number, lat: number, m = marks) => nearestMark(m, flat, flat({ lon, lat }), 3);
  const half = l.path![l.path!.length >> 1]; assert.equal(hit(half.lon, half.lat), 'section:S', 'a section before its line'); assert.equal(hit(half.lon, half.lat, marks.filter((m) => m.kind !== 'section')), 'line:L');
  assert.equal(hit(161.2, -26.1), 'well:D'); assert.equal(hit(161.5, -29), 'area:A'); assert.equal(hit(162, -28.4), null, 'the inside of an area is not a target');
});

test('the ground grid is read between its points, and says nothing outside them', () => {
  const g = { source: 'x', west: -104, north: 32, step_lon: 1, step_lat: 1, columns: 2, rows: 2, metres: [100, 200, 300, 400] };
  assert.deepEqual([heightIn(g, 32, -104), heightIn(g, 31, -103), heightIn(g, 31.5, -103.5), heightIn(g, 30.6, -104), heightIn(g, 30.4, -103.5), heightIn({ ...g, metres: [] }, 31.5, -103.5)], [100, 400, 250, 300, null, null]);
  assert.ok(Math.abs(groundAt(31.9425, -102.2019)! - 875) < 15, 'Midland airport, 875 m'); assert.equal(groundAt(-38.6, 142.9), null, 'Otway is outside the saved grid');
});

test('a popup is text, never markup, and says how sure a place is', () => {
  const scene = sceneOf(view), w = { from: at('2026-10-01'), to: at('2026-12-31') };
  assert.deepEqual(popup(scene, scene.things[2], w), { title: 'M3.0 near <b>x</b>', lines: ['2026-11-10 01:02 UTC', 'depth 6 km below sea level'] });
  const below = sceneOf({ ...view, about: 'subsurface', features: [{ ...view.features[0], properties: { source_crs: 'GDA94', accuracy_m: 2, location_status: 'stated', basis: 'the PDF' } }] });
  assert.deepEqual(popup(below, below.things[0], w).lines, ['31.50000, -103.50000, within 2 m (from GDA94)', 'stated: the PDF']);
  const both = sceneOf({ ...view, features: [...view.features, { ...view.features[1], id: 'C4', label: 'Casino 4', properties: { source_crs: 'GDA94', location_status: 'stated', basis: 'the PDF' } }] }), c4 = both.things.at(-1)!, mark = new Frames(both).at(w).find((m) => m.key === 'well:C4')!;
  assert.deepEqual([mark.tone, mark.size, popup(both, c4, w).lines[1]], ['well', 6, 'stated: the PDF'], 'a well from the files keeps its own look beside disposal wells');
});

test('the time window stays inside the period, keeps its span, and plays to the end once', () => {
  let tick: (() => void) | null = null; const t = new Timeline({ every: (fn) => { tick = fn; return 1; }, stop: () => { tick = null; } });
  t.load([0, 100 * DAY], [80 * DAY, 100 * DAY]);
  t.set(-5 * DAY, 15 * DAY); assert.deepEqual([t.from, t.to], [0, 20 * DAY]);
  t.set(50 * DAY, 50 * DAY); assert.equal(t.to - t.from, WEEK);
  t.set(90 * DAY, 110 * DAY); assert.deepEqual([t.from, t.to], [80 * DAY, 100 * DAY]);
  t.play(); assert.deepEqual([t.from, t.playing], [0, true]);
  for (let i = 0; i < 50 && tick; i++) (tick as () => void)();
  assert.deepEqual([t.to, t.playing], [100 * DAY, false]);
  t.play(); t.move(DAY); assert.equal(t.playing, false, 'a drag stops it');
});

test('an unknown engine is Leaflet, and every page may reach the background map', () => {
  assert.equal(engineOf('nope'), 'leaflet'); assert.equal(engineOf(undefined), 'leaflet'); assert.equal(engineOf('cesium'), 'cesium');
  for (const e of Object.values(ENGINES)) assert.ok(e.connect.every((u) => u.startsWith('https://')));
});

// The rule that keeps this one map and not three: engines are used only in their own folder, and a folder does only rendering.
const ROOT = join(__dirname, '..', '..'), files = (d: string): string[] => readdirSync(join(ROOT, d)).flatMap((n) => { const p = `${d}/${n}`; return statSync(join(ROOT, p)).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : []; });
const imports = (p: string) => [...readFileSync(join(ROOT, p), 'utf8').matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
test('only a renderer imports a map engine, and a renderer does nothing but render', () => {
  const engine = /^(leaflet|mapbox-gl|cesium|@cesium\/.*|maplibre-gl)(\/|$)/, used: string[] = [];
  for (const p of [...files('src'), ...files('widget/src')]) {
    const mine = /^widget\/src\/renderers\/([^/]+)\//.exec(p)?.[1];
    for (const i of imports(p)) if (engine.test(i)) { assert.ok(mine, `${p} imports ${i}: engines belong in widget/src/renderers`); used.push(mine!); }
    if (!mine || p.endsWith('/vite.ts')) continue;
    for (const i of imports(p)) assert.ok(!i.startsWith('.') || /src\/map\/(block|frame|scene|skin|stamp|style)$/.test(i) || i === '../contract' || !i.startsWith('../'), `${p} imports ${i}: a renderer may use the contract, src/map and its own folder`);
    const code = readFileSync(join(ROOT, p), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    for (const [rule, why] of [[/bindPopup|bindTooltip|new\s+\w*\.?Popup|infoBox:\s*true/, 'popups and labels are core/overlay.ts'], [/setInterval|\bTimeline\b/, 'time is src/map/timeline.ts'], [/#[0-9a-f]{6}\b/i, 'colours are src/map/style.ts'], [/callServerTool|structuredContent/, 'data comes through a host']] as const) assert.ok(!rule.test(code), `${p}: ${why}`);
  }
  assert.ok(used.includes('leaflet'));
});
