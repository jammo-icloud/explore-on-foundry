import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { type Below, buildMapView, type MapView, MAP_WIDGET_URI, subsurfaceMap, summarise, summariseSubsurface } from '../lib/map';
import { mapboxAccess } from '../lib/mapbox-token';
import { mapsAccess } from '../lib/maps-token';
import { InputError } from '../lib/usgs';
import { ENGINES, engineOf } from '../map/engines';
import { actionStore } from '../lib/well-store';
import { READ, type ToolEnv } from './env';
import { libraryOf } from './library';
import { nameKey } from '../core/component';
import { remarks } from '../map/legend';
import type { MapStyle } from '../map/look';
import { sceneOf } from '../map/scene';
import { styleArgs, styleFor } from './styles';

// show_map and the widget that draws it (MCP Apps: a tool whose _meta.ui.resourceUri names a
// ui:// resource of type text/html;profile=mcp-app). A host that supports MCP Apps (Microsoft 365
// Copilot, Claude, VS Code) reads the resource, puts it in a sandboxed frame and hands it this
// tool's result. The model reads only the short text; the widget fetches the full map with map_data.

const chosen = engineOf(process.env.MAP_ENGINE), engine = ENGINES[chosen];
const WIDGET_FILE = join(__dirname, '..', '..', 'widget', engine.file); // dist/src/mcp -> dist/widget
const MIME = 'text/html;profile=mcp-app';

// Each engine's page may connect only to the addresses listed for it (src/map/engines.ts). The page loads no
// scripts, styles or images from anywhere: its engine is bundled in. VS Code refuses workers, so an engine
// that needs them can't start there, and the page falls back to Leaflet.
// The widget's metadata, sent on resources/list AND on resources/read (where MCP Apps hosts,
// Copilot included, read the CSP). The Functions MCP extension sent it on list only.
export const WIDGET_META = { ui: { prefersBorder: true, csp: { connectDomains: engine.connect } } };

const mapArgs = {
  title: z.string().describe('Map title, a few words.').optional(),
  subsurface: z.boolean().describe('True for what the company\'s subsurface files place (wells, survey lines, areas) instead of the disposal wells. Of the other arguments, only title, names, sections and surfaces then count.').optional(),
  names: z.string().describe('With subsurface: show only these wells, survey lines or areas, comma-separated, e.g. "GA-302-03, GA-302-10". Leave out to show all.').optional(),
  sections: z.string().describe('With subsurface: seismic sections from reports to show where they were shot, and hung underground when their depth is known. "all", or evidence_ids of figures from search_subsurface, comma-separated.').optional(),
  surfaces: z.string().describe('With subsurface: surfaces and faults from a 3D model to draw underground. "all", or names or parts of names from search_subsurface, comma-separated, e.g. "seafloor, basement, faults". Ask for the few that matter: each hides part of what is below it.').optional(),
  latitude: z.number().describe('Centre latitude, decimal degrees.').optional(),
  longitude: z.number().describe('Centre longitude, decimal degrees (negative in the western hemisphere).').optional(),
  radius_km: z.number().describe('Radius in km, 1–100. Default 25.').optional(),
  well_ids: z.string().describe('Comma-separated well ids to show, up to 25 (e.g. "SWD-014, SWD-015").').optional(),
  focus_well: z.string().describe('One well to highlight; its injection history is charted. Centres the map if no point is given.').optional(),
  months: z.number().int().describe('How far back, 1–24 months. Default 12.').optional(),
  min_magnitude: z.number().describe('Smallest earthquake magnitude to show. Default 2.').optional(),
  ...styleArgs,
};

const list = (s?: string) => (s ?? '').split(',').map((x) => x.trim()).filter(Boolean);
/** What the files place, cut down to what was asked for. A name or figure that isn't there is said, so nobody takes a gap for an answer. */
async function below(env: ToolEnv, a: { names?: string; sections?: string; surfaces?: string }): Promise<Below> {
  const wanted = list(a.surfaces), every = wanted.some((x) => x.toLowerCase() === 'all');
  const lib = libraryOf(env), p = await lib.places(), names = list(a.names), ids = list(a.sections), all = ids.some((x) => x.toLowerCase() === 'all');
  const want = new Set(names.map(nameKey)), is = (x: { name: string }) => !want.size || want.has(nameKey(x.name)), known = new Set([...p.placed, ...p.unplaced].map((x) => nameKey(x.name)));
  let sections = ids.length ? await lib.sections() : []; const found = new Set(sections.map((s) => s.id));
  sections = sections.filter((s) => (all ? !want.size || s.entities.some(is) : ids.includes(s.id)));
  const layers = wanted.length ? await lib.surfaces() : [], called = (r: { section: string; id: string }, w: string) => r.id === w || (nameKey(w) !== '' && nameKey(r.section).includes(nameKey(w)));
  const surfaces = every ? layers : layers.filter((r) => wanted.some((w) => called(r, w)));
  return {
    placed: p.placed.filter(is), sections, surfaces,
    unplaced: [...p.unplaced.filter(is), ...names.filter((n) => !known.has(nameKey(n))).map((name) => ({ name, reason: 'no file the user can see names it' })), ...(all ? [] : ids.filter((x) => !found.has(x)).map((name) => ({ name, reason: 'it is not a seismic section the user can see' }))), ...(every ? [] : wanted.filter((w) => !layers.some((r) => called(r, w))).map((name) => ({ name, reason: 'no 3D model file the user can see has a surface of that name' })))],
  };
}

/** What the reply adds about the look, and the arguments the page gets: the style written out, not its name. */
function looked(a: Record<string, unknown>, view: MapView, asked: MapStyle | null) {
  const said = remarks(sceneOf(view), engine), { style: _, style_changes: __, ...rest } = a;
  return {
    text: [...(said.length ? [`About its look, to pass on in a line: ${said.join(' ')}`] : []), ...(asked ? [`Style shown, to change or save: ${JSON.stringify(asked)}`] : [])].map((l) => `\n${l}`).join(''),
    args: asked ? { ...rest, style_changes: JSON.stringify(asked) } : a,
  };
}

export function registerMap(server: McpServer, env: ToolEnv): void {
  const failed = (tool: string, err: unknown): CallToolResult => {
    const message = err instanceof InputError ? err.message : `map failed: ${(err as Error).message}`;
    if (!(err instanceof InputError)) env.error(`${tool} failed`, err);
    return { content: [{ type: 'text', text: message }], isError: true };
  };

  server.registerResource('map_widget', MAP_WIDGET_URI, {
    title: 'Wells and earthquakes map',
    description: 'Interactive map for show_map results: locations, the box around them, and a time scrubber with an adjustable window.',
    mimeType: MIME,
    _meta: WIDGET_META,
  }, (uri) => {
    let text: string;
    try {
      text = readFileSync(WIDGET_FILE, 'utf8');
    } catch (err) {
      env.error('map widget missing', err);
      text = '<!doctype html><meta charset="utf-8"><p>Map widget not built. Run npm run build.</p>';
    }
    return { contents: [{ uri: uri.href, mimeType: MIME, text, _meta: WIDGET_META }] };
  });

  // show_map: what the model calls. Its result is small on purpose: Foundry hands a tool's whole
  // result to the model (structuredContent included, seen 2026-11-19), so the map itself (often
  // 100+ KB) would blow the token budget. The widget fetches it with map_data instead.
  server.registerTool('show_map', {
    title: 'Show a map',
    description:
      'Show the user an interactive map of wells and earthquakes, with a time scrubber. Use it whenever an answer is about where or when: ' +
      'wells near a place, earthquakes around a well, how injection changed over time. Give a point and radius, or well ids, or a focus well. ' +
      'For wells, survey lines and areas in the subsurface files (well logs and reports), set subsurface to true; add sections to show where seismic sections from reports run, and surfaces for horizons and faults from a 3D model. ' +
      'style and style_changes set how it looks (colors, gradients, sizes, icons, background, layers, legend), only when the user asks. ' +
      'Returns a short summary for you; the user sees the map. Read-only.',
    inputSchema: mapArgs,
    annotations: READ,
    _meta: { ui: { resourceUri: MAP_WIDGET_URI }, 'openai/outputTemplate': MAP_WIDGET_URI },
  }, async (a) => {
    try {
      const { style, asked } = await styleFor(env, a); // first: a wrong value should be said before any work is done
      if (a.subsurface) {
        const { view, left } = subsurfaceMap(await below(env, a), a.title, null);
        if (!view.bbox) return { content: [{ type: 'text', text: `No map: none of the ${left.length} ${a.names || a.sections || a.surfaces ? 'places' : 'wells'} has an established location. ${left[0]?.reason ?? ''}` }], isError: true };
        if (style) view.style = style; const look = looked(a, view, asked);
        return { content: [{ type: 'text', text: summariseSubsurface(view, left) + look.text }], structuredContent: { kind: 'explore.map_ref', arguments: look.args, title: view.title, summary: view.summary } };
      }
      const view = await buildMapView(a, await actionStore().list(), { maps: null });
      env.log(`show_map ok: ${view.summary.wells} wells, ${view.summary.earthquakes} of ${view.summary.earthquakes_matching} quakes, ${JSON.stringify(view.bbox)}`);
      if (style) view.style = style; const look = looked(a, view, asked);
      return {
        content: [{ type: 'text', text: summarise(view) + look.text }],
        structuredContent: { kind: 'explore.map_ref', arguments: look.args, title: view.title, summary: view.summary },
      };
    } catch (err) {
      return failed('show_map', err);
    }
  });

  // map_data: what the widget calls (MCP Apps visibility "app": hosts don't offer it to the model).
  // The full MapView, with a short-lived Azure Maps token and, when Mapbox draws the map, a Mapbox one. Same arguments as show_map.
  server.registerTool('map_data', {
    title: 'Map data (for the widget)',
    description: 'For the map widget only: the full map for show_map\'s arguments (locations, box, period, series) and short-lived tokens to draw it with. Read-only.',
    inputSchema: mapArgs,
    annotations: READ,
    _meta: { ui: { resourceUri: MAP_WIDGET_URI, visibility: ['app'] } },
  }, async (a) => {
    try {
      let maps = null;
      try {
        maps = await mapsAccess();
      } catch (err) {
        env.warn('no Azure Maps token; the widget will say so', (err as Error).message);
      }
      let engine_access = null;
      if (chosen === 'mapbox') try {
        engine_access = await mapboxAccess();
        if (!engine_access) env.warn('no Mapbox secret is set, so Leaflet draws the map');
      } catch (err) {
        env.warn('no Mapbox token, so Leaflet draws the map', (err as Error).message);
      }
      const view = a.subsurface ? subsurfaceMap(await below(env, a), a.title, maps).view : await buildMapView(a, await actionStore().list(), { maps });
      const { style } = await styleFor(env, a); if (style) view.style = style;
      return { content: [{ type: 'text', text: `Map data: ${view.summary.wells} wells, ${view.summary.earthquakes} earthquakes.` }], structuredContent: { ...view, engine_access } as unknown as Record<string, unknown> };
    } catch (err) {
      return failed('map_data', err);
    }
  });

  // map_picture: a section's picture, which the widget hangs underground. By itself, since each is about a megabyte.
  server.registerTool('map_picture', {
    title: 'Map picture (for the widget)',
    description: 'For the map widget only: the picture of one figure in a file the user can see. Read-only.',
    inputSchema: { doc_id: z.string(), figure: z.string() },
    annotations: READ,
    _meta: { ui: { resourceUri: MAP_WIDGET_URI, visibility: ['app'] } },
  }, async (a) => {
    try {
      const png = await libraryOf(env).picture(a.doc_id, a.figure);
      if (!png) throw new InputError('no such picture');
      return { content: [{ type: 'image', mimeType: 'image/png', data: png.toString('base64') }] };
    } catch (err) {
      return failed('map_picture', err);
    }
  });

  // map_mesh: a surface's points and triangles, which the widget draws underground. By itself, for the same reason.
  server.registerTool('map_mesh', {
    title: 'Map surface (for the widget)',
    description: 'For the map widget only: one surface from a 3D model file the user can see, as longitude, latitude and metres below sea level. Read-only.',
    inputSchema: { doc_id: z.string() },
    annotations: READ,
    _meta: { ui: { resourceUri: MAP_WIDGET_URI, visibility: ['app'] } },
  }, async (a) => {
    try {
      const mesh = await libraryOf(env).mesh(a.doc_id);
      if (!mesh) throw new InputError('no such surface');
      return { content: [{ type: 'text', text: `${mesh.triangles.length / 3} triangles` }], structuredContent: { kind: 'explore.mesh', ...mesh } };
    } catch (err) {
      return failed('map_mesh', err);
    }
  });
}
