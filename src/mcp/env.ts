// What a tool gets from the request it runs in. The MCP server is built per request (stateless
// streamable HTTP, src/functions/mcp.ts), so each tool sees this request's log, queue and caller.

import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { Refused, type Core } from '../core/ingest';
import type { Principal } from '../core/types';
import type { Findings } from '../core/findings';
import type { StarterPlace } from '../core/starters';
import type { Styles } from '../core/styles';
import { liveImports, type Imports } from '../lib/imports';
import { livePermits, type PermitStore } from '../lib/permit-store';
import type { Kept } from '../lib/sharepoint';
import { InputError } from '../lib/usgs';
import type { File } from '../report/model';

export interface ToolEnv {
  log(message: string): void;
  warn(message: string, detail?: unknown): void;
  error(message: string, detail?: unknown): void;
  /** Put messages on the ingest queue (the Function's queue output for this request). */
  enqueue(messages: object[]): void;
  /** The signed-in user's Entra access token for this server, when App Service authentication passed one. */
  userToken: string | null;
  /** Who called, from App Service authentication: a user's name, or an app's client id. */
  caller: string | null;
  /** The person this request is for: the signed-in user, or whoever a ticket stands for. Null: shared items only. */
  who: Principal | null;
  /** The core to use instead of the live one (tests). */
  core?: Core;
  /** Likewise for permits, and for files still on their way in. */
  permits?: PermitStore;
  imports?: Pick<Imports, 'add' | 'list'>;
  /** Likewise where findings are kept, and where a report is put. */
  findings?: Findings;
  styles?: Styles;
  /** Likewise where starter sets go. */
  starters?: StarterPlace;
  save?: (folder: string, files: File[]) => Promise<{ folder: Kept; files: Kept[] }>;
}

export const permitsOf = (env: ToolEnv): PermitStore => env.permits ?? livePermits;
export const importsOf = (env: ToolEnv) => env.imports ?? liveImports();

// Every tool answers in one text block of JSON, as the Functions MCP extension did, so agents and
// question sets see the same results.
export const json = (value: unknown): CallToolResult => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });

/** Run a tool body; an InputError becomes invalid_input, anything else is logged and reported. */
export async function run(env: ToolEnv, tool: string, fn: () => Promise<unknown>, failure = 'upstream_error'): Promise<CallToolResult> {
  try {
    const out = await fn();
    env.log(`${tool} ok`);
    return json(out);
  } catch (err) {
    if (err instanceof InputError) return json({ error: 'invalid_input', message: err.message });
    if (err instanceof Refused) return json({ error: 'refused', message: err.message });
    env.error(`${tool} failed`, err);
    return json({ error: failure, message: (err as Error).message });
  }
}

// MCP tool annotations. Copilot skips its confirmation prompt for readOnlyHint tools (after the
// first connection), and asks before any other.
export const READ = { readOnlyHint: true, openWorldHint: false } as const;
export const ACTION = { readOnlyHint: false, destructiveHint: false, idempotentHint: false } as const;
