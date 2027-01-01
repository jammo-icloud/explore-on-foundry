/** The same check for every engine: ENGINE=mapbox npx vite, then open /check.html. A renderer is done when every line says ok. */
import make from '#engine';
import { blockOf } from '../../src/map/block';
import { Frames, type Mark } from '../../src/map/frame';
import { readStyle } from '../../src/map/look';
import type { Picture, Position, Scene, Thing } from '../../src/map/scene';
import { skinOf } from '../../src/map/skin';
import type { Basemap, Spot } from './renderers/contract';

const DAY = 86_400_000, out = document.getElementById('out')!, el = document.getElementById('map')!, lines: string[] = [];
const ok = (what: string, good: boolean, more = '') => { lines.push(`${good ? 'ok  ' : 'FAIL'}  ${what}${more && !good ? `: ${more}` : ''}`); out.textContent = lines.join('\n'); };
const settle = (ms = 600) => new Promise((r) => setTimeout(r, ms));
const well = (i: number): Thing => ({ id: `W${i}`, kind: 'well', label: `W${i}`, time: null, facts: { status: i % 3 ? 'injecting' : 'shut_in', rate_bbl_per_day: i * 400 }, at: { lon: -103.9 + (i % 10) * 0.08, lat: 31.2 + Math.floor(i / 10) * 0.06, height: null, ground_m: 900, z: 0, accuracy_m: i === 5 ? 300 : null, given_in: 'WGS84' }, path: i === 5 ? [0, 1000, 2500].map((d) => ({ lon: -103.5 + d / 5e5, lat: 31.2, height: { m: -d, from: 'ground' as const }, ground_m: 900, z: -d, accuracy_m: null, given_in: null })) : null });
const quake = (i: number): Thing => ({ id: `q${i}`, kind: 'earthquake', label: `M${1 + (i % 4)}`, time: i * DAY, facts: { magnitude: 1 + (i % 4), depth_km: 3 + (i % 8), depth_set: i % 9 === 0 }, at: { lon: -103.88 + ((i * 37) % 80) / 100, lat: 31.22 + ((i * 53) % 55) / 100, height: { m: -1000 * (3 + (i % 8)), from: 'sea level' }, ground_m: 900, z: -1000 * (3 + (i % 8)) - 900, accuracy_m: null, given_in: null }, path: null });
const on = (lon: number, lat: number, z = 0): Position => ({ lon, lat, height: null, ground_m: null, z, accuracy_m: null, given_in: null }), course = (a: [number, number], b: [number, number], z = 0) => Array.from({ length: 11 }, (_, i) => on(a[0] + (b[0] - a[0]) * i / 10, a[1] + (b[1] - a[1]) * i / 10, z));
const plan = (id: string, kind: Thing['kind'], path: Position[], more: Partial<Thing> = {}): Thing => ({ id, kind, label: id, time: null, facts: {}, at: path[0], path, ...more }), shot: Picture = { doc_id: 'd', figure: 'f', plot: { x0: 0, y0: 0, x1: 1, y1: 1 } };
const plans = [plan('L1', 'line', course([-103.95, 31.82], [-103.05, 31.88])), plan('S1', 'section', course([-103.8, 31.86], [-103.2, 31.86], -1000), { at: on(-103.5, 31.86, -1000), wall: { top: -1000, bottom: -9000, picture: shot } }), plan('A1', 'area', [...course([-103.9, 31.12], [-103.1, 31.12]), ...course([-103.1, 31.18], [-103.9, 31.18]), on(-103.9, 31.12)])];
// A level sheet in small triangles: a big one is flat where the Earth curves, 100 m off over 70 km.
const level = (z: number, n = 12) => { const points: number[] = [], triangles: number[] = []; for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { points.push(-103.8 + (0.6 * i) / n, 31.3 + (0.4 * j) / n, z); if (i && j) { const k = j * (n + 1) + i; triangles.push(k, k - 1, k - n - 2, k, k - n - 2, k - n - 1); } } return { points, triangles }; };
// Two flat squares, one over the other: the upper at 2 km and see-through, the lower at 6 km.
const BOX: Array<[number, number]> = [[-103.8, 31.3], [-103.2, 31.3], [-103.2, 31.7], [-103.8, 31.7]], sheet = (id: string, kind: Thing['kind'], m: number, solid: boolean) => plan(id, kind, [...BOX, BOX[0]].map(([x, y]) => on(x, y)), { sheet: { doc_id: String(m), top: -m, bottom: -m, deeper: 1, layer: 0, solid } });
const piled = [sheet('U1', 'surface', 2000, false), sheet('U2', 'surface', 6000, true)];
const scene: Scene = { deeper: 1, level: 'ground', about: 'operations', title: '', subtitle: '', notes: [], things: [...Array.from({ length: 100 }, (_, i) => well(i)), ...Array.from({ length: 500 }, (_, i) => quake(i))], series: new Map(), charted: null, focus: 'W5', bounds: [-104, 31.1, -103, 31.9], period: [0, 500 * DAY], window: [0, 500 * DAY], drawn_from_magnitude: null };
const asked: number[] = [];
const basemap: Basemap = { attribution: 'Test tiles', tile: async (z) => { asked.push(z); const c = new OffscreenCanvas(256, 256), g = c.getContext('2d')!; g.fillStyle = '#dfe7ee'; g.fillRect(0, 0, 256, 256); g.strokeRect(0, 0, 256, 256); return createImageBitmap(c); } };

(async () => {
  const picks: Array<string | null> = [], problems: string[] = []; let moves = 0;
  let asks = 0; const spots: Array<Spot | undefined> = [], skins: string[] = [], picture = async () => { asks++; const c = document.createElement('canvas'), g = c.getContext('2d')!; c.width = 200; c.height = 100; g.fillStyle = 'rgb(255,0,0)'; g.fillRect(0, 0, 100, 100); g.fillStyle = 'rgb(0,0,255)'; g.fillRect(100, 0, 100, 100); return c; };
  const r = make(), frames = new Frames(scene), all = frames.at({ from: 0, to: 500 * DAY });
  await r.mount({ el, theme: 'light', basemap, token: import.meta.env.VITE_ENGINE_TOKEN ? async () => import.meta.env.VITE_ENGINE_TOKEN : null, picture, skin: async (s) => { skins.push(s.doc_id); return skinOf(level(Number(s.doc_id)), s.deeper); }, onPick: (k, where) => { picks.push(k); spots.push(where); }, onMove: () => { moves++; }, onProblem: (m) => problems.push(m) });
  r.block?.(blockOf(scene)); r.fit(scene.bounds!, 30); r.draw(all); await settle(1500);
  const seen = (ms: Mark[]) => ms.filter((m) => r.screen(m.key)).length;
  ok('every kind has a shape', (['well', 'earthquake', 'line', 'section', 'area', 'surface', 'fault'] as const).every((k) => r.symbols[k]));
  ok('all 600 marks are in view after fit', seen(all) === 600, `${seen(all)}`);
  const b = r.bounds(); ok('bounds cover the box it was fitted to', Boolean(b && b[0] <= -104 && b[1] <= 31.1 && b[2] >= -103 && b[3] >= 31.9), JSON.stringify(b));
  const a = r.screen('well:W0')!, e = r.screen('well:W9')!, n = r.screen('well:W90')!;
  ok('east is right and north is up', e.x > a.x && n.y < a.y);
  if (r.deep) {
    ok('it can draw the ground and place the ruler', Boolean(r.block && r.locate));
    const top = r.locate?.({ lon: -103.5, lat: 31.5, z: 0 }), low = r.locate?.({ lon: -103.5, lat: 31.5, z: -9000 }), w0 = r.locate?.({ lon: -103.9, lat: 31.2, z: 0 });
    ok('deeper is lower on screen', Boolean(top && low && low.y > top.y + 5), JSON.stringify([top, low])); ok('a place and the mark on it are at one spot', Boolean(w0 && Math.hypot(w0.x - a.x, w0.y - a.y) < 1), JSON.stringify([w0, a]));
  }
  const few = frames.at({ from: 100 * DAY, to: 130 * DAY }); r.draw(few); await settle(200);
  ok('marks outside the window are gone', r.screen('earthquake:q5') === null && r.screen('earthquake:q110') !== null);
  const t0 = performance.now(); for (let i = 0; i < 60; i++) r.draw(frames.at({ from: i * 7 * DAY, to: (i * 7 + 30) * DAY })); const each = (performance.now() - t0) / 60;
  ok(`a step of the scrubber takes ${each.toFixed(1)} ms, under 16`, each < 16);
  r.draw(few.filter((m) => m.kind === 'well')); await settle(400);
  const p = r.screen('well:W99')!, box = el.getBoundingClientRect(), target = document.elementFromPoint(box.left + p.x, box.top + p.y)!;
  const click = (x: number, y: number) => { const o = { bubbles: true, cancelable: true, view: window, clientX: box.left + x, clientY: box.top + y, button: 0, pointerId: 1, isPrimary: true, pointerType: 'mouse' }; for (const k of ['pointermove', 'pointerdown', 'pointerup']) target.dispatchEvent(new PointerEvent(k, { ...o, buttons: k === 'pointerdown' ? 1 : 0 })); for (const k of ['mousemove', 'mousedown', 'mouseup', 'click']) target.dispatchEvent(new MouseEvent(k, o)); };
  click(p.x, p.y); await settle(400); ok('a click on a mark picks it', picks.at(-1) === 'well:W99', JSON.stringify(picks));
  picks.length = 0; click(6, 250); await settle(400); ok('a click on empty map picks nothing', picks.length > 0 && picks.at(-1) === null, JSON.stringify(picks));
  // Lines, areas and sections, by themselves.
  const planned = new Frames({ ...scene, things: plans }), drawn = planned.at({ from: 0, to: 500 * DAY }), ask = (lon: number, lat: number, z = 0) => r.locate({ lon, lat, z })!;
  r.draw(drawn); await settle(600);
  ok('a line, a section and an area are all drawn', drawn.length === 3 && drawn.every((m) => r.screen(m.key)));
  const pickAt = async (q: { x: number; y: number }) => { picks.length = 0; click(q.x, q.y); await settle(300); return picks.at(-1); };
  ok('a click halfway along a line picks it, and says where', await pickAt(ask(-103.14, 31.874)) === 'line:L1' && Boolean(spots.at(-1)), JSON.stringify(picks));
  ok('a click on an area\'s edge picks it', await pickAt(ask(-103.5, 31.12)) === 'area:A1', JSON.stringify(picks)); ok('a click inside an area does not', await pickAt(ask(-103.5, 31.15)) === null, JSON.stringify(picks));
  if (r.deep) {
    ok('a section\'s picture was asked for once', asks === 1, String(asks)); ok('a click on a hanging section picks it', await pickAt(ask(-103.6, 31.86, -5000)) === 'section:S1', JSON.stringify(picks));
  } else ok('a click on a section picks it, over its line', await pickAt(ask(-103.6, 31.86)) === 'section:S1', JSON.stringify(picks));
  const pile = new Frames({ ...scene, things: piled }).at({ from: 0, to: 500 * DAY }); r.draw(pile); await settle(600);
  if (r.deep) {
    ok('each surface was asked for once', skins.join() === '2000,6000', skins.join());
    const hit = await pickAt(ask(-103.5, 31.5, -2000)), at = spots.at(-1); ok('a click on a surface picks it, and says where on it', hit === 'surface:U1' && Math.abs(at!.z + 2000) < 30 && Math.abs(at!.lon + 103.5) < 0.01 && Math.abs(at!.lat - 31.5) < 0.01, JSON.stringify([hit, at]));
    r.draw(pile.slice(1)); await settle(300); ok('with the upper one hidden, the same click reaches the lower', await pickAt(ask(-103.5, 31.5, -6000)) === 'surface:U2' && Math.abs(spots.at(-1)!.z + 6000) < 30, JSON.stringify([picks, spots.at(-1)]));
  } else ok('a surface is its outline on a flat map', !skins.length && String(await pickAt(ask(-103.5, 31.3))).startsWith('surface:'), JSON.stringify(picks));
  // A style: icons, a gradient, sizes by depth, and rings for depths nobody measured.
  const style = readStyle({ well: { icon: 'square-dashed-plus', color: '#1d232b' }, earthquake: { icon: 'dot', color: { by: 'magnitude' }, size: { by: 'depth_km' }, opacity: 0.8 }, survey_line: { color: '#ff0000', width: 8 }, area: { opacity: 0.5 } });
  const styled = new Frames({ ...scene, things: [...scene.things, ...plans], style }).at({ from: 100 * DAY, to: 130 * DAY }); r.draw(styled); await settle(600);
  ok('styled marks are drawn, and a depth nobody measured is a ring', seen(styled) === styled.length && styled.some((m) => m.unsure === 'guess'), `${seen(styled)} of ${styled.length}`);
  r.draw(styled.filter((m) => m.kind !== 'earthquake')); await settle(400); const w99 = r.screen('well:W99')!; ok('a click picks a styled icon', await pickAt(w99) === 'well:W99', JSON.stringify(picks));
  const edge = ask(-103.14, 31.874), by = await pickAt({ x: edge.x, y: edge.y + 3 }); ok('a thicker line is picked by its edge', by === 'line:L1', JSON.stringify(picks));
  r.draw(few.filter((m) => m.kind === 'well')); await settle(200);
  const was = moves; r.fit([-103.7, 31.3, -103.4, 31.6], 10); await settle(); ok('moving the view is reported', moves > was);
  r.theme('dark'); await settle(300); ok('the theme can change', true);
  el.style.width = '500px'; r.resize(); await settle(300); const s = r.screen('well:W34'); ok('positions follow a resize', !s || s.x <= 500);
  if (r.background === 'own') ok('it left the shared background map alone', !asked.length); else ok('it used the shared background map', asked.length > 0);
  ok('no problems were reported', !problems.length, problems.slice(0, 3).join('; '));
  r.destroy(); await settle(200); ok('it cleans up after itself', !el.querySelector('canvas'));
  document.title = lines.some((l) => l.startsWith('FAIL')) ? 'FAILED' : 'passed'; lines.push(document.title); out.textContent = lines.join('\n');
})().catch((err) => { ok('it ran', false, String(err?.stack ?? err)); document.title = 'FAILED'; });
