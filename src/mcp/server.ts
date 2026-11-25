// The Explore MCP server, built with the official MCP TypeScript SDK. One server per request
// (stateless streamable HTTP): src/functions/mcp.ts builds it with that request's ToolEnv.
//
// Why not the Functions MCP extension any more (spike, 2026-11-24): it sends no tool annotations,
// so Microsoft 365 Copilot asks the user to confirm every read; and it drops a resource's _meta on
// resources/read, where Copilot and other MCP Apps hosts read the widget's CSP.

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerAdvisor } from './advisor';
import { registerDocuments } from './documents';
import type { ToolEnv } from './env';
import { registerMap } from './map';
import { registerSeismic } from './seismic';
import { registerWells } from './wells';

export const SERVER_NAME = 'explore-mcp';
export const SERVER_VERSION = '0.2.0';
const INSTRUCTIONS =
  'Oil and gas operations tools. Seismic: the live USGS earthquake catalog. Wells: Mesquite Basin Operating\'s saltwater disposal wells ' +
  '(a fictional operator at real RRC locations), with read tools and three actions that change a well. Documents: imported permits and ' +
  'records, searchable with page citations, their facts checked against the regulator\'s data. show_map draws wells and earthquakes for the user. ' +
  'ask_advisor hands a research question to the Foundry operations advisor, which answers with citations.';

// Tool profiles: which tools a harness sees, by the endpoint's ?profile= (the declarative agent's
// plugin URL says ?profile=copilot). Without one, every tool. Copilot gets the research advisor,
// the map, and document import; actions on wells stay with the Foundry operator agent.
export const PROFILES: Record<string, readonly string[]> = {
  copilot: ['ask_advisor', 'show_map', 'map_data', 'import_documents', 'list_documents'],
};

export function buildServer(env: ToolEnv, profile?: string | null): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION }, { instructions: INSTRUCTIONS });
  const allow = profile ? new Set(PROFILES[profile] ?? []) : null;
  if (allow) {
    // Register everything, then hide what this profile doesn't offer (hidden tools can't be called).
    const register = server.registerTool.bind(server) as (...a: unknown[]) => { remove(): void };
    (server as unknown as { registerTool: unknown }).registerTool = (name: string, ...rest: unknown[]) => {
      const tool = register(name, ...rest);
      if (!allow.has(name)) tool.remove();
      return tool;
    };
  }
  registerSeismic(server, env);
  registerWells(server, env);
  registerMap(server, env);
  registerDocuments(server, env);
  registerAdvisor(server, env);
  return server;
}
