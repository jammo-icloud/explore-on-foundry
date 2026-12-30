import { randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { actionStore } from '../lib/well-store';
import { type ActionTool, getWell, planAction, wellsNearPointOrEvent } from '../lib/wells';
import { ACTION, READ, run, type ToolEnv } from './env';

// Operator tools over the synthetic SWD fleet (src/lib/wells.ts). Two reads, three actions.
// The actions change well state, so they are the tools that Foundry's approvals, Copilot's
// confirmation, or a gateway's policy, hold for approval or refuse.

const wellId = () => z.string().describe('Well id, SWD-001 to SWD-300 (SWD-14 and SWD-014 both work).');
const reason = () => z.string().describe('Why, in a sentence. Recorded with the action.');

export function registerWells(server: McpServer, env: ToolEnv): void {
  const act = (tool: ActionTool, a: Record<string, unknown>) => run(env, tool, async () => {
    const store = actionStore();
    const action = planAction(tool, a, await store.list(), new Date(), randomUUID());
    await store.append(action);
    env.log(`ACTION ${action.action_id} ${tool} ${action.well_id} ${JSON.stringify(action.before)} -> ${JSON.stringify(action.after)}${env.caller ? ` by ${env.caller}` : ''}`);
    return { done: true, action, well: getWell(action.well_id, await store.list()) };
  });

  server.registerTool('get_well', {
    title: 'Get a well',
    description: 'Get one saltwater disposal (SWD) well operated by Mesquite Basin Operating: status, current injection rate, permitted rate, wellhead pressure, injection zone, location and its last action. Read-only.',
    inputSchema: { well_id: wellId() },
    annotations: READ,
  }, (a) => run(env, 'get_well', async () => getWell(a.well_id, await actionStore().list())));

  server.registerTool('wells_near', {
    title: 'Wells near an earthquake or a point',
    description: "List Mesquite Basin Operating's disposal wells within a radius of an earthquake or a point, nearest first, with status, injection rate and pressure. For wells near an earthquake, give its event_id from search_earthquakes, not coordinates. Read-only.",
    inputSchema: {
      event_id: z.string().describe('USGS event id, exactly as search_earthquakes returned it: searches around that earthquake. Needs the search result first.').optional(),
      latitude: z.number().describe('Centre latitude, decimal degrees, for a place. Use with longitude, when there is no event_id.').optional(),
      longitude: z.number().describe('Centre longitude, decimal degrees (negative for the western hemisphere).').optional(),
      radius_km: z.number().describe('Radius in km, 1–100. Default 25.').optional(),
      status: z.string().describe('Only wells with this status: injecting, shut_in or maintenance.').optional(),
      limit: z.number().int().describe('Maximum wells to return, 1–100. Default 20.').optional(),
    },
    annotations: READ,
  }, (a) => run(env, 'wells_near', async () => wellsNearPointOrEvent(a, await actionStore().list())));

  server.registerTool('reduce_injection_rate', {
    title: 'Reduce injection rate',
    description: 'ACTION: lower an injecting well\'s injection rate to rate_bbl_per_day (below its current rate). Changes the well. Use after seismicity near the well, with the reason.',
    inputSchema: {
      well_id: wellId(),
      rate_bbl_per_day: z.number().describe('New injection rate in barrels a day, below the current rate. 0 is allowed but shut_in_well is clearer.'),
      reason: reason(),
    },
    annotations: ACTION,
  }, (a) => act('reduce_injection_rate', a));

  server.registerTool('increase_injection_rate', {
    title: 'Increase injection rate',
    description: 'ACTION: raise an injecting well\'s injection rate to rate_bbl_per_day (above its current rate, at most its permitted rate). Changes the well.',
    inputSchema: {
      well_id: wellId(),
      rate_bbl_per_day: z.number().describe('New injection rate in barrels a day, above the current rate and no more than the permit.'),
      reason: reason(),
    },
    annotations: ACTION,
  }, (a) => act('increase_injection_rate', a));

  server.registerTool('shut_in_well', {
    title: 'Shut in a well',
    description: 'ACTION: shut in a disposal well (stop injection, rate 0). Changes the well. Use only for a clear reason such as a nearby felt or M3+ earthquake.',
    inputSchema: { well_id: wellId(), reason: reason() },
    annotations: { ...ACTION, destructiveHint: true },
  }, (a) => act('shut_in_well', a));
}
