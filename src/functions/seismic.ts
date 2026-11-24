import { app, arg, InvocationContext } from '@azure/functions';
import { getEarthquake, InputError, searchEarthquakes } from '../lib/usgs';

function args(context: InvocationContext): Record<string, unknown> {
  return (context.triggerMetadata?.mcptoolargs as Record<string, unknown>) ?? {};
}

async function run(context: InvocationContext, tool: string, fn: () => Promise<unknown>): Promise<string> {
  try {
    const out = await fn();
    context.log(`${tool} ok`);
    return JSON.stringify(out);
  } catch (err) {
    if (err instanceof InputError) return JSON.stringify({ error: 'invalid_input', message: err.message });
    context.error(`${tool} failed`, err);
    return JSON.stringify({ error: 'upstream_error', message: (err as Error).message });
  }
}

app.mcpTool('searchEarthquakes', {
  toolName: 'search_earthquakes',
  description:
    'Search the live USGS earthquake catalog: magnitude, depth, epicenter, felt reports and alert level. ' +
    'Filter by a point and radius (latitude, longitude, radius_km) or a box (north, south, east, west), plus magnitude, depth and look-back window. ' +
    'Use for induced seismicity near injection or disposal wells. Returns newest first, with distance_km when searching around a point.',
  toolProperties: {
    latitude: arg.number().describe('Centre latitude, decimal degrees. Use with longitude and radius_km.').optional(),
    longitude: arg.number().describe('Centre longitude, decimal degrees (negative for the western hemisphere).').optional(),
    radius_km: arg.number().describe('Search radius in km around the centre, 1–500. Default 50.').optional(),
    north: arg.number().describe('Box: northern latitude. Use all four of north, south, east, west.').optional(),
    south: arg.number().describe('Box: southern latitude.').optional(),
    east: arg.number().describe('Box: eastern longitude.').optional(),
    west: arg.number().describe('Box: western longitude.').optional(),
    min_magnitude: arg.number().describe('Minimum magnitude. Default 2.5.').optional(),
    max_depth_km: arg.number().describe('Maximum hypocentre depth in km. Induced events are usually shallow (under ~10 km).').optional(),
    days: arg.integer().describe('Look-back window in days, 1–90. Default 7.').optional(),
    limit: arg.integer().describe('Maximum events to return, 1–200. Default 50.').optional(),
  },
  handler: (_: unknown, context: InvocationContext) => run(context, 'search_earthquakes', () => searchEarthquakes(args(context))),
});

app.mcpTool('getEarthquake', {
  toolName: 'get_earthquake',
  description: 'Get one earthquake from the USGS catalog by its event id (for example tx2026wlxsjc), with magnitude, depth, location, review status and alert level.',
  toolProperties: {
    event_id: arg.string().describe('USGS event id, as returned by search_earthquakes.'),
  },
  handler: (_: unknown, context: InvocationContext) => run(context, 'get_earthquake', () => getEarthquake(args(context).event_id)),
});
