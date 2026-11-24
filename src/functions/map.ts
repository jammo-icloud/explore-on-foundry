import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, arg, InvocationContext, McpTextContent, McpToolResponse } from '@azure/functions';
import { buildMapView, MAP_WIDGET_URI, summarise } from '../lib/map';
import { mapsAccess } from '../lib/maps-token';
import { InputError } from '../lib/usgs';
import { actionStore } from '../lib/well-store';

// show_map and the widget that draws it (MCP Apps: a tool whose _meta.ui.resourceUri names
// a ui:// resource of type text/html;profile=mcp-app). A host that supports MCP Apps reads
// the resource, puts it in a sandboxed frame and hands it this tool's result.
//
// The model reads only the short text; the widget reads structuredContent, the full map.

const WIDGET_FILE = join(__dirname, '..', '..', 'widget', 'map.html'); // dist/src/functions -> dist/widget

// Azure Maps' web SDK and tiles; nothing else may load or connect.
const MAPS_DOMAINS = ['https://atlas.microsoft.com', 'https://*.atlas.microsoft.com'];

app.mcpResource('mapWidget', {
  uri: MAP_WIDGET_URI,
  resourceName: 'Explore map',
  title: 'Wells and earthquakes map',
  description: 'Interactive map for show_map results: locations, the box around them, and a time scrubber with an adjustable window.',
  mimeType: 'text/html;profile=mcp-app',
  metadata: JSON.stringify({ ui: { prefersBorder: true, csp: { connectDomains: MAPS_DOMAINS, resourceDomains: MAPS_DOMAINS } } }),
  handler: (_: unknown, context: InvocationContext) => {
    try {
      return readFileSync(WIDGET_FILE, 'utf8');
    } catch (err) {
      context.error('map widget missing', err);
      return '<!doctype html><meta charset="utf-8"><p>Map widget not built. Run npm run build.</p>';
    }
  },
});

// The map's arguments, shared by both tools.
const mapArgs = {
  title: arg.string().describe('Map title, a few words.').optional(),
  latitude: arg.number().describe('Centre latitude, decimal degrees.').optional(),
  longitude: arg.number().describe('Centre longitude, decimal degrees (negative in the western hemisphere).').optional(),
  radius_km: arg.number().describe('Radius in km, 1–100. Default 25.').optional(),
  well_ids: arg.string().describe('Comma-separated well ids to show, up to 25 (e.g. "SWD-014, SWD-015").').optional(),
  focus_well: arg.string().describe('One well to highlight; its injection history is charted. Centres the map if no point is given.').optional(),
  months: arg.integer().describe('How far back, 1–24 months. Default 12.').optional(),
  min_magnitude: arg.number().describe('Smallest earthquake magnitude to show. Default 2.').optional(),
};

const argsOf = (context: InvocationContext) => (context.triggerMetadata?.mcptoolargs as Record<string, unknown>) ?? {};
const failed = (context: InvocationContext, tool: string, err: unknown) => {
  const message = err instanceof InputError ? err.message : `map failed: ${(err as Error).message}`;
  if (!(err instanceof InputError)) context.error(`${tool} failed`, err);
  return new McpToolResponse({ content: [new McpTextContent(message)], isError: true });
};

// show_map: what the model calls. Its result is small on purpose: Foundry hands a tool's whole
// result to the model (structuredContent included, seen 2026-11-19), so the map itself (often
// 100+ KB) would blow the token budget. The widget fetches it with map_data instead.
app.mcpTool('showMap', {
  toolName: 'show_map',
  description:
    'Show the user an interactive map of wells and earthquakes, with a time scrubber. Use it whenever an answer is about where or when: ' +
    'wells near a place, earthquakes around a well, how injection changed over time. Give a point and radius, or well ids, or a focus well. ' +
    'Returns a short summary for you; the user sees the map. Read-only.',
  toolProperties: mapArgs,
  metadata: JSON.stringify({ ui: { resourceUri: MAP_WIDGET_URI } }),
  handler: async (_: unknown, context: InvocationContext) => {
    const raw = argsOf(context);
    try {
      const view = await buildMapView(raw, await actionStore().list(), { maps: null });
      context.log(`show_map ok: ${view.summary.wells} wells, ${view.summary.earthquakes} quakes, ${JSON.stringify(view.bbox)}`);
      return new McpToolResponse({
        content: [new McpTextContent(summarise(view))],
        structuredContent: { kind: 'explore.map_ref', arguments: raw, title: view.title, summary: view.summary },
      });
    } catch (err) {
      return failed(context, 'show_map', err);
    }
  },
});

// map_data: what the widget calls (MCP Apps visibility "app": hosts don't offer it to the model).
// The full MapView, with a short-lived Azure Maps token. Same arguments as show_map.
app.mcpTool('mapData', {
  toolName: 'map_data',
  description: 'For the map widget only: the full map for show_map\'s arguments (locations, box, period, series) and an Azure Maps token. Read-only.',
  toolProperties: mapArgs,
  metadata: JSON.stringify({ ui: { resourceUri: MAP_WIDGET_URI, visibility: ['app'] } }),
  handler: async (_: unknown, context: InvocationContext) => {
    try {
      let maps = null;
      try {
        maps = await mapsAccess();
      } catch (err) {
        context.warn('no Azure Maps token; the widget will say so', (err as Error).message);
      }
      const view = await buildMapView(argsOf(context), await actionStore().list(), { maps });
      return new McpToolResponse({ content: [new McpTextContent(`Map data: ${view.summary.wells} wells, ${view.summary.earthquakes} earthquakes.`)], structuredContent: view });
    } catch (err) {
      return failed(context, 'map_data', err);
    }
  },
});
