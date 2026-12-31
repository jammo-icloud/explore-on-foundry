import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { getEarthquake, LIMITS, searchEarthquakes } from '../lib/usgs';
import { READ, run, type ToolEnv } from './env';

export function registerSeismic(server: McpServer, env: ToolEnv): void {
  server.registerTool('search_earthquakes', {
    title: 'Search earthquakes',
    description:
      'Search the USGS earthquake catalog for the Permian Basin region (a saved copy, refreshed about once a day; see data_as_of; M1.5 and up): magnitude, depth, epicenter, felt reports and alert level. ' +
      'Filter by a point and radius (latitude, longitude, radius_km) or a box (north, south, east, west), plus magnitude, depth and look-back window. ' +
      'Use for induced seismicity near injection or disposal wells. Returns newest first, or largest first with order_by "magnitude" (use that for the largest or strongest event), with distance_km when searching around a point.',
    inputSchema: {
      latitude: z.number().describe('Centre latitude, decimal degrees. Use with longitude and radius_km.').optional(),
      longitude: z.number().describe('Centre longitude, decimal degrees (negative for the western hemisphere).').optional(),
      radius_km: z.number().describe('Search radius in km around the centre, 1–500. Default 50.').optional(),
      north: z.number().describe('Box: northern latitude. Use all four of north, south, east, west.').optional(),
      south: z.number().describe('Box: southern latitude.').optional(),
      east: z.number().describe('Box: eastern longitude.').optional(),
      west: z.number().describe('Box: western longitude.').optional(),
      min_magnitude: z.number().describe('Minimum magnitude. Default 2.5.').optional(),
      max_depth_km: z.number().describe('Maximum hypocentre depth in km. Induced events are usually shallow (under ~10 km).').optional(),
      days: z.number().int().describe(`Look-back window in days, 1–${LIMITS.maxDays} (about two years). Default 7.`).optional(),
      limit: z.number().int().describe('Maximum events to return, 1–200. Default 50.').optional(),
      order_by: z.string().describe('time (newest first, the default) or magnitude (largest first).').optional(),
    },
    annotations: READ,
  }, (a) => run(env, 'search_earthquakes', () => searchEarthquakes(a)));

  server.registerTool('get_earthquake', {
    title: 'Get an earthquake',
    description: 'Get one Permian Basin earthquake from the saved USGS catalog by its event id (for example tx2026wlxsjc), with magnitude, depth, location, review status and alert level.',
    inputSchema: { event_id: z.string().describe('USGS event id, as returned by search_earthquakes.') },
    annotations: READ,
  }, (a) => run(env, 'get_earthquake', () => getEarthquake(a.event_id)));
}
