// Map styles: the file, how styles go over one another, what they do to marks, and that the legend says what the map shows.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import example from '../profiles/map-styles/seismic-review.json';
import otway from '../profiles/otway.json';
import { components } from '../src/components';
import { privateTo } from '../src/core/access';
import { ingest, type Core } from '../src/core/ingest';
import { ProfileSchema } from '../src/core/profile';
import { MemoryIndex, MemoryStore } from '../src/core/store';
import { MemoryStyles, TableStyles, type Styles } from '../src/core/styles';
import type { MapView } from '../src/lib/map';
import { ENGINES } from '../src/map/engines';
import { Frames, inkOf, popup, shapeOf, strokeOf, type Mark } from '../src/map/frame';
import { legendOf, remarks } from '../src/map/legend';
import { FIELDS, layered, readStyle, shade, StyleError, styleFile, UNKNOWN_COLOR, UNKNOWN_SIZE, type MapStyle } from '../src/map/look';
import { sceneOf } from '../src/map/scene';
import { skinOf } from '../src/map/skin';
import { CIRCLES, ICONS, ramp } from '../src/map/style';
import { buildServer } from '../src/mcp/server';
import { devTable, skip } from './azurite';

const ALL = { from: -Infinity, to: Infinity }, wrong = (s: unknown) => { try { readStyle(s); } catch (e) { assert.ok(e instanceof StyleError, String(e)); return e.message; } throw new Error(`accepted ${JSON.stringify(s)}`); };
const box = (w: number, e: number) => [[w, 31], [e, 31], [e, 32], [w, 32], [w, 31]] as Array<[number, number]>;
const quake = (id: string, properties: Record<string, number | boolean | null>, time = '2026-11-10T00:00:00Z') => ({ id, kind: 'earthquake' as const, label: properties.magnitude === null ? 'x' : `M${properties.magnitude!} x`, time, geometry: { type: 'Point' as const, coordinates: [-103.4, 31.4] as [number, number] }, properties });
/** One of everything there is. */
const view = (style?: MapStyle, about?: 'subsurface'): MapView => ({
  kind: 'explore.map_view', version: 1, title: 'T', generated_at: '2026-12-31T00:00:00Z', bbox: [-104, 31, -103, 32], time_extent: ['2026-01-01T00:00:00Z', '2026-12-31T00:00:00Z'], window: ['2026-01-01T00:00:00Z', '2026-12-31T00:00:00Z'], focus: 'SWD-1', maps: null, sources: [], ...(about ? { about } : {}), ...(style ? { style } : {}),
  query: { months: 12, min_magnitude: 2, radius_km: 25, center: [-103.5, 31.5] }, summary: { wells: 2, injecting: 1, earthquakes: 5, earthquakes_matching: 5, drawn_from_magnitude: null, largest: null, focus_change_pct: null },
  series: [{ id: 's', entity_id: 'SWD-1', variable: 'injection', unit: 'bbl/month', points: [{ t: '2026-03-01', v: 304_000 }] }],
  features: [
    { id: 'SWD-1', kind: 'well', label: 'SWD-1', geometry: { type: 'Point', coordinates: [-103.5, 31.5] }, properties: { status: 'injecting', rate_bbl_per_day: 100 } },
    { id: 'SWD-2', kind: 'well', label: 'SWD-2', geometry: { type: 'Point', coordinates: [-103.6, 31.6] }, properties: { status: 'shut_in', rate_bbl_per_day: 0 } },
    { id: 'C4', kind: 'well', label: 'Casino 4', geometry: { type: 'Point', coordinates: [-103.6, 31.7] }, properties: { location_status: 'stated', basis: 'b' } },
    quake('q1', { magnitude: 3, depth_km: 6 }), quake('q2', { magnitude: 4.5, depth_km: 12 }), quake('set', { magnitude: 2, depth_km: 5, depth_set: true }), quake('deepless', { magnitude: 2.5, depth_km: null }), quake('unsized', { magnitude: null, depth_km: 3 }),
  ],
  shapes: [
    { id: 'L', kind: 'line', label: 'L-1', points: [[-104, 31], [-103, 32]], properties: {} }, { id: 'S', kind: 'section', label: 'L-1, Figure 2', points: [[-104, 31], [-103, 32]], properties: {} }, { id: 'A', kind: 'area', label: 'Area', points: box(-104, -103), properties: {} },
    { id: 'U1', kind: 'surface', label: 'Top', points: box(-104, -103), properties: { top: 1000, bottom: 3000 }, mesh: { doc_id: 'u1', top_m: 1000, bottom_m: 3000 } }, { id: 'U2', kind: 'surface', label: 'Base', points: box(-104, -103), properties: { top: 4000, bottom: 6000 }, mesh: { doc_id: 'u2', top_m: 4000, bottom_m: 6000 } },
    { id: 'F', kind: 'fault', label: 'Faults', points: box(-104, -103), properties: { top: 1000, bottom: 6000 }, mesh: { doc_id: 'f', top_m: 1000, bottom_m: 6000 } },
  ],
});
const marks = (style?: unknown, about?: 'subsurface') => { const scene = sceneOf(view(style ? readStyle(style) : undefined, about)); return { scene, by: Object.fromEntries(new Frames(scene).at(ALL).map((m) => [m.at === undefined ? '' : m.key.slice(m.key.indexOf(':') + 1), m])) as Record<string, Mark> }; };

test('with no style, every mark and the legend are what they were before styles existed', () => {
  const hash = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex');
  // Made by running this view through src/map as it was at 2f32478, before styles.
  const GOLDEN = { operations: 'fc92fc534f93e82babb9455ab7ee9c43845b94bc4b90a619d5f64227af4b4de6', subsurface: 'bbb34ab1a647a4362545a0e0f2a1113a7b45581cb6ca281ea87207a9dfd47b7f' };
  for (const about of [undefined, 'subsurface'] as const) {
    const scene = sceneOf(view(undefined, about)), sorted = new Frames(scene).at(ALL).map((m) => Object.fromEntries(Object.entries(m).sort(([a], [b]) => a.localeCompare(b))));
    assert.equal(hash(sorted), GOLDEN[about ?? 'operations']); assert.ok(!('style' in scene));
  }
  assert.deepEqual(legendOf(sceneOf(view()), CIRCLES, false).map((r) => [r.text, r.tone, r.color, r.scales.length]), [['well (size: injection in window)', 'well', undefined, 0], ['earthquake (size: magnitude)', 'quake', undefined, 0], ['shut in', 'idle', undefined, 0]]);
  const wells = sceneOf({ ...view(undefined, 'subsurface'), shapes: [] }); assert.deepEqual(legendOf(wells, CIRCLES, true).filter((r) => r.kind === 'line'), []);
  assert.deepEqual(remarks(sceneOf(view()), ENGINES.leaflet), []);
});

test('a style file is read strictly, and a wrong value is answered with the allowed ones', () => {
  assert.deepEqual(readStyle('{"earthquake":{"color":"#F00"}}'), { earthquake: { color: '#ff0000' } });
  assert.deepEqual(readStyle({ earthquake: { size: { by: 'depth_km' } } }).earthquake!.size, { by: 'depth_km', stops: [[0, 4], [12, 16]] }, 'its usual stops are written out, so a saved style never changes by itself');
  assert.match(wrong('blue quakes'), /not valid JSON/); assert.match(wrong([]), /JSON object/);
  assert.match(wrong({ earthquakes: {} }), /earthquakes can't be set\. A style has map_style, name, well, earthquake, survey_line/);
  assert.match(wrong({ well: { icon: 'square-dashed' } }), /well\.icon must be one of dot, .*square-dashed-plus/);
  assert.match(wrong({ earthquake: { color: 'blue' } }), /#RRGGBB/); assert.match(wrong({ earthquake: { colour: '#0000ff' } }), /earthquake\.colour can't be set\. earthquake has color/);
  assert.match(wrong({ earthquake: { color: { by: 'depth' } } }), /by must be one of magnitude, depth_km, days_ago/); assert.match(wrong({ well: { color: { by: 'magnitude' } } }), /well\.color can only be one value/);
  for (const stops of [[[2, '#ffffff']], [[3, '#ffffff'], [2, '#000000']], [['2', '#ffffff'], [3, '#000000']], 'x']) assert.match(wrong({ earthquake: { color: { by: 'magnitude', stops } } }), /pairs of \[magnitude, value\], the lowest magnitude first/);
  assert.match(wrong({ earthquake: { size: 400 } }), /from 1 to 40/); assert.match(wrong({ survey_line: { icon: 'dot' } }), /survey_line has color, width, opacity, labels/);
  assert.match(wrong({ map: { background: 'https://tiles.example/{z}' } }), /background must be one of auto, road, dark, satellite, satellite-roads, none/); assert.match(wrong({ map: { hide: ['wells'] } }), /list of any of well, earthquake/);
  assert.match(wrong({ map_style: 2 }), /must be 1/); assert.match(wrong({ well: { labels: 'yes' }, map: { theme: 'blue' } }), /well\.labels.*map\.theme/s);
  const file = styleFile(readStyle(example)); assert.deepEqual(readStyle(JSON.stringify(file)), file, 'what is given out can be given back'); assert.deepEqual(Object.keys(file).slice(0, 2), ['map_style', 'name']);
});

test('styles go over one another field by field, and null goes back to the built-in look', () => {
  const company = readStyle({ well: { color: '#111111', size: 5 }, map: { hide: ['area'], legend: 'off' } }), saved = readStyle({ well: { color: '#222222' }, earthquake: { color: '#333333' } }), now = readStyle({ well: { size: null }, map: { hide: [] } });
  assert.deepEqual(layered(company, saved, now), { well: { color: '#222222' }, earthquake: { color: '#333333' }, map: { hide: [], legend: 'off' } });
  assert.equal(layered(null, undefined), null); assert.equal(layered(readStyle({ well: { color: null } })), null);
  const p = ProfileSchema.parse({ ...otway, map_style: { well: { color: '#abc' } } }); assert.equal(p.map_style!.well!.color, '#aabbcc'); assert.equal(ProfileSchema.parse(otway).map_style, null);
  assert.throws(() => ProfileSchema.parse({ ...otway, map_style: { well: { color: 'green' } } }), /well\.color must be a color/);
});

test('gradients and sizes run straight between their stops, and are held past the ends', () => {
  const stops: Array<[number, string]> = [[2, '#000000'], [4, '#ff8000']];
  assert.deepEqual([1, 2, 3, 4, 9].map((x) => shade(x, stops)), ['#000000', '#000000', '#804000', '#ff8000', '#ff8000']);
  const { by } = marks({ earthquake: { color: { by: 'magnitude', stops }, size: { by: 'depth_km', stops: [[0, 20], [12, 4]] } } });
  assert.deepEqual([by.q1.color, by.q1.size, by.q2.color, by.q2.size], ['#804000', 12, '#ff8000', 4], 'largest first: deeper is smaller');
  const t = marks({ earthquake: { color: { by: 'days_ago', stops: [[0, '#000000'], [102, '#ffffff']] } } }).by.q1; assert.equal(t.color, '#808080', '51 days before the end of the period');
});

test('the example: blue by magnitude, radius by depth, the square for wells, red for where seismic was shot', () => {
  const { scene, by } = marks(example);
  assert.deepEqual([by.q1.color, by.q1.size, shapeOf(by.q1, CIRCLES)], ['#4292c6', 10, { shape: 'circle' }]); assert.deepEqual([shapeOf(by['SWD-1'], CIRCLES), by['SWD-1'].size], [{ shape: 'icon', icon: 'square-dashed-plus' }, 9]);
  assert.deepEqual([by.L.color, by.S.color, inkOf(by.A, 'light')], ['#ff0000', '#ff0000', '#999999']); assert.notEqual(by['SWD-1'].color, by['SWD-2'].color, 'a shut-in well still looks shut in');
  assert.match(remarks(scene, ENGINES.leaflet).join(' '), /size shows depth, not magnitude; color shows magnitude/); assert.equal(popup(scene, scene.things.find((x) => x.id === 'q1')!, ALL).title, 'M3 x', 'the popup still gives the magnitude');
  assert.doesNotMatch(remarks(scene, ENGINES.leaflet).join(' '), /same color/);
});

test('a guessed or unknown value never looks like a known one', () => {
  const { scene, by } = marks({ earthquake: { color: { by: 'magnitude' }, size: { by: 'depth_km' }, icon: 'star' } });
  assert.deepEqual([by.q1.unsure, by.set.unsure, by.deepless.unsure, by.unsized.unsure], [undefined, 'guess', 'unknown', 'unknown']);
  assert.deepEqual([shapeOf(by.set, CIRCLES), shapeOf(by.deepless, CIRCLES)], [{ shape: 'ring', faint: true }, { shape: 'ring', faint: false }]);
  assert.equal(by.deepless.size, UNKNOWN_SIZE, 'not given a depth'); assert.equal(by.unsized.color, UNKNOWN_COLOR);
  const said = legendOf(scene, CIRCLES, false).map((r) => r.text).join('|'); assert.match(said, /dashed: depth not measured/); assert.match(said, /magnitude or depth not known/);
  assert.match(remarks(scene, ENGINES.leaflet).join(' '), /1 earthquake whose depth was probably set.*2 earthquakes with no known magnitude or depth/);
  assert.equal(marks({ earthquake: { color: '#0000ff' } }).by.set.unsure, undefined, 'one colour says nothing about depth');
  const files = marks({ well: { size: { by: 'bbl_per_day', stops: [[0, 10], [100, 20]] } } }).by.C4; assert.equal(files.size, 6, 'a well with no rate isn\'t drawn as one that takes nothing');
});

test('the legend is made from the style in force: at every value it names, the map draws just that', () => {
  const styles: unknown[] = [example, { earthquake: { color: { by: 'depth_km' }, size: { by: 'magnitude', stops: [[1, 30], [6, 2]] }, icon: 'zap', opacity: 0.4 } }, { earthquake: { color: '#123456', size: 7 }, well: { size: { by: 'bbl_per_day' }, color: '#abcdef' } }];
  for (const raw of styles) {
    const style = readStyle(raw), rows = legendOf(sceneOf(view(style)), CIRCLES, false), row = rows.find((r) => r.kind === 'earthquake')!;
    for (const s of row.scales) for (const stop of s.stops) {
      const c = s.what === 'color' ? style.earthquake!.color : style.earthquake!.size, of = (c as { by: string }).by, f = quake('p', { magnitude: 3, depth_km: 5, [of]: stop.at });
      const m = new Frames(sceneOf({ ...view(style), features: [f] })).at(ALL).find((x) => x.kind === 'earthquake')!;
      assert.equal(s.what === 'color' ? m.color : m.size, 'color' in stop ? stop.color : stop.size);
    }
    const { by } = marks(raw); assert.deepEqual(row.shape, shapeOf(by.q1, CIRCLES)); assert.deepEqual(rows[0].shape, shapeOf(by['SWD-1'], CIRCLES)); assert.equal(row.alpha, by.q1.alpha);
    if (!row.scales.some((s) => s.what === 'color')) assert.equal(row.color, by.q1.color); if (rows[0].color) assert.equal(rows[0].color, by['SWD-1'].color);
  }
  assert.equal(legendOf(sceneOf(view(readStyle(styles[2]))), CIRCLES, false)[1].text, 'earthquake', 'it claims no meaning that size hasn\'t got');
  const row = legendOf(sceneOf(view(readStyle(example))), CIRCLES, false)[1]; assert.equal(row.text, 'earthquake (size: depth, color: magnitude)'); assert.deepEqual(row.scales[0].stops.map((s) => s.says), ['≤ 2', '3', '4', '≥ 5']);
});

test('lines, surfaces and depth follow a style too', () => {
  const { scene, by } = marks({ survey_line: { width: 5, opacity: 0.5, labels: false }, surface: { color: { by: 'depth_km', stops: [[0, '#ffffff'], [4, '#000000']] }, opacity: 0.6 }, earthquake: { labels: true }, map: { depth_exaggeration: 7 } });
  assert.deepEqual([strokeOf(by.L).width, strokeOf(by.L).alpha, by.L.label, by.q1.label, by.U1.color, by.U1.alpha, scene.deeper], [5, 0.5, null, 'M3', '#808080', 0.6, 7]);
  const mesh = { points: [0, 0, 1000, 1, 0, 2000, 0, 1, 4000], triangles: [0, 1, 2] }, skin = skinOf(mesh, 7, by.U1.sheet!.tint); assert.deepEqual([...skin.rgb!].filter((_, i) => i % 3 === 0), [191, 128, 0]); assert.equal(skinOf(mesh, 7).rgb, undefined);
  assert.ok(legendOf(scene, CIRCLES, true).some((r) => r.text.startsWith('surface'))); assert.ok(!legendOf(scene, CIRCLES, false).some((r) => r.text.startsWith('surface')), 'a flat map shows no gradient to explain');
  assert.match(remarks(scene, ENGINES.leaflet).join(' '), /Depth exaggeration changes nothing here.*only as outlines/); assert.doesNotMatch(remarks(scene, ENGINES.cesium).join(' '), /flat/);
});

test('hiding things or making them hard to tell apart is allowed, and said', () => {
  const said = (s: unknown, e: keyof typeof ENGINES = 'leaflet') => remarks(marks(s).scene, ENGINES[e]).join(' ');
  assert.match(said({ map: { legend: 'off', hide: ['well'] } }), /Hidden at first: wells\. The Legend button.*The legend is hidden/); assert.match(said({ well: { color: '#0000ff' }, earthquake: { color: '#0505fa' } }), /Wells and earthquakes have nearly the same color/);
  assert.doesNotMatch(said({ well: { shut_in_color: '#8a8a8a' } }), /same color/, 'areas are gray already');
  assert.match(said({ area: { opacity: 0.1 } }), /Very faint.*areas/); assert.match(said({ surface: { color: '#112233' } }), /All surfaces have one color/);
  assert.match(said({ map: { background: 'satellite', legend: 'top-left' } }, 'mapbox'), /no satellite pictures.*stays below the map/);
  assert.match(remarks(sceneOf({ ...view(readStyle(example)), shapes: [] }), ENGINES.leaflet).join(' '), /none on this map: survey lines and sections/);
});

async function keeping(s: Styles) {
  const one = readStyle({ well: { color: '#111111' } }), two = readStyle({ well: { color: '#222222' } });
  await s.put("o'ann", 'Depth review', one); await s.put("o'ann", 'another', two); await s.put('bob', 'Depth review', two);
  assert.deepEqual((await s.list("o'ann")).map((x) => x.name), ['another', 'Depth review']); assert.deepEqual((await s.get("o'ann", ' depth  REVIEW '))!.style, one);
  await s.put("o'ann", 'Depth review', two); assert.equal((await s.list("o'ann")).length, 2); assert.equal(await s.get('cat', 'another'), null);
  assert.equal(await s.drop('bob', 'another'), false); assert.equal(await s.drop("o'ann", 'another'), true); assert.deepEqual((await s.list('bob')).map((x) => x.name), ['Depth review']);
}
test('saved styles belong to one person', () => keeping(new MemoryStyles()));
test('saved styles in Azure Tables (Azurite)', { skip }, () => keeping(new TableStyles(devTable(`look${randomUUID().replace(/-/g, '').slice(0, 12)}`))));

const LAS = Buffer.from('~Version\nVERS . 2.0 :\nWRAP . NO :\n~Well\nNULL . -9999 :\nWELL . Casino 4 :\nLATI . 38.5 S :\nLONG . 141.7 E :\nGDAT . GDA94 :\n~Curve\nDEPT .m : Depth\nGR .gAPI : Gamma Ray\n~A\n100 50\n101 70\n');
test('through the tools: save, use, change, export and delete, each person their own', async () => {
  const styles = new MemoryStyles(), core: Core = { store: new MemoryStore(), index: new MemoryIndex(), profile: ProfileSchema.parse({ ...otway, map_style: { well: { opacity: 0.9 } } }), components: components({ read: async () => { throw new Error('no PDF'); } }) };
  await ingest(core, { name: 'casino.las', bytes: LAS, access: privateTo('ann'), by: 'ann' } as never);
  const as = async (id: string | null) => {
    const server = buildServer({ log() {}, warn() {}, error() {}, enqueue() {}, userToken: null, caller: null, who: id ? { id, groups: [] } : null, core, styles }, 'copilot', 'copilot'), [a, b] = InMemoryTransport.createLinkedPair(), client = new Client({ name: 't', version: '1' }); await Promise.all([server.connect(a), client.connect(b)]);
    return async (name: string, args: object) => { const r = await client.callTool({ name, arguments: args as Record<string, unknown> }) as any, text = r.content[0].text as string; return { r, text, json: () => JSON.parse(text) }; };
  };
  const ann = await as('ann'), bob = await as('bob'), mine = { well: { icon: 'square-dashed-plus', color: '#1f6feb' } };
  assert.equal((await ann('save_map_style', { name: 'My wells', style: JSON.stringify(mine) })).json().saved, 'My wells'); assert.match((await ann('save_map_style', { name: 'my WELLS', style: '{"well":{"size":9}}' })).json().message, /already has/);
  assert.match((await ann('save_map_style', { name: 'x1', style: '{"well":{"size":"big"}}' })).json().message, /well\.size must be a number from 1 to 40/); assert.match((await ann('save_map_style', { name: 'Seismic-Review', style: JSON.stringify(mine) })).json().message, /ready-made/);
  assert.deepEqual((await bob('list_map_styles', {})).json(), { yours: [], ready_made: ['seismic-review'] }); assert.match((await bob('list_map_styles', { name: 'My wells' })).json().message, /no map style called/); assert.match((await bob('delete_map_style', { name: 'My wells' })).json().message, /no style of that name/);
  assert.equal((await (await as(null))('list_map_styles', {})).json().error, 'refused');
  assert.deepEqual((await ann('list_map_styles', { name: 'My wells' })).json().file, { map_style: 1, name: 'My wells', ...mine });
  const shown = await ann('show_map', { subsurface: true, style: 'My wells', style_changes: '{"well":{"color":"#ff0000"},"map":{"legend":"off"}}' }); assert.ok(!shown.r.isError, shown.text);
  const args = shown.r.structuredContent.arguments; assert.equal(args.style, undefined); assert.deepEqual(JSON.parse(args.style_changes), { well: { icon: 'square-dashed-plus', color: '#ff0000' }, map: { legend: 'off' } }); assert.match(shown.text, /The legend is hidden/); assert.match(shown.text, /Style shown, to change or save: \{"well"/);
  assert.equal((await ann('delete_map_style', { name: 'my wells' })).json().deleted, 'my wells');
  const data = await ann('map_data', args); assert.deepEqual(data.r.structuredContent.style, { well: { opacity: 0.9, icon: 'square-dashed-plus', color: '#ff0000' }, map: { legend: 'off' } }, 'the company\'s style is under it, and deleting the saved one doesn\'t change a map already shown');
  const bad = await ann('show_map', { subsurface: true, style_changes: '{"well":{"icon":"derick"}}' }); assert.equal(bad.r.isError, true); assert.match(bad.text, /well\.icon must be one of/);
  assert.match((await ann('show_map', { subsurface: true, style: 'nope' })).text, /called "nope"\. There are: seismic-review/);
  const plain = await ann('show_map', { subsurface: true }); assert.doesNotMatch(plain.text, /Style shown/); assert.deepEqual(plain.r.structuredContent.arguments, { subsurface: true });
});

test('the skill names every field, icon and value there is, and its example is the file', () => {
  const at = join(__dirname, '..', '..', 'copilot', 'appPackage', 'skills', 'map-style'), ref = readFileSync(join(at, 'references', 'style-file.md'), 'utf8'), skill = readFileSync(join(at, 'SKILL.md'), 'utf8');
  for (const k of [...Object.keys(FIELDS), ...new Set(Object.values(FIELDS).flat()), 'dot', ...Object.keys(ICONS), 'background', 'theme', 'legend', 'hide', 'depth_exaggeration', 'satellite-roads', 'bottom-right', 'days_ago', 'bbl_per_day']) assert.ok(ref.includes(`\`${k}\``), `the reference doesn't name ${k}`);
  const blocks = [...`${ref}\n${skill}`.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => readStyle(m[1])); assert.ok(blocks.some((b) => JSON.stringify(b) === JSON.stringify(readStyle(example))), 'the example is out of date');
  for (const m of skill.matchAll(/`(\{"[^`]+\})`/g)) readStyle(m[1]);
  assert.equal(ramp(0, [[0, 1], [1, 2]]), 1); assert.ok(skill.length < 6000);
});
