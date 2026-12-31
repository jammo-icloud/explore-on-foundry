/** Leaflet: a flat map on a canvas. No workers and no WebGL, so it runs in every host and every other page falls back to it. */
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { changes, type Mark } from '../../../../src/map/frame';
import { CIRCLES, EDGE, OPACITY, TONES, type Theme } from '../../../../src/map/style';
import type { MakeRenderer, Renderer, Stage } from '../contract';

const leaflet: MakeRenderer = (): Renderer => {
  let map: L.Map, stage: Stage, theme: Theme, tiles: L.GridLayer | null = null, before = new Map<string, Mark>();
  const canvas = L.canvas({ padding: 0.5 }), dots = new Map<string, L.CircleMarker>();
  const wells = L.layerGroup(), quakes = L.layerGroup();
  const group = (m: Mark) => (m.kind === 'well' ? wells : quakes);
  const look = (m: Mark): L.CircleMarkerOptions => ({ radius: m.size, fillColor: TONES[theme][m.tone], fillOpacity: OPACITY[m.tone], color: m.focus ? EDGE[theme].focus : EDGE[theme].plain, weight: m.focus ? 3 : 1, opacity: 1 });

  class Tiles extends L.GridLayer {
    createTile(c: L.Coords, done: L.DoneCallback) {
      const el = document.createElement('canvas'), dpr = Math.min(2, window.devicePixelRatio || 1), size = this.getTileSize();
      el.width = size.x * dpr; el.height = size.y * dpr;
      stage.basemap!.tile(c.z, c.x, c.y, theme).then((img) => { el.getContext('2d')!.drawImage(img, 0, 0, el.width, el.height); done(undefined, el); }, (err) => { stage.onProblem(String(err.message ?? err)); done(err, el); });
      return el;
    }
  }
  return {
    engine: 'leaflet', symbols: CIRCLES,
    async mount(s) {
      stage = s; theme = s.theme;
      map = L.map(s.el, { preferCanvas: true, zoomSnap: 0.25, worldCopyJump: true, closePopupOnClick: false });
      map.attributionControl.setPrefix(false);
      if (s.basemap) tiles = new Tiles({ attribution: s.basemap.attribution, minZoom: 1, maxZoom: 19 }).addTo(map);
      wells.addTo(map); quakes.addTo(map);
      map.setView([31.5, -103.5], 7);
      map.on('click', () => s.onPick(null)); map.on('move zoom viewreset', () => s.onMove());
    },
    draw(marks) {
      const c = changes(before, marks), before0 = before; before = c.next;
      for (const k of c.remove) { group(before0.get(k)!).removeLayer(dots.get(k)!); dots.delete(k); }
      for (const m of c.change) dots.get(m.key)!.setStyle(look(m)).setRadius(m.size);
      for (const m of c.add) {
        const dot = L.circleMarker([m.at.lat, m.at.lon], { renderer: canvas, ...look(m) }).addTo(group(m));
        dot.on('click', (e) => { L.DomEvent.stopPropagation(e); stage.onPick(m.key); });
        dots.set(m.key, dot);
      }
    },
    theme(t) { theme = t; tiles?.redraw(); for (const [k, m] of before) dots.get(k)!.setStyle(look(m)); },
    fit(b, padding) { map.fitBounds([[b[1], b[0]], [b[3], b[2]]], { padding: [padding, padding], animate: false }); },
    bounds() { const b = map.getBounds(); return [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]; },
    screen(k) { const m = before.get(k); if (!m) return null; const p = map.latLngToContainerPoint([m.at.lat, m.at.lon]), s = map.getSize(); return p.x < 0 || p.y < 0 || p.x > s.x || p.y > s.y ? null : { x: p.x, y: p.y }; },
    resize() { map.invalidateSize(); },
    destroy() { map.remove(); dots.clear(); before.clear(); },
  };
};
export default leaflet;
