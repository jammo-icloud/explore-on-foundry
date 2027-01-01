/**
 * Mapbox GL: a WebGL map over Mapbox's own background. It needs a Mapbox token, WebGL 2 and web workers; without
 * any one of them `mount` rejects and the page uses Leaflet.
 *
 * - The shared background (Azure Maps) is never drawn here: its terms don't allow it on another company's map.
 * - It opens flat with north up. The right mouse button, or two fingers, tilt and turn it; the compass puts it back.
 *   No terrain: it would lift marks off the places the page thinks they are, for land that is mostly flat.
 * - Mapbox's logo, attribution and usage reports stay as they are. Its terms ask for all three.
 */
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import { changes, type Mark } from '../../../../src/map/frame';
import { EDGE, ICONS, TONES, type IconName, type Theme, type Tone } from '../../../../src/map/style';
import type { MakeRenderer, Renderer, Stage } from '../contract';
import { BOOK, boxOf, feature, imageOf, layers, MARKS, nearest, ringed, under, UNDER } from './layers';
import { inTime, workersRun } from './start';

const STYLES: Record<Theme, string> = { light: 'mapbox://styles/mapbox/streets-v12', dark: 'mapbox://styles/mapbox/dark-v11' };
/** If Mapbox's style can't be had after the map has started, the marks still show, over the page's own colour. */
const BARE: mapboxgl.StyleSpecification = { version: 8, sources: {}, layers: [] };
const NEAR = { mouse: 3, touch: 14 }; // pixels outside a mark that still pick it
/** Addresses in Mapbox's errors carry the token. */
const plain = (e: unknown) => String((e as Error)?.message ?? e).replace(/access_token=[^&\s"']+/g, 'access_token=…');

const mapbox: MakeRenderer = (): Renderer => {
  let map: mapboxgl.Map | undefined, stage: Stage, theme: Theme, wanted: Theme, before = new Map<string, Mark>(), styled = false, dressed = false, bare = false, gone = false, renewing = false;
  const features = new Map<string, GeoJSON.Feature>(), rings = new Set<string>();
  const source = (id: string) => map!.getSource(id) as mapboxgl.GeoJSONSource | undefined;
  const all = (f: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: 'FeatureCollection', features: f });

  /** An icon at the size it is drawn, in its colour over an edge, as Leaflet draws it. */
  const addIcon = (id: string) => {
    const [, icon, tone, focus, px] = id.split('/') as [string, IconName, Tone, string, string], size = Number(px), sharp = Math.min(3, Math.max(2, Math.ceil(devicePixelRatio || 1)));
    const c = document.createElement('canvas'), g = c.getContext('2d')!, k = size / 12, path = new Path2D(ICONS[icon]), line = Math.max(2.5, 1.5 / k), on = focus === '1'; // never thinner than 1.5 pixels
    c.width = c.height = Math.ceil(2 * (size + 5) * sharp); g.translate(c.width / 2, c.width / 2); g.scale(k * sharp, k * sharp); g.translate(-12, -12); g.lineCap = g.lineJoin = 'round';
    g.strokeStyle = on ? EDGE[theme].focus : EDGE[theme].plain; g.lineWidth = line + (on ? 5 : 2) / k; g.stroke(path); g.strokeStyle = TONES[theme][tone]; g.lineWidth = line; g.stroke(path);
    map!.addImage(id, g.getImageData(0, 0, c.width, c.width), { pixelRatio: sharp });
  };
  /** What each source holds now. The icons its marks need are added on the way. */
  const marksNow = () => {
    for (const m of before.values()) { const id = imageOf(m); if (id && !map!.hasImage(id)) addIcon(id); }
    return all([...features.values()]);
  };
  const underNow = () => {
    const z = map!.getZoom(); rings.clear();
    for (const [k, m] of before) if (ringed(m, z)) rings.add(k);
    return all([...before.values()].flatMap((m) => under(m, z)));
  };
  const paintMarks = () => source(MARKS)!.setData(marksNow()), paintUnder = () => source(UNDER)!.setData(underNow());
  /**
   * Adds our sources and layers, with what they hold now. Changing style drops them, so this runs for each style.
   * Never before the first draw: a source that starts empty can stay empty when its first marks follow at once.
   */
  const dress = () => {
    map!.addSource(UNDER, { type: 'geojson', data: underNow() }); map!.addSource(MARKS, { type: 'geojson', data: marksNow() });
    for (const l of layers(theme)) map!.addLayer(l);
    dressed = true;
  };
  /** The core keeps the token fresh; Mapbox reads this one for each request. True when it changed. */
  const freshen = async () => { const t = await stage.token!(); const changed = t !== mapboxgl.accessToken; if (!gone) mapboxgl.accessToken = t; return changed; };
  const trouble = (e: unknown) => {
    const status = (e as { status?: number } | undefined)?.status;
    if ((status === 401 || status === 403) && !renewing) {
      // The token ran out while the page was idle. Get another, and ask again for what was refused.
      renewing = true;
      void freshen().then((changed) => { if (!changed || gone || !map) return; for (const id of Object.keys(map.getStyle()?.sources ?? {})) if (id !== MARKS && id !== UNDER) (map.getSource(id) as { reload?(): void } | undefined)?.reload?.(); }, () => {}).finally(() => { renewing = false; });
    }
    stage.onProblem(plain(e));
    if (!styled && !bare) { bare = true; map!.setStyle(BARE); }
  };
  const place = (m: Mark) => { const c = map!.getCenter().lng; return map!.project([nearest(m.at.lon, c), m.at.lat]); };
  /** The mark under a point, or the nearest one within reach, as on the other maps. */
  const hit = (e: mapboxgl.MapMouseEvent): string | null => {
    const how = (e.originalEvent as PointerEvent).pointerType, reach = how === 'touch' || (!how && matchMedia('(pointer: coarse)').matches) ? NEAR.touch : NEAR.mouse;
    let best: string | null = null, gap = reach, off = Infinity;
    for (const [k, m] of before) {
      const p = place(m), d = Math.hypot(p.x - e.point.x, p.y - e.point.y), g = Math.max(0, d - m.size);
      if (g < gap || (g === gap && d < off)) { best = k; gap = g; off = d; }
    }
    return best;
  };

  return {
    engine: 'mapbox', symbols: BOOK, deep: false, background: 'own',
    async mount(s) {
      stage = s; theme = wanted = s.theme;
      if (!s.token) throw new Error('no Mapbox token is set up');
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) throw new Error('this browser has no WebGL 2');
      gl.getExtension('WEBGL_lose_context')?.loseContext(); // a browser allows only a few at once
      await workersRun(2000);
      await inTime(freshen(), 8000, 'the Mapbox token');
      if (!mapboxgl.accessToken) throw new Error('no Mapbox token was given');
      map = new mapboxgl.Map({
        container: s.el, style: STYLES[theme], center: [-103.5, 31.5], zoom: 6, minZoom: 0.5, maxZoom: 19, maxPitch: 60, projection: 'mercator',
        logoPosition: 'top-left',
      });
      const m = map;
      await inTime(new Promise<void>((yes, no) => { m.once('style.load', () => yes()); m.once('error', (e) => no(new Error(plain(e.error)))); }), 10_000, 'Mapbox\'s map style');
      m.addControl(new mapboxgl.NavigationControl({ visualizePitch: true }), 'top-left'); // under the logo; "Show all" is top right
      m.on('error', (e) => trouble(e.error)); m.on('style.load', () => { styled = true; dress(); });
      m.on('move', () => { if (dressed && [...before].some(([k, x]) => ringed(x, m.getZoom()) !== rings.has(k))) paintUnder(); s.onMove(); });
      m.on('movestart', () => void freshen().catch(() => {}));
      m.on('click', (e) => s.onPick(hit(e))); m.on('mousemove', (e) => { m.getCanvas().style.cursor = hit(e) ? 'pointer' : ''; });
      styled = true;
    },
    draw(marks) {
      const c = changes(before, marks); before = c.next;
      for (const k of c.remove) features.delete(k);
      for (const m of [...c.change, ...c.add]) features.set(m.key, feature(m));
      if (!dressed && styled) { dress(); return; }
      if (!dressed || !(c.add.length || c.change.length || c.remove.length)) return;
      paintMarks(); if ([...before].some(([k, m]) => m.path || ringed(m, map!.getZoom()) !== rings.has(k)) || c.remove.length) paintUnder();
    },
    theme(t) {
      if (t === wanted) return;
      wanted = t;
      void freshen().catch(() => {}).then(() => { if (gone || wanted !== t || theme === t) return; theme = t; styled = dressed = bare = false; map!.setStyle(STYLES[t], { diff: false } as Parameters<mapboxgl.Map['setStyle']>[1]); });
    },
    fit(b, padding) { map!.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding, animate: false, pitch: 0, bearing: 0, retainPadding: false }); /* kept, it would shrink getBounds() */ },
    bounds() { const b = map?.getBounds(); return b ? boxOf(b) : null; },
    screen(k) { const m = before.get(k); if (!m || !map) return null; const p = place(m), el = map.getContainer(); return p.x < 0 || p.y < 0 || p.x > el.clientWidth || p.y > el.clientHeight ? null : { x: p.x, y: p.y }; },
    resize() { map?.resize(); },
    destroy() { gone = true; dressed = false; map?.remove(); map = undefined; before.clear(); features.clear(); },
  };
};
export default mapbox;
