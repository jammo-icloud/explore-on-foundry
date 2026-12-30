import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { askAdvisor } from '../lib/advisor';
import { liveTickets } from '../lib/live';
import { run, type ToolEnv } from './env';

// ask_advisor: the harness (Microsoft 365 Copilot, or any MCP client) hands a research question to
// the Foundry agent, which does the reasoning with the read tools and answers with citations.
// The harness keeps the experience: it calls show_map itself, because a widget appears only for a
// tool the harness calls directly, and it asks the user before import_documents.

export function registerAdvisor(server: McpServer, env: ToolEnv): void {
  server.registerTool('ask_advisor', {
    title: 'Ask the operations advisor',
    description:
      'Ask the Explore operations advisor, an agent on Microsoft Foundry, a research question about the operator\'s disposal wells, ' +
      'nearby earthquakes, the imported permits and records, or the subsurface files (well logs and reports). It looks things up with its own tools and answers with citations ' +
      '(file, page) and whether facts are verified against the regulator\'s data. Use it for any question that needs data or documents. ' +
      'It can\'t change wells or show maps: call show_map yourself for where-and-when questions. Takes 10–60 seconds. Read-only.',
    inputSchema: { question: z.string().describe('The question, in the user\'s words, with any well ids, places or dates they gave.') },
    annotations: { readOnlyHint: true, openWorldHint: true },
  }, (a) => run(env, 'ask_advisor', async () => {
    if (!env.who) return askAdvisor(a.question);
    const tickets = liveTickets(), ticket = await tickets.issue(env.who);
    try { return await askAdvisor(a.question, ticket); } finally { await tickets.end(ticket); }
  }));
}
