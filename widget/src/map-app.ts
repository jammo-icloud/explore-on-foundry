/**
 * The Explore map widget (MCP Apps view).
 *
 * The host passes show_map's result; its structuredContent is a MapView (src/lib/map.ts):
 * locations, the box around them, the time span, a starting window, monthly injection
 * series and an Azure Maps SAS token. This draws it with Leaflet over Azure Maps raster
 * tiles and adds a timeline: drag the window to scrub, drag an edge to resize it, or press play.
 *
 * No web workers, on purpose. MCP Apps hosts run widgets under a strict CSP with no
 * worker-src, so the Azure Maps web SDK (MapLibre, which starts blob: workers) can't draw
 * there: VS Code refuses its workers and the map stays black. Leaflet draws on a canvas
 * in the page. Tiles are fetched with the SAS token in a header and drawn to canvas, so
 * they need only connect-src for atlas.microsoft.com, which the resource's CSP declares.
 *
 * Earthquakes outside the window are hidden on the map. Each well's bubble is sized by
 * its injection in the window.
 */

import { App } from '@modelcontextprotocol/ext-apps';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

interface Loc { id: string; kind: 'well' | 'earthquake'; label: string; geometry: { type: 'Point'; coordinates: [number, number] }; time?: string; properties: Record<string, any> }
interface Series { id: string; entity_id: string; unit: string; points: { t: string; v: number }[] }
interface MapView {
  kind: 'explore.map_view'; about?: 'subsurface'; title: string; bbox: [number, number, number, number] | null;
  time_extent: [string, string]; window: [string, string]; focus: string | null;
  query: { months: number; min_magnitude: number; radius_km: number };
  features: Loc[]; series: Series[];
  summary: { wells: number; injecting: number; earthquakes: number; earthquakes_matching: number; drawn_from_magnitude: number | null };
  maps: { auth: 'sas'; token: string; expires_at: string } | null; sources: string[];
}

const $ = (id: string) => document.getElementById(id)!;
const DAY = 86_400_000;
const MIN_WINDOW = 7 * DAY;
const fmt = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const fmtDay = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit', timeZone: 'UTC' });
const fmtMonth = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });

let view: MapView | null = null;
let map: L.Map | null = null;
let resizer: ResizeObserver | null = null;
let tiles: AzureMapsTiles | null = null;
let quakeGroup: L.LayerGroup | null = null;
const wellMarkers: { marker: L.CircleMarker; loc: Loc }[] = [];
const quakeMarkers: { marker: L.CircleMarker; loc: Loc; t: number }[] = [];
let t0 = 0, t1 = 1;           // time extent, ms
let w0 = 0, w1 = 1;            // window, ms
let playing: number | null = null;
const seriesById = new Map<string, Series>();

// ---------- theme ----------
const isDark = () => document.documentElement.dataset.theme === 'dark';
function applyTheme(theme?: string) {
  document.documentElement.dataset.theme = theme === 'dark' ? 'dark' : 'light';
  tiles?.setTileset(tilesetFor());
  styleMarkers();
  drawTrack();
}

// ---------- the window ----------
function setWindow(a: number, b: number, from: 'drag' | 'init' | 'play' = 'drag') {
  const span = Math.max(b - a, MIN_WINDOW);
  a = Math.max(t0, Math.min(a, t1 - span));
  w0 = a; w1 = Math.min(t1, a + span);
  const track = $('track').getBoundingClientRect();
  const px = (ms: number) => ((ms - t0) / (t1 - t0)) * track.width;
  const win = $('win');
  win.style.left = `${px(w0)}px`;
  win.style.width = `${Math.max(px(w1) - px(w0), 6)}px`;
  win.setAttribute('aria-valuetext', `${fmt(w0)} to ${fmt(w1)}`);
  $('winlabel').textContent = `${fmtDay(w0)} – ${fmtDay(w1)} · ${Math.round((w1 - w0) / DAY)} days`;
  if (from !== 'play' && playing !== null) stop();
  applyWindow();
}

function inWindow(l: Loc) { const t = Date.parse(l.time!); return t >= w0 && t <= w1; }

/** Mean daily injection over the months the window touches. */
function windowRate(s: Series | undefined): number | null {
  if (!s) return null;
  const pts = s.points.filter((p) => { const a = Date.parse(p.t + 'T00:00:00Z'); const b = a + 31 * DAY; return b > w0 && a < w1; });
  if (!pts.length) return 0;
  return pts.reduce((sum, p) => sum + p.v, 0) / pts.length / 30.4;
}

function applyWindow() {
  if (!view) return;
  const quakes = view.features.filter((f) => f.kind === 'earthquake' && inWindow(f));
  const largest = quakes.reduce<Loc | null>((m, q) => (!m || (q.properties.magnitude ?? -9) > (m.properties.magnitude ?? -9) ? q : m), null);
  const from = view.summary.drawn_from_magnitude;
  $('stats').textContent = `${quakes.length} earthquake${quakes.length === 1 ? '' : 's'}${from == null ? '' : ` ≥ M${from}`} in window` + (largest ? ` · largest ${largest.label.split(' ')[0]} on ${largest.time!.slice(0, 10)}` : '');
  if (!map || !quakeGroup) return;
  for (const q of quakeMarkers) {
    const show = q.t >= w0 && q.t <= w1;
    if (show && !quakeGroup.hasLayer(q.marker)) quakeGroup.addLayer(q.marker);
    else if (!show && quakeGroup.hasLayer(q.marker)) quakeGroup.removeLayer(q.marker);
  }
  for (const w of wellMarkers) w.marker.setRadius(view.about === 'subsurface' ? 6 : wellRadius(wellRate(w.loc)));
}

/** A well's mean daily injection in the window, or its current rate when it has no series. */
function wellRate(l: Loc): number {
  return windowRate(seriesById.get(l.id)) ?? l.properties.rate_bbl_per_day ?? 0;
}

// ---------- the track: earthquake counts per week, and the focus well's injection ----------
function drawTrack() {
  const c = $('hist') as HTMLCanvasElement;
  const r = c.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr);
  const g = c.getContext('2d')!;
  g.scale(dpr, dpr);
  g.clearRect(0, 0, r.width, r.height);
  if (!view) return;
  const css = getComputedStyle(document.documentElement);
  const x = (ms: number) => ((ms - t0) / (t1 - t0)) * r.width;
  // Weekly earthquake counts, as bars.
  const weeks = Math.max(1, Math.ceil((t1 - t0) / (7 * DAY)));
  const counts = new Array(weeks).fill(0);
  for (const f of view.features) if (f.kind === 'earthquake') counts[Math.min(weeks - 1, Math.floor((Date.parse(f.time!) - t0) / (7 * DAY)))]++;
  const maxC = Math.max(1, ...counts);
  g.fillStyle = css.getPropertyValue('--quake');
  g.globalAlpha = 0.75;
  const bw = r.width / weeks;
  counts.forEach((n, i) => { if (n) { const h = (n / maxC) * (r.height - 10); g.fillRect(i * bw + 1, r.height - h, Math.max(bw - 2, 1), h); } });
  g.globalAlpha = 1;
  // The focus well's (or nearest well's) monthly injection, as a line.
  const s = view.series[0];
  if (s && s.points.length > 1) {
    const maxV = Math.max(1, ...s.points.map((p) => p.v));
    g.strokeStyle = css.getPropertyValue('--well'); g.lineWidth = 2; g.beginPath();
    s.points.forEach((p, i) => {
      const px = x(Date.parse(p.t + 'T00:00:00Z') + 15 * DAY), py = r.height - 4 - (p.v / maxV) * (r.height - 14);
      if (i) g.lineTo(px, py); else g.moveTo(px, py);
    });
    g.stroke();
    g.fillStyle = css.getPropertyValue('--muted'); g.font = '11px sans-serif';
    g.fillText(`${s.entity_id} injection (${s.unit})`, 4, 11);
  }
}

// ---------- dragging and playing ----------
function wireTrack() {
  const track = $('track'), win = $('win');
  let mode: 'move' | 'l' | 'r' | null = null, startX = 0, a0 = 0, b0 = 0;
  const msPerPx = () => (t1 - t0) / track.getBoundingClientRect().width;
  win.addEventListener('pointerdown', (e) => {
    const t = e.target as HTMLElement;
    mode = t.classList.contains('l') ? 'l' : t.classList.contains('r') ? 'r' : 'move';
    startX = e.clientX; a0 = w0; b0 = w1; win.setPointerCapture(e.pointerId); e.preventDefault();
  });
  win.addEventListener('pointermove', (e) => {
    if (!mode) return;
    const d = (e.clientX - startX) * msPerPx();
    if (mode === 'move') setWindow(a0 + d, b0 + d);
    else if (mode === 'l') setWindow(Math.min(a0 + d, b0 - MIN_WINDOW), b0);
    else setWindow(a0, Math.max(b0 + d, a0 + MIN_WINDOW));
  });
  win.addEventListener('pointerup', () => { mode = null; });
  // Click on the track outside the window: centre the window there.
  track.addEventListener('pointerdown', (e) => {
    if (e.target !== track && e.target !== $('hist')) return;
    const at = t0 + (e.clientX - track.getBoundingClientRect().left) * msPerPx();
    setWindow(at - (w1 - w0) / 2, at + (w1 - w0) / 2);
  });
  // Keyboard: arrows move a week, shift+arrows resize.
  win.addEventListener('keydown', (e) => {
    const step = 7 * DAY * (e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0);
    if (!step) return;
    e.preventDefault();
    if (e.shiftKey) setWindow(w0, w1 + step); else setWindow(w0 + step, w1 + step);
  });
  document.querySelectorAll<HTMLButtonElement>('button[data-span]').forEach((b) => b.addEventListener('click', () => {
    const months = Number(b.dataset.span);
    if (!months) setWindow(t0, t1); else setWindow(t1 - months * 30.4 * DAY, t1);
  }));
  $('play').addEventListener('click', () => (playing === null ? play() : stop()));
  new ResizeObserver(() => { setWindow(w0, w1, 'init'); drawTrack(); }).observe(track);
}

function play() {
  const span = w1 - w0;
  if (w1 >= t1) setWindow(t0, t0 + span, 'play');
  $('play').textContent = '❚❚'; $('play').setAttribute('aria-pressed', 'true');
  playing = window.setInterval(() => {
    if (w1 >= t1) { stop(); return; }
    setWindow(w0 + 7 * DAY, w0 + 7 * DAY + span, 'play');
  }, 350);
}
function stop() {
  if (playing !== null) window.clearInterval(playing);
  playing = null; $('play').textContent = '▶'; $('play').setAttribute('aria-pressed', 'false');
}

// ---------- the map ----------

// Azure Maps raster tiles, fetched with the SAS token in a header and drawn to a canvas.
// fetch needs only connect-src (atlas.microsoft.com, declared in the resource's CSP);
// createImageBitmap decodes without a blob: URL or img-src; nothing runs in a worker.
const TILE_URL = 'https://atlas.microsoft.com/map/tile?api-version=2024-04-01';
const tilesetFor = () => (isDark() ? 'microsoft.base.darkgrey' : 'microsoft.base.road');

class AzureMapsTiles extends L.GridLayer {
  constructor(private token: string, private tileset: string) {
    const year = new Date().getUTCFullYear();
    super({ attribution: `© ${year} Microsoft Corporation, © ${year} TomTom`, maxZoom: 19, minZoom: 1 });
  }
  setTileset(tileset: string) {
    if (tileset === this.tileset) return;
    this.tileset = tileset;
    this.redraw();
  }
  createTile(coords: L.Coords, done: L.DoneCallback): HTMLElement {
    const size = this.getTileSize();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const canvas = document.createElement('canvas');
    canvas.width = size.x * dpr; canvas.height = size.y * dpr;
    const url = `${TILE_URL}&tilesetId=${this.tileset}&zoom=${coords.z}&x=${coords.x}&y=${coords.y}&tileSize=${dpr > 1 ? 512 : 256}&language=en-US`;
    fetch(url, { headers: { Authorization: `jwt-sas ${this.token}` } })
      .then((r) => { if (!r.ok) throw new Error(`tile ${r.status}`); return r.blob(); })
      .then((b) => createImageBitmap(b))
      .then((img) => { canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height); img.close(); done(undefined, canvas); })
      .catch((err) => done(err as Error, canvas));
    return canvas;
  }
}

/** Piecewise-linear interpolation over [x, y] stops, clamped at both ends. */
function interpolate(x: number, stops: [number, number][]): number {
  if (x <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    const [x0, y0] = stops[i - 1], [x1, y1] = stops[i];
    if (x <= x1) return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
  }
  return stops[stops.length - 1][1];
}
const wellRadius = (rate: number) => interpolate(rate, [[0, 3], [5000, 7], [20000, 13], [40000, 18]]);
const quakeRadius = (mag: number) => interpolate(mag, [[1, 3], [3, 8], [5, 18]]);
const cssVar = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/** Colours follow the theme, so they are set again when it changes. */
function styleMarkers() {
  const well = cssVar('--well'), quake = cssVar('--quake');
  for (const w of wellMarkers) {
    const focus = w.loc.id === view?.focus;
    w.marker.setStyle({
      fillColor: view?.about === 'subsurface' || w.loc.properties.status === 'injecting' ? well : '#999999', fillOpacity: 0.55,
      color: focus ? (isDark() ? '#ffffff' : '#000000') : '#ffffff', weight: focus ? 3 : 1, opacity: 1,
    });
  }
  for (const q of quakeMarkers) q.marker.setStyle({ fillColor: quake, fillOpacity: 0.8, color: '#ffffff', weight: 1, opacity: 1 });
}

function popupHtml(l: Loc): string {
  const p = l.properties;
  if (view?.about === 'subsurface') {
    // Names come from the files, so they are text here, never markup.
    const d = document.createElement('div');
    d.style.cssText = 'font:12px sans-serif;color:#1d232b';
    const name = d.appendChild(document.createElement('b')); name.textContent = l.label;
    d.append(document.createElement('br'), `${l.geometry.coordinates[1].toFixed(5)}, ${l.geometry.coordinates[0].toFixed(5)} (from ${p.source_crs})`, document.createElement('br'), `${p.location_status}: ${p.basis}`);
    return d.outerHTML;
  }
  const body = l.kind === 'well'
    ? `<b>${l.id}</b><br>${p.status}, ${p.rate_bbl_per_day} bbl/day now<br>${Math.round(wellRate(l))} bbl/day in window`
    : `<b>${l.label}</b><br>${new Date(l.time!).toISOString().slice(0, 16).replace('T', ' ')} UTC<br>depth ${p.depth_km ?? '?'} km`;
  return `<div style="font:12px sans-serif;color:#1d232b">${body}</div>`;
}

function drawMap(v: MapView) {
  const el = $('map');
  map?.remove();
  map = null; tiles = null; quakeGroup = null;
  wellMarkers.length = 0; quakeMarkers.length = 0;

  map = L.map(el, { preferCanvas: true, zoomSnap: 0.25, worldCopyJump: true });
  map.attributionControl.setPrefix(false);
  if (v.maps) {
    tiles = new AzureMapsTiles(v.maps.token, tilesetFor());
    tiles.on('tileerror', (e: any) => console.warn('Azure Maps tile failed', e?.error?.message ?? e));
    tiles.addTo(map);
  } else {
    Object.assign($('nomap').style, { display: 'flex' });
    $('nomap').textContent = 'This server has no Azure Maps access configured, so there is no background map.';
  }

  const renderer = L.canvas({ padding: 0.5 });
  const wellGroup = L.layerGroup().addTo(map);
  quakeGroup = L.layerGroup().addTo(map);
  for (const f of v.features) {
    const [lng, lat] = f.geometry.coordinates;
    if (f.kind === 'well') {
      const marker = L.circleMarker([lat, lng], { renderer, radius: v.about === 'subsurface' ? 6 : wellRadius(f.properties.rate_bbl_per_day ?? 0) }).addTo(wellGroup);
      marker.on('click', () => marker.bindPopup(popupHtml(f), { closeButton: false }).openPopup());
      if (f.id === v.focus) marker.bindTooltip(f.label, { permanent: true, direction: 'top', offset: [0, -8] });
      wellMarkers.push({ marker, loc: f });
    } else {
      const marker = L.circleMarker([lat, lng], { renderer, radius: quakeRadius(f.properties.magnitude ?? 1) });
      marker.on('click', () => marker.bindPopup(popupHtml(f), { closeButton: false }).openPopup());
      quakeMarkers.push({ marker, loc: f, t: Date.parse(f.time!) });
    }
  }
  styleMarkers();

  const bounds = v.bbox
    ? L.latLngBounds([v.bbox[1], v.bbox[0]], [v.bbox[3], v.bbox[2]])
    : L.latLngBounds(v.features.map((f) => [f.geometry.coordinates[1], f.geometry.coordinates[0]] as [number, number]));
  const fit = () => { if (bounds.isValid()) map!.fitBounds(bounds, { padding: [30, 30], animate: false }); else map!.setView([31.5, -103.5], 7); };
  // A host may show the frame only after this runs. Fitting to no size breaks the map for good, so wait for one.
  let fitted = false;
  const fitOnce = () => { if (!fitted && el.clientWidth > 0 && el.clientHeight > 0) { fitted = true; fit(); } };
  fitOnce();
  resizer?.disconnect();
  resizer = new ResizeObserver(() => {
    map?.invalidateSize();
    fitOnce();
  });
  resizer.observe(el);
}

function render(v: MapView) {
  view = v;
  seriesById.clear();
  for (const s of v.series) seriesById.set(s.entity_id, s);
  $('title').textContent = v.title;
  // Some were left out: say from which size the map is complete, wherever it counts earthquakes.
  const from = v.summary.drawn_from_magnitude;
  document.body.classList.toggle('subsurface', v.about === 'subsurface');
  $('subtitle').textContent = v.about === 'subsurface' ? `${v.summary.wells} wells with an established location` : `${v.summary.wells} wells (${v.summary.injecting} injecting) · ${v.summary.drawn_from_magnitude == null ? v.summary.earthquakes : `largest ${v.summary.earthquakes} of ${v.summary.earthquakes_matching}`} earthquakes ≥ M${v.query.min_magnitude} within ${v.query.radius_km} km · ${fmtMonth(Date.parse(v.time_extent[0]))} to ${fmtMonth(Date.parse(v.time_extent[1]))}`;
  $('sources').textContent = [...(from == null ? [] : [`Too many earthquakes to draw: M${from} and up are shown, smaller ones are left out`]), ...v.sources].join(' · ');
  t0 = Date.parse(v.time_extent[0]); t1 = Date.parse(v.time_extent[1]);
  $('t0').textContent = fmtMonth(t0); $('t1').textContent = fmtMonth(t1); $('tmid').textContent = fmtMonth((t0 + t1) / 2);
  drawMap(v);
  setWindow(Date.parse(v.window[0]), Date.parse(v.window[1]), 'init');
  drawTrack();
}

// ---------- MCP Apps ----------
const app = new App({ name: 'Explore map', version: '0.1.0' }, {}, { autoResize: true });
let toolArgs: Record<string, unknown> | null = null;
app.ontoolinput = (params: any) => { toolArgs = params?.arguments ?? null; };
// show_map's own result is a small reference (the model reads it too). The full map comes
// from map_data, an app-only tool, called through the host with the same arguments.
app.ontoolresult = async (result: any) => {
  if (result?.isError) { $('title').textContent = `Map not shown: ${result?.content?.[0]?.text ?? 'error'}`; return; }
  const sc = result?.structuredContent;
  if (sc?.kind === 'explore.map_view') { render(sc as MapView); return; }
  const args = sc?.arguments ?? toolArgs;
  if (!args) { $('title').textContent = 'No map arguments in the result'; return; }
  $('title').textContent = sc?.title ? `${sc.title} (loading…)` : 'Loading the map…';
  try {
    const full: any = await app.callServerTool({ name: 'map_data', arguments: args });
    if (full?.isError || full?.structuredContent?.kind !== 'explore.map_view') throw new Error(full?.content?.[0]?.text ?? 'no map data');
    render(full.structuredContent as MapView);
  } catch (err) {
    $('title').textContent = `Map data not available: ${(err as Error).message}`;
  }
};
app.onhostcontextchanged = (ctx: any) => { if (ctx?.theme) applyTheme(ctx.theme); };
wireTrack();
(async () => {
  await app.connect();
  applyTheme(app.getHostContext()?.theme);
})();

// For our own host page and tests: render a MapView passed directly.
(window as any).renderMapView = render;
