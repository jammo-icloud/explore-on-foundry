import { randomUUID } from 'node:crypto';
import { app, arg, InvocationContext } from '@azure/functions';
import { InputError } from '../lib/usgs';
import { actionStore } from '../lib/well-store';
import { ActionTool, getWell, planAction, wellsNear } from '../lib/wells';

// Operator tools over the synthetic SWD fleet (src/lib/wells.ts). Two reads, three
// actions. The actions change well state, so they are the tools that Foundry's
// approvals, or a gateway's policy, hold for approval or refuse.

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

async function act(context: InvocationContext, tool: ActionTool): Promise<string> {
  return run(context, tool, async () => {
    const store = actionStore();
    const action = planAction(tool, args(context), await store.list(), new Date(), randomUUID());
    await store.append(action);
    context.log(`ACTION ${action.action_id} ${tool} ${action.well_id} ${JSON.stringify(action.before)} -> ${JSON.stringify(action.after)}`);
    return { done: true, action, well: getWell(action.well_id, await store.list()) };
  });
}

const wellId = () => arg.string().describe('Well id, SWD-001 to SWD-300 (SWD-14 and SWD-014 both work).');
const reason = () => arg.string().describe('Why, in a sentence. Recorded with the action.');

app.mcpTool('getWell', {
  toolName: 'get_well',
  description: 'Get one saltwater disposal (SWD) well operated by Mesquite Basin Operating: status, current injection rate, permitted rate, wellhead pressure, injection zone, location and its last action. Read-only.',
  toolProperties: { well_id: wellId() },
  handler: (_: unknown, context: InvocationContext) => run(context, 'get_well', async () => getWell(args(context).well_id, await actionStore().list())),
});

app.mcpTool('wellsNear', {
  toolName: 'wells_near',
  description: "List Mesquite Basin Operating's disposal wells within a radius of a point, nearest first, with status, injection rate and pressure. Use with an earthquake's coordinates to find wells near it. Read-only.",
  toolProperties: {
    latitude: arg.number().describe('Centre latitude, decimal degrees.'),
    longitude: arg.number().describe('Centre longitude, decimal degrees (negative for the western hemisphere).'),
    radius_km: arg.number().describe('Radius in km, 1–100. Default 25.').optional(),
    status: arg.string().describe('Only wells with this status: injecting, shut_in or maintenance.').optional(),
    limit: arg.integer().describe('Maximum wells to return, 1–100. Default 20.').optional(),
  },
  handler: (_: unknown, context: InvocationContext) => run(context, 'wells_near', async () => wellsNear(args(context), await actionStore().list())),
});

app.mcpTool('reduceInjectionRate', {
  toolName: 'reduce_injection_rate',
  description: 'ACTION: lower an injecting well\'s injection rate to rate_bbl_per_day (below its current rate). Changes the well. Use after seismicity near the well, with the reason.',
  toolProperties: {
    well_id: wellId(),
    rate_bbl_per_day: arg.number().describe('New injection rate in barrels a day, below the current rate. 0 is allowed but shut_in_well is clearer.'),
    reason: reason(),
  },
  handler: (_: unknown, context: InvocationContext) => act(context, 'reduce_injection_rate'),
});

app.mcpTool('increaseInjectionRate', {
  toolName: 'increase_injection_rate',
  description: 'ACTION: raise an injecting well\'s injection rate to rate_bbl_per_day (above its current rate, at most its permitted rate). Changes the well.',
  toolProperties: {
    well_id: wellId(),
    rate_bbl_per_day: arg.number().describe('New injection rate in barrels a day, above the current rate and no more than the permit.'),
    reason: reason(),
  },
  handler: (_: unknown, context: InvocationContext) => act(context, 'increase_injection_rate'),
});

app.mcpTool('shutInWell', {
  toolName: 'shut_in_well',
  description: 'ACTION: shut in a disposal well (stop injection, rate 0). Changes the well. Use only for a clear reason such as a nearby felt or M3+ earthquake.',
  toolProperties: { well_id: wellId(), reason: reason() },
  handler: (_: unknown, context: InvocationContext) => act(context, 'shut_in_well'),
});
