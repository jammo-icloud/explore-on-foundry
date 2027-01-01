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
import { registerLibrary } from './library';
import { registerMap } from './map';
import { registerReports } from './reports';
import { registerSeismic } from './seismic';
import { registerStart } from './start';
import { registerStyles } from './styles';
import { registerWells } from './wells';

export const SERVER_NAME = 'explore-mcp';
export const SERVER_VERSION = '0.2.0';
const INSTRUCTIONS =
  'Oil and gas operations tools. Seismic: the USGS earthquake catalog for the Permian Basin, copied about once a day. Wells: Mesquite Basin Operating\'s saltwater disposal wells ' +
  '(a fictional operator at real RRC locations), with read tools and three actions that change a well. Documents: imported permits and ' +
  'records, searchable with page citations, their facts checked against the regulator\'s data. Subsurface: well logs and reports, each with an established place, depth and time or the reason it has none. show_map draws wells, earthquakes, survey lines and seismic sections for the user. ' +
  'ask_advisor hands a research question to the Foundry operations advisor, which answers with citations.';

// Tool profiles: which tools a harness sees, by the endpoint's ?profile=. Without one, every tool the
// app's role allows (offers(), below). Copilot gets the research advisor, the map, and documents
// (import, share, and the data steward's work); actions on wells stay with the Foundry operator agent.
export const PROFILES: Record<string, readonly string[]> = {
  copilot: [
    'ask_advisor', 'show_map', 'map_data', 'map_picture', 'map_mesh', 'import_documents', 'list_documents', 'file_questions', 'answer_question', 'share_document', 'delete_document', 'remove_shared_document',
    'review_data', 'approve_rule', 'undo_rule', 'load_status', 'load_store',
    'save_findings', 'list_findings', 'delete_findings', 'create_report', 'save_map_style', 'list_map_styles', 'delete_map_style', 'get_started', 'add_starter_set',
  ],
};
/** Never on the tools app: asking the advisor from inside itself, and anything done in a person's own name. */
const COPILOT_ONLY = ['ask_advisor', 'import_documents', 'file_questions', 'answer_question', 'share_document', 'delete_document', 'remove_shared_document', 'review_data', 'approve_rule', 'undo_rule', 'load_status', 'load_store', 'save_findings', 'list_findings', 'delete_findings', 'create_report', 'save_map_style', 'list_map_styles', 'delete_map_style', 'get_started', 'add_starter_set'];

// The deployed app's role (APP_ROLE, infra/function-app.bicep). It outranks the URL, so neither app can
// be asked for the other's tools: the Copilot app offers only Copilot's, and the tools app none of
// COPILOT_ONLY (ask_advisor there would let Foundry's agent call itself). Unset (local runs): everything.
export function offers(tool: string, profile?: string | null, role?: string): boolean {
  if (role === 'copilot' && !PROFILES.copilot.includes(tool)) return false;
  if (role === 'tools' && COPILOT_ONLY.includes(tool)) return false;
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
  registerLibrary(server, env);
  registerReports(server, env);
  registerStyles(server, env);
  registerStart(server, env);
  registerAdvisor(server, env);
  return server;
}
