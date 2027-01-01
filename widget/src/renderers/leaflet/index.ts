/** Leaflet: a flat map on a canvas. No workers and no WebGL, so it runs in every host and every other page falls back to it. */
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './leaflet.css';
import { changes, nearestMark, type Mark } from '../../../../src/map/frame';
import type { Position } from '../../../../src/map/scene';
import { EDGE, ICONS, OPACITY, PLANS, STROKES, TONES, type IconName, type SymbolBook, type Theme } from '../../../../src/map/style';
import type { MakeRenderer, Renderer, Stage } from '../contract';

/**
 * Wells stay circles: at 100 wells an outline icon runs into its neighbours, and below about 12 pixels it can't be read,
 * while a disc still shows how much is injected. Earthquakes are bursts, so the two differ in shape and not only in red and green.
 */
const BOOK: SymbolBook = { well: { shape: 'circle' }, earthquake: { shape: 'icon', icon: 'burst' }, ...PLANS };
const NEAR = { mouse: 3, touch: 14 }; // pixels outside a mark that still pick it
const SHARP = L.Browser.retina ? 2 : 1; // canvas pixels for each screen pixel, as Leaflet's own canvas
const at = (p: Position): L.LatLngTuple => [p.lat, p.lon];
/** Leaflet's own hook for drawing on its canvas. Not in its types; the version is pinned. */
interface Pen { _ctx: CanvasRenderingContext2D; _drawing: boolean }
interface Inside { _point: L.Point; _radius: number; _parts: L.Point[][] }

const leaflet: MakeRenderer = (): Renderer => {
  let map: L.Map, stage: Stage, theme: Theme, tiles: L.GridLayer | null = null, before = new Map<string, Mark>(), zooming = false;
  const canvas = L.canvas({ padding: 0.5 }), drawn = new Map<string, { sign: Sign; under: Array<Ring | Way> }>(), stamps = new Map<string, HTMLCanvasElement>();
  const pen = () => { const c = canvas as unknown as Pen; if (!c._drawing) return null; c._ctx.setLineDash([]); return c._ctx; }; // a ring leaves its dashes set
  const edge = (m: Mark) => (m.focus ? EDGE[theme].focus : EDGE[theme].plain);
  // Clicks are matched to marks below, not by Leaflet, which takes the top mark and not the nearest.
  const still = { renderer: canvas, interactive: false };

  /** An icon drawn once for each look and size, then copied: without a GPU, outlining 500 of them takes 8 ms and copying them takes 1. */
  const stamp = (icon: IconName, m: Mark) => {
    const size = Math.round(m.size * 4) / 4, key = `${icon}/${theme}/${m.tone}/${m.focus}/${size}`, had = stamps.get(key); if (had) return had;
    const c = document.createElement('canvas'), g = c.getContext('2d')!, k = size / 12, path = new Path2D(ICONS[icon]), line = Math.max(2.5, 1.5 / k); // never thinner than 1.5 pixels
    c.width = c.height = Math.ceil(2 * (size + 5) * SHARP); g.translate(c.width / 2, c.width / 2); g.scale(k * SHARP, k * SHARP); g.translate(-12, -12); g.lineCap = g.lineJoin = 'round';
    g.strokeStyle = edge(m); g.lineWidth = line + (m.focus ? 5 : 2) / k; g.stroke(path); g.strokeStyle = TONES[theme][m.tone]; g.lineWidth = line; g.stroke(path);
    stamps.set(key, c); return c;
  };

  /** The mark itself. Its radius is the mark's size whatever the shape, so size means the same. */
  class Sign extends L.CircleMarker {
    constructor(public mark: Mark) { super(at(mark.at), { ...still, radius: mark.size, weight: 8 }); } // weight: room around it to repaint
    show(m: Mark) { this.mark = m; this.setRadius(m.size); }
    _updatePath() {
      const g = pen(), { _point: p } = this as unknown as Inside, m = this.mark, s = BOOK[m.kind]; if (!g || !m.size) return;
      if (s.shape !== 'icon') {
        g.beginPath(); g.arc(p.x, p.y, m.size, 0, 2 * Math.PI);
        g.globalAlpha = OPACITY[m.tone]; g.fillStyle = TONES[theme][m.tone]; g.fill();
        g.globalAlpha = 1; g.strokeStyle = edge(m); g.lineWidth = m.focus ? 3 : 1; g.stroke(); return;
      }
      const img = stamp(s.icon, m), w = img.width / SHARP, snap = (v: number) => Math.round((v - w / 2) * SHARP) / SHARP;
      g.globalAlpha = 1; g.drawImage(img, snap(p.x), snap(p.y), w, w);
    }
  }
  /** How far out the place could be, in metres on the ground. Only drawn once it is bigger than the mark. */
  class Ring extends L.Circle {
    constructor(public mark: Mark) { super(at(mark.at), { ...still, radius: mark.at.accuracy_m!, weight: 1.5, dashArray: '4 3', fillOpacity: 0.12 }); }
    _updatePath() {
      if ((this as unknown as Inside)._radius <= this.mark.size) return;
      this.options.color = this.options.fillColor = TONES[theme][this.mark.tone];
      (L.Circle.prototype as unknown as { _updatePath(): void })._updatePath.call(this);
    }
  }
  /** A path seen from above: a well's, a survey line, a section's stretch of one, or an area's edge. A vertical well has none to see. */
  class Way extends L.Polyline {
    constructor(public mark: Mark) { super(mark.path!.map(at), { ...still, weight: 14, smoothFactor: 0, noClip: STROKES[mark.kind].fill > 0 }); }
    _updatePath() {
      const g = pen(), m = this.mark, parts = (this as unknown as Inside)._parts; if (!g || !parts.length) return;
      const end = map.latLngToLayerPoint(at(m.path!.at(-1)!)), look = STROKES[m.kind], w = look.width + (m.focus ? 1 : 0);
      g.lineCap = g.lineJoin = 'round'; g.beginPath();
      for (const part of parts) part.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
      g.strokeStyle = g.fillStyle = TONES[theme][m.tone]; if (look.fill) { g.globalAlpha = look.fill; g.fill(); }
      g.globalAlpha = look.alpha; if (!look.casing) g.lineCap = 'butt'; else { g.strokeStyle = edge(m); g.lineWidth = w + 2; g.stroke(); g.strokeStyle = TONES[theme][m.tone]; }
      g.lineWidth = w; g.stroke(); g.globalAlpha = 1; if (!look.end) return;
      g.beginPath(); g.arc(end.x, end.y, w, 0, 2 * Math.PI); g.fillStyle = TONES[theme][m.tone]; g.fill(); g.strokeStyle = edge(m); g.lineWidth = 1; g.stroke();
    }
  }
  class Tiles extends L.GridLayer {
    createTile(c: L.Coords, done: L.DoneCallback) {
      const el = document.createElement('canvas'), dpr = Math.min(2, window.devicePixelRatio || 1), size = this.getTileSize();
      el.width = size.x * dpr; el.height = size.y * dpr;
      stage.basemap!.tile(c.z, c.x, c.y, theme).then((img) => { el.getContext('2d')!.drawImage(img, 0, 0, el.width, el.height); done(undefined, el); }, (err) => { stage.onProblem(String(err.message ?? err)); done(err, el); });
      return el;
    }
  }

  const put = (m: Mark) => {
    const under = [...(m.at.accuracy_m ? [new Ring(m)] : []), ...(m.path && m.path.length > 1 ? [new Way(m)] : [])], sign = new Sign(m).addTo(map);
    for (const u of under) u.addTo(map).bringToBack();
    drawn.set(m.key, { sign, under });
  };
  const take = (key: string) => { const d = drawn.get(key)!; d.sign.remove(); for (const u of d.under) u.remove(); drawn.delete(key); };
  const hit = (e: L.LeafletMouseEvent): string | null => {
    const how = (e.originalEvent as PointerEvent).pointerType, reach = how === 'touch' || (!how && matchMedia('(pointer: coarse)').matches) ? NEAR.touch : NEAR.mouse;
    return nearestMark(before.values(), (p) => map.latLngToLayerPoint(at(p)), e.layerPoint, reach);
  };
  return {
    engine: 'leaflet', symbols: BOOK, deep: false,
    async mount(s) {
      stage = s; theme = s.theme;
      const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
      map = L.map(s.el, { minZoom: 1, maxZoom: 19, zoomSnap: 0.25, worldCopyJump: true, zoomAnimation: !calm, fadeAnimation: !calm, inertia: !calm });
      map.attributionControl.setPrefix(false);
      if (s.basemap) tiles = new Tiles({ attribution: s.basemap.attribution }).addTo(map);
      map.setView([31.5, -103.5], 7);
      map.on('click', (e) => s.onPick(hit(e), { lon: e.latlng.lng, lat: e.latlng.lat, z: 0 })); map.on('move zoom viewreset', () => s.onMove());
      map.on('mousemove', (e) => { s.el.style.cursor = hit(e) ? 'pointer' : ''; });
      // Leaflet animates a zoom with CSS and doesn't say where things are meanwhile, so for that quarter second nothing is in view.
      map.on('zoomanim', () => { if (!zooming) { zooming = true; s.onMove(); } }); map.on('zoomend', () => { zooming = false; s.onMove(); });
    },
    draw(marks) {
      const c = changes(before, marks), old = before; before = c.next;
      for (const k of c.remove) take(k);
      for (const m of c.change) {
        const was = old.get(m.key)!, d = drawn.get(m.key)!;
        if (was.at !== m.at || was.path !== m.path) { take(m.key); put(m); continue; }
        d.sign.show(m); for (const u of d.under) { u.mark = m; u.redraw(); }
      }
      for (const m of c.add) put(m);
      if (c.add.length) for (const { sign } of drawn.values()) if (sign.mark.focus) sign.bringToFront(); // new earthquakes would cover its edge
    },
    theme(t) { theme = t; tiles?.redraw(); for (const { sign, under } of drawn.values()) for (const l of [sign, ...under]) l.redraw(); },
    fit(b, padding) { map.fitBounds([[b[1], b[0]], [b[3], b[2]]], { padding: [padding, padding], animate: false }); },
    bounds() { const b = map.getBounds(); return [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]; },
    screen(k) { const m = before.get(k); if (!m || zooming) return null; const p = map.latLngToContainerPoint(at(m.at)), s = map.getSize(); return p.x < 0 || p.y < 0 || p.x > s.x || p.y > s.y ? null : { x: p.x, y: p.y }; },
    locate(p) { if (zooming) return null; const q = map.latLngToContainerPoint([p.lat, p.lon]); return { x: q.x, y: q.y }; },
    resize() { map.invalidateSize(); },
    destroy() { map.remove(); stage.el.style.cursor = ''; drawn.clear(); stamps.clear(); before.clear(); },
  };
};
export default leaflet;
