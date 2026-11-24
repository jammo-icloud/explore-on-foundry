/**
 * The Explore map widget (MCP Apps view).
 *
 * The host passes show_map's result; its structuredContent is a MapView (src/lib/map.ts):
 * locations, the box around them, the time span, a starting window, monthly injection
 * series and an Azure Maps SAS token. This draws it with the Azure Maps web SDK and adds
 * a timeline: drag the window to scrub, drag an edge to resize it, or press play.
 *
 * Earthquakes outside the window are filtered out on the map (a layer filter, so
 * redraws are instant). Each well's bubble is sized by its injection in the window.
 */

import { App } from '@modelcontextprotocol/ext-apps';

declare const atlas: any; // the Azure Maps SDK, loaded from atlas.microsoft.com in index.html

interface Loc { id: string; kind: 'well' | 'earthquake'; label: string; geometry: { type: 'Point'; coordinates: [number, number] }; time?: string; properties: Record<string, any> }
interface Series { id: string; entity_id: string; unit: string; points: { t: string; v: number }[] }
interface MapView {
  kind: 'explore.map_view'; title: string; bbox: [number, number, number, number] | null;
  time_extent: [string, string]; window: [string, string]; focus: string | null;
  query: { months: number; min_magnitude: number; radius_km: number };
  features: Loc[]; series: Series[];
  summary: { wells: number; injecting: number; earthquakes: number };
  maps: { auth: 'sas'; token: string; expires_at: string } | null; sources: string[];
}

const $ = (id: string) => document.getElementById(id)!;
const DAY = 86_400_000;
const MIN_WINDOW = 7 * DAY;
const fmt = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const fmtDay = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit', timeZone: 'UTC' });
const fmtMonth = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });

let view: MapView | null = null;
let map: any = null;
let source: any = null;
let quakeLayer: any = null;
let t0 = 0, t1 = 1;            // time extent, ms
let w0 = 0, w1 = 1;            // window, ms
let playing: number | null = null;
const seriesById = new Map<string, Series>();

// ---------- theme ----------
function applyTheme(theme?: string) {
  document.documentElement.dataset.theme = theme === 'dark' ? 'dark' : 'light';
  map?.setStyle({ style: theme === 'dark' ? 'grayscale_dark' : 'grayscale_light' });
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
  $('stats').textContent = `${quakes.length} earthquake${quakes.length === 1 ? '' : 's'} in window` + (largest ? ` · largest ${largest.label.split(' ')[0]} on ${largest.time!.slice(0, 10)}` : '');
  if (!source) return;
  quakeLayer.setOptions({ filter: ['all', ['==', ['get', 'kind'], 'earthquake'], ['>=', ['get', 't'], w0], ['<=', ['get', 't'], w1]] });
  for (const shape of source.getShapes()) {
    const p = shape.getProperties();
    if (p.kind !== 'well') continue;
    const r = windowRate(seriesById.get(p.id));
    shape.setProperties({ ...p, wrate: r ?? p.rate_bbl_per_day ?? 0 });
  }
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
function drawMap(v: MapView) {
  const el = $('map');
  if (!v.maps || typeof atlas === 'undefined') {
    const why = !v.maps ? 'This server has no Azure Maps access configured, so there are no map tiles.' : 'The Azure Maps SDK could not load (the host may block atlas.microsoft.com).';
    Object.assign($('nomap').style, { display: 'flex' });
    $('nomap').textContent = `${why} The timeline below still works.`;
    return;
  }
  const bounds = v.bbox ?? undefined;
  map = new atlas.Map(el, {
    bounds, padding: 30, style: document.documentElement.dataset.theme === 'dark' ? 'grayscale_dark' : 'grayscale_light',
    showFeedbackLink: false, showLogo: true, language: 'en-US',
    authOptions: { authType: 'sas', sasToken: v.maps.token },
  });
  map.events.add('ready', () => {
    source = new atlas.source.DataSource();
    map.sources.add(source);
    for (const f of v.features) {
      const props: Record<string, unknown> = { ...f.properties, id: f.id, kind: f.kind, label: f.label, focus: f.id === v.focus };
      if (f.time) props.t = Date.parse(f.time);
      source.add(new atlas.data.Feature(new atlas.data.Point(f.geometry.coordinates), props));
    }
    const css = getComputedStyle(document.documentElement);
    const wellLayer = new atlas.layer.BubbleLayer(source, 'wells', {
      filter: ['==', ['get', 'kind'], 'well'],
      color: ['case', ['==', ['get', 'status'], 'injecting'], css.getPropertyValue('--well').trim(), '#999999'],
      radius: ['interpolate', ['linear'], ['coalesce', ['get', 'wrate'], 0], 0, 3, 5000, 7, 20000, 13, 40000, 18],
      opacity: 0.55, strokeColor: ['case', ['get', 'focus'], '#000000', '#ffffff'], strokeWidth: ['case', ['get', 'focus'], 3, 1],
    });
    quakeLayer = new atlas.layer.BubbleLayer(source, 'quakes', {
      color: css.getPropertyValue('--quake').trim(), opacity: 0.8, strokeColor: '#ffffff', strokeWidth: 1,
      radius: ['interpolate', ['linear'], ['coalesce', ['get', 'magnitude'], 1], 1, 3, 3, 8, 5, 18],
    });
    const labels = new atlas.layer.SymbolLayer(source, 'focus-label', {
      filter: ['==', ['get', 'focus'], true], iconOptions: { image: 'none' },
      textOptions: { textField: ['get', 'label'], offset: [0, -1.6], haloColor: '#ffffff', haloWidth: 2 },
    });
    map.layers.add([wellLayer, quakeLayer, labels]);
    const popup = new atlas.Popup({ closeButton: false });
    map.events.add('click', [wellLayer, quakeLayer], (e: any) => {
      const p = e.shapes?.[0]?.getProperties?.() ?? e.shapes?.[0]?.properties;
      if (!p) return;
      const html = p.kind === 'well'
        ? `<b>${p.id}</b><br>${p.status}, ${p.rate_bbl_per_day} bbl/day now<br>${Math.round(p.wrate ?? 0)} bbl/day in window`
        : `<b>${p.label}</b><br>${new Date(p.t).toISOString().slice(0, 16).replace('T', ' ')} UTC<br>depth ${p.depth_km ?? '?'} km`;
      popup.setOptions({ content: `<div style="padding:8px 10px;font:12px sans-serif;color:#1d232b">${html}</div>`, position: e.shapes[0].getCoordinates?.() ?? e.position });
      popup.open(map);
    });
    if (bounds) map.setCamera({ bounds, padding: 30 });
    applyWindow();
  });
}

function render(v: MapView) {
  view = v;
  seriesById.clear();
  for (const s of v.series) seriesById.set(s.entity_id, s);
  $('title').textContent = v.title;
  $('subtitle').textContent = `${v.summary.wells} wells (${v.summary.injecting} injecting) · ${v.summary.earthquakes} earthquakes ≥ M${v.query.min_magnitude} within ${v.query.radius_km} km · ${fmtMonth(Date.parse(v.time_extent[0]))} to ${fmtMonth(Date.parse(v.time_extent[1]))}`;
  $('sources').textContent = v.sources.join(' · ');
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
