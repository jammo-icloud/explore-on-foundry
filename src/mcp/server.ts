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
  'Oil and gas operations tools. Seismic: the USGS earthquake catalog for the Permian Basin, copied about once a day. Wells: Mesquite Basin Operating\'s saltwater disposal wells ' +
  '(a fictional operator at real RRC locations), with read tools and three actions that change a well. Documents: imported permits and ' +
  'records, searchable with page citations, their facts checked against the regulator\'s data. show_map draws wells and earthquakes for the user. ' +
  'ask_advisor hands a research question to the Foundry operations advisor, which answers with citations.';

// Tool profiles: which tools a harness sees, by the endpoint's ?profile=. Without one, every tool the
// app's role allows (offers(), below). Copilot gets the research advisor, the map, and document
// import; actions on wells stay with the Foundry operator agent.
export const PROFILES: Record<string, readonly string[]> = {
  copilot: ['ask_advisor', 'show_map', 'map_data', 'import_documents', 'list_documents'],
};

// The deployed app's role (APP_ROLE, infra/function-app.bicep). It outranks the URL, so neither app can
// be asked for the other's tools: the Copilot app offers only Copilot's, and the tools app never
// offers ask_advisor, which would let Foundry's agent call itself. Unset (local runs): everything.
export function offers(tool: string, profile?: string | null, role?: string): boolean {
  if (role === 'copilot' && !PROFILES.copilot.includes(tool)) return false;
  if (role === 'tools' && tool === 'ask_advisor') return false;
  return !profile || (PROFILES[profile] ?? []).includes(tool);
}

export function buildServer(env: ToolEnv, profile?: string | null, role?: string): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION }, { instructions: INSTRUCTIONS });
  // Register everything, then remove what this app or profile doesn't offer (removed tools can't be called).
  const register = server.registerTool.bind(server) as (...a: unknown[]) => { remove(): void };
  (server as unknown as { registerTool: unknown }).registerTool = (name: string, ...rest: unknown[]) => {
    const tool = register(name, ...rest);
    if (!offers(name, profile, role)) tool.remove();
    return tool;
  };
  registerSeismic(server, env);
  registerWells(server, env);
  registerMap(server, env);
  registerDocuments(server, env);
  registerAdvisor(server, env);
  return server;
}
