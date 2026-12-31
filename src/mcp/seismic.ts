import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { getEarthquake, LIMITS } from '../lib/usgs';
import { searchQuakes } from '../lib/quake-search';
import { READ, run, type ToolEnv } from './env';

export function registerSeismic(server: McpServer, env: ToolEnv): void {
  server.registerTool('search_earthquakes', {
    title: 'Search earthquakes',
    description:
      'Search the USGS earthquake catalog for the Permian Basin region (a saved copy, refreshed about once a day; see data_as_of; M1.5 and up): magnitude, depth, epicenter, felt reports and alert level. ' +
      'For earthquakes around one of the operator\'s wells, give its well_id and a radius, never coordinates. Otherwise filter by a point and radius (latitude, longitude, radius_km) or a box (north, south, east, west), plus magnitude, depth and look-back window. ' +
      '`total`, `by_magnitude` and `largest` cover every match; `earthquakes` lists at most `limit` of them. `searched` says what was searched: check it is what was asked. ' +
      'Use for induced seismicity near injection or disposal wells. Returns newest first, or largest first with order_by "magnitude" (use that for the largest or strongest event), with distance_km when searching around a point.',
    inputSchema: {
      well_id: z.string().describe('A well to search around, SWD-001 to SWD-300. Its location is looked up here.').optional(),
      latitude: z.number().describe('Centre latitude, decimal degrees. Use with longitude and radius_km.').optional(),
      longitude: z.number().describe('Centre longitude, decimal degrees (negative for the western hemisphere).').optional(),
      radius_km: z.number().describe('Search radius in km around the centre, 1–500. Required with a well or a point: use the one in the question.').optional(),
      north: z.number().describe('Box: northern latitude. Use all four of north, south, east, west.').optional(),
      south: z.number().describe('Box: southern latitude.').optional(),
      east: z.number().describe('Box: eastern longitude.').optional(),
      west: z.number().describe('Box: western longitude.').optional(),
      min_magnitude: z.number().describe('Minimum magnitude. Required: use the one in the question, or choose one and say so.').optional(),
      max_depth_km: z.number().describe('Maximum hypocentre depth in km. Induced events are usually shallow (under ~10 km).').optional(),
      days: z.number().int().describe(`Look-back window in days, 1–${LIMITS.maxDays} (about two years). Give this or months.`).optional(),
      months: z.number().int().describe('Look back this many calendar months, 1–24, counting this one, exactly as show_map does. Use instead of days when the question is in months or years.').optional(),
      limit: z.number().int().describe('Maximum events to list, 1–200. Default 50. The totals and the largest cover every match anyway, so 5 is plenty for "how many" or "the largest".').optional(),
      order_by: z.string().describe('time (newest first, the default) or magnitude (largest first).').optional(),
    },
    annotations: READ,
  }, (a) => run(env, 'search_earthquakes', () => searchQuakes(a)));

  server.registerTool('get_earthquake', {
    title: 'Get an earthquake',
    description: 'Get one Permian Basin earthquake from the saved USGS catalog by its event id (for example tx2026wlxsjc), with magnitude, depth, location, review status and alert level.',
    inputSchema: { event_id: z.string().describe('USGS event id, as returned by search_earthquakes.') },
    annotations: READ,
  }, (a) => run(env, 'get_earthquake', () => getEarthquake(a.event_id)));
}
