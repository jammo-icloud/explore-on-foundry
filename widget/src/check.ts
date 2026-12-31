/** The same check for every engine: ENGINE=mapbox npx vite, then open /check.html. A renderer is done when every line says ok. */
import make from '#engine';
import { blockOf } from '../../src/map/block';
import { Frames, type Mark } from '../../src/map/frame';
import type { Scene, Thing } from '../../src/map/scene';
import type { Basemap } from './renderers/contract';

const DAY = 86_400_000, out = document.getElementById('out')!, el = document.getElementById('map')!, lines: string[] = [];
const ok = (what: string, good: boolean, more = '') => { lines.push(`${good ? 'ok  ' : 'FAIL'}  ${what}${more && !good ? `: ${more}` : ''}`); out.textContent = lines.join('\n'); };
const settle = (ms = 600) => new Promise((r) => setTimeout(r, ms));
const well = (i: number): Thing => ({ id: `W${i}`, kind: 'well', label: `W${i}`, time: null, facts: { status: i % 3 ? 'injecting' : 'shut_in', rate_bbl_per_day: i * 400 }, at: { lon: -103.9 + (i % 10) * 0.08, lat: 31.2 + Math.floor(i / 10) * 0.06, height: null, ground_m: 900, z: 0, accuracy_m: i === 5 ? 300 : null, given_in: 'WGS84' }, path: i === 5 ? [0, 1000, 2500].map((d) => ({ lon: -103.5 + d / 5e5, lat: 31.2, height: { m: -d, from: 'ground' as const }, ground_m: 900, z: -d, accuracy_m: null, given_in: null })) : null });
const quake = (i: number): Thing => ({ id: `q${i}`, kind: 'earthquake', label: `M${1 + (i % 4)}`, time: i * DAY, facts: { magnitude: 1 + (i % 4), depth_km: 3 + (i % 8), depth_set: i % 9 === 0 }, at: { lon: -103.88 + ((i * 37) % 80) / 100, lat: 31.22 + ((i * 53) % 55) / 100, height: { m: -1000 * (3 + (i % 8)), from: 'sea level' }, ground_m: 900, z: -1000 * (3 + (i % 8)) - 900, accuracy_m: null, given_in: null }, path: null });
const scene: Scene = { level: 'ground', about: 'operations', title: '', subtitle: '', notes: [], things: [...Array.from({ length: 100 }, (_, i) => well(i)), ...Array.from({ length: 500 }, (_, i) => quake(i))], series: new Map(), charted: null, focus: 'W5', bounds: [-104, 31.1, -103, 31.9], period: [0, 500 * DAY], window: [0, 500 * DAY], drawn_from_magnitude: null };
const asked: number[] = [];
const basemap: Basemap = { attribution: 'Test tiles', tile: async (z) => { asked.push(z); const c = new OffscreenCanvas(256, 256), g = c.getContext('2d')!; g.fillStyle = '#dfe7ee'; g.fillRect(0, 0, 256, 256); g.strokeRect(0, 0, 256, 256); return createImageBitmap(c); } };

(async () => {
  const picks: Array<string | null> = [], problems: string[] = []; let moves = 0;
  const r = make(), frames = new Frames(scene), all = frames.at({ from: 0, to: 500 * DAY });
  await r.mount({ el, theme: 'light', basemap, token: import.meta.env.VITE_ENGINE_TOKEN ? async () => import.meta.env.VITE_ENGINE_TOKEN : null, onPick: (k) => picks.push(k), onMove: () => { moves++; }, onProblem: (m) => problems.push(m) });
  r.block?.(blockOf(scene)); r.fit(scene.bounds!, 30); r.draw(all); await settle(1500);
  const seen = (ms: Mark[]) => ms.filter((m) => r.screen(m.key)).length;
  ok('every kind has a shape', Boolean(r.symbols.well && r.symbols.earthquake));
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
  const was = moves; r.fit([-103.7, 31.3, -103.4, 31.6], 10); await settle(); ok('moving the view is reported', moves > was);
  r.theme('dark'); await settle(300); ok('the theme can change', true);
  el.style.width = '500px'; r.resize(); await settle(300); const s = r.screen('well:W34'); ok('positions follow a resize', !s || s.x <= 500);
  if (r.background === 'own') ok('it left the shared background map alone', !asked.length); else ok('it used the shared background map', asked.length > 0);
  ok('no problems were reported', !problems.length, problems.slice(0, 3).join('; '));
  r.destroy(); await settle(200); ok('it cleans up after itself', !el.querySelector('canvas'));
  document.title = lines.some((l) => l.startsWith('FAIL')) ? 'FAILED' : 'passed'; lines.push(document.title); out.textContent = lines.join('\n');
})().catch((err) => { ok('it ran', false, String(err?.stack ?? err)); document.title = 'FAILED'; });
