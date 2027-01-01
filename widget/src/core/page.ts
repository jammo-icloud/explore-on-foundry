/**
 * The map page, whatever draws it: holds the scene, the time window and what is selected, and keeps the
 * engine, the scrubber and the overlay in step. The only file that talks to a renderer.
 */
import { blockOf, type Block } from '../../../src/map/block';
import { Frames, keyOf, popup, shown, windowStats } from '../../../src/map/frame';
import { deepened, type Picture, type Scene } from '../../../src/map/scene';
import { EARTH, TONES, type Theme, type Tone } from '../../../src/map/style';
import { Timeline } from '../../../src/map/timeline';
import type { Basemap, MakeRenderer, Renderer, Spot, Stage } from '../renderers/contract';
import { ground } from './ground';
import { overlay } from './overlay';
import { scrubber } from './scrubber';

const $ = (id: string) => document.getElementById(id)!;

/** One figure's picture, as the host gives it. */
export type Pictures = (p: Picture) => Promise<ImageBitmap>;

/** `engines`: the one chosen, then what to use if it can't start. */
export function page(engines: MakeRenderer[]) {
  const el = $('map');
  let scene: Scene | null = null, frames: Frames | null = null, basemap: Basemap | null = null, token: Stage['token'] = null, renderer: Renderer | null = null, theme: Theme = 'light', picked: string | null = null, waiting = false, starting = 0, block: Block | null = null, missing = '', where: Spot | null = null, usual = 1, pictures: Pictures | null = null;
  const hung = new Map<string, Promise<HTMLCanvasElement>>();
  const time = new Timeline({ every: (fn, ms) => window.setInterval(fn, ms), stop: (h) => window.clearInterval(h) });
  const over = overlay($('over'), $('legend'), () => pick(null)), floor = ground($('over')), track = scrubber(time, () => ({ scene, theme }));
  const chosen = () => scene?.things.find((x) => keyOf(x) === picked);
  const place = () => {
    const any = renderer?.locate.bind(renderer) ?? null, locate = renderer?.deep ? any : null, t = chosen(), at = t?.at ?? null, own = t?.wall && locate ? null : where;
    // A line's popup belongs where it was clicked: its own place may be far out of view.
    over.place((k) => (own && any && k === picked ? within(any(own)) : renderer?.screen(k) ?? null), !locate || !at || at.z >= 0 ? 'over' : t?.wall ? 'under' : 'beside'); floor.place(block, locate, t?.wall ? null : at);
  };

  const draw = () => {
    if (!scene || !frames) return;
    $('stats').textContent = windowStats(scene, time);
    if (!renderer) return;
    const marks = frames.at(time);
    renderer.draw(marks); over.marks(marks); say(); place();
  };
  /** Said again each frame: its figures are for the window. It closes when its mark leaves the window. */
  const say = () => { const t = chosen(); if (!t || !shown(t, time)) picked = null; over.popup(picked, picked && t ? popup(scene!, t, time) : null); };
  const within = (p: { x: number; y: number } | null) => (p && p.x >= 0 && p.y >= 0 && p.x <= el.clientWidth && p.y <= el.clientHeight ? p : null);
  const pick = (key: string | null, at?: Spot) => { picked = key; const k = chosen()?.kind; where = (k === 'line' || k === 'section' || k === 'area') && at ? at : null; say(); place(); };
  time.onChange(draw);

  // A host may show the frame only after this runs. Fitting to no size breaks a map for good, so wait for one.
  const fit = () => { if (!renderer || !scene?.bounds || !waiting || !el.clientWidth || !el.clientHeight) return; waiting = false; if (block) renderer.fit(block.box, 44); else renderer.fit(scene.bounds, 30); place(); };
  $('home').addEventListener('click', () => { waiting = true; fit(); }); // the way back from a view with nothing in it
  // Depth is drawn deeper than life where sections need it. This shows it as it is, and back.
  const real = document.createElement('button'); real.id = 'real'; real.hidden = true; $('home').after(real);
  real.addEventListener('click', () => {
    if (!scene || !renderer) return;
    scene = deepened(scene, scene.deeper > 1 ? 1 : usual); frames = new Frames(scene); depths(); draw(); waiting = true; fit();
  });
  const depths = () => {
    const r = renderer!; block = r.deep && r.block ? blockOf(scene!) : null; r.block?.(block);
    over.legend(scene!, r.symbols, r.deep, block, r.deep || r.background === 'own' /* that map's credits may not be covered */);
    real.hidden = !r.deep || usual === 1; real.textContent = scene!.deeper > 1 ? 'True depth' : `Depth ×${usual}`;
  };
  /** Cut to its plot, so an engine only has to hang it. */
  const picture = (p: Picture) => {
    const key = `${p.doc_id}/${p.figure}`; let had = hung.get(key); if (had) return had;
    had = (pictures ? pictures(p) : Promise.reject(new Error('no pictures here'))).then((img) => {
      const c = document.createElement('canvas'), x = p.plot.x0 * img.width, y = p.plot.y0 * img.height, w = (p.plot.x1 - p.plot.x0) * img.width, h = (p.plot.y1 - p.plot.y0) * img.height;
      c.width = Math.round(w); c.height = Math.round(h); c.getContext('2d')!.drawImage(img, x, y, w, h, 0, 0, c.width, c.height); return c;
    });
    hung.set(key, had); had.catch(() => hung.delete(key)); return had;
  };
  new ResizeObserver(() => { renderer?.resize(); fit(); place(); }).observe(el);

  async function start() {
    const mine = ++starting; renderer?.destroy(); renderer = null; el.replaceChildren();
    for (const make of engines) {
      const r = make(); let on = true;
      const stage: Stage = { el, theme, basemap, token, picture, onPick: (k: string | null, at?: Spot) => { if (on && renderer === r) pick(k, at); }, onMove: () => { if (renderer === r) place(); }, onProblem: (m: string) => console.warn(`${r.engine}: ${m}`) };
      try { await r.mount(stage); } catch (err) { on = false; console.warn(`${r.engine} can't draw here: ${(err as Error).message}`); try { r.destroy(); } catch { /* it never started */ } el.replaceChildren(); continue; }
      if (mine !== starting) { r.destroy(); return; }
      $('nomap').textContent = r.background === 'own' ? '' : missing;
      renderer = r; document.body.dataset.engine = r.engine; depths(); waiting = true; fit(); draw(); return;
    }
    $('nomap').textContent = 'This browser can\'t draw the map.';
  }
  return {
    async show(s: Scene, b: Basemap | null, t: Stage['token'] = null, without = 'This server has no Azure Maps access configured, so there is no background map.', p: Pictures | null = null) {
      pictures = p; hung.clear(); usual = s.deeper; where = null;
      scene = s; frames = new Frames(s); basemap = b; token = t; picked = null;
      document.body.classList.toggle('subsurface', s.about === 'subsurface');
      $('title').textContent = s.title; $('subtitle').textContent = s.subtitle; $('sources').textContent = s.notes.join(' · ');
      missing = b ? '' : without; $('home').hidden = !s.bounds;
      time.load(s.period, s.window); track.draw();
      await start();
    },
    say(text: string) { $('title').textContent = text; },
    theme(t: Theme) {
      theme = t; const root = document.documentElement; root.dataset.theme = t;
      for (const [tone, colour] of Object.entries(TONES[t]) as Array<[Tone, string]>) root.style.setProperty(`--${tone}`, colour);
      root.style.setProperty('--earth-line', EARTH[t].line);
      renderer?.theme(t); track.draw();
    },
    /** For checks: what the page thinks is true. */
    state: () => ({ engine: renderer?.engine ?? null, window: [time.from, time.to], picked, bounds: renderer?.bounds() ?? null, marks: frames?.at(time).map((m) => m.key) ?? [], screen: (k: string) => renderer?.screen(k) ?? null }),
    pick, time,
  };
}
export type Page = ReturnType<typeof page>;
