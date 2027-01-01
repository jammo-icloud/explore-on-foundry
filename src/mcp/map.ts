import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { buildMapView, MAP_WIDGET_URI, subsurfaceMap, summarise, summariseSubsurface } from '../lib/map';
import { mapboxAccess } from '../lib/mapbox-token';
import { mapsAccess } from '../lib/maps-token';
import { InputError } from '../lib/usgs';
import { ENGINES, engineOf } from '../map/engines';
import { actionStore } from '../lib/well-store';
import { READ, type ToolEnv } from './env';
import { libraryOf } from './library';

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
  subsurface: z.boolean().describe('True for the wells in the company\'s subsurface files (well logs and reports) instead of the disposal wells. Other arguments except title are then ignored.').optional(),
  latitude: z.number().describe('Centre latitude, decimal degrees.').optional(),
  longitude: z.number().describe('Centre longitude, decimal degrees (negative in the western hemisphere).').optional(),
  radius_km: z.number().describe('Radius in km, 1–100. Default 25.').optional(),
  well_ids: z.string().describe('Comma-separated well ids to show, up to 25 (e.g. "SWD-014, SWD-015").').optional(),
  focus_well: z.string().describe('One well to highlight; its injection history is charted. Centres the map if no point is given.').optional(),
  months: z.number().int().describe('How far back, 1–24 months. Default 12.').optional(),
  min_magnitude: z.number().describe('Smallest earthquake magnitude to show. Default 2.').optional(),
};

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
      'For wells in the subsurface files (well logs and reports), set subsurface to true. ' +
      'Returns a short summary for you; the user sees the map. Read-only.',
    inputSchema: mapArgs,
    annotations: READ,
    _meta: { ui: { resourceUri: MAP_WIDGET_URI }, 'openai/outputTemplate': MAP_WIDGET_URI },
  }, async (a) => {
    try {
      if (a.subsurface) {
        const p = await libraryOf(env).places();
        if (!p.placed.length) return { content: [{ type: 'text', text: `No map: none of the ${p.unplaced.length} wells has an established location. ${p.unplaced[0]?.reason ?? ''}` }], isError: true };
        const view = subsurfaceMap(p.placed, p.unplaced.length, a.title, null);
        return { content: [{ type: 'text', text: summariseSubsurface(view, p.unplaced) }], structuredContent: { kind: 'explore.map_ref', arguments: a, title: view.title, summary: view.summary } };
      }
      const view = await buildMapView(a, await actionStore().list(), { maps: null });
      env.log(`show_map ok: ${view.summary.wells} wells, ${view.summary.earthquakes} of ${view.summary.earthquakes_matching} quakes, ${JSON.stringify(view.bbox)}`);
      return {
        content: [{ type: 'text', text: summarise(view) }],
        structuredContent: { kind: 'explore.map_ref', arguments: a, title: view.title, summary: view.summary },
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
      const places = a.subsurface ? await libraryOf(env).places() : null;
      const view = places ? subsurfaceMap(places.placed, places.unplaced.length, a.title, maps) : await buildMapView(a, await actionStore().list(), { maps });
      return { content: [{ type: 'text', text: `Map data: ${view.summary.wells} wells, ${view.summary.earthquakes} earthquakes.` }], structuredContent: { ...view, engine_access } as unknown as Record<string, unknown> };
    } catch (err) {
      return failed('map_data', err);
    }
  });
}
