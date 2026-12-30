import { app, HttpRequest, HttpResponseInit, InvocationContext } from '@azure/functions';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { ToolEnv } from '../mcp/env';
import { buildServer, PROFILES } from '../mcp/server';
import { TICKET_HEADER } from '../core/tickets';
import { principalFrom } from '../lib/identity';
import { queueOut } from '../lib/ingest-queue';
import { liveTickets } from '../lib/live';
import { refuse } from './auth';

// The MCP endpoint: POST /api/mcp, streamable HTTP without sessions (each request builds its own
// server), JSON responses. Microsoft 365 Copilot, Foundry agents, our scripts and any other MCP
// client call it here.
//
// Who may call is decided in front of this code, by the Function app's built-in authentication
// (App Service authentication with Microsoft Entra ID, infra/main.bicep): a caller needs an Entra
// token for this server, from an allowed client (Copilot on one app, the Foundry project's
// managed identity on the other, and the Azure CLI on both). Deployed without that authentication, this endpoint refuses everything rather
// than run open. Locally (Core Tools) there is no authentication.

function caller(req: HttpRequest): string | null {
  return req.headers.get('x-ms-client-principal-name') || req.headers.get('x-ms-client-principal-id') || null;
}

function userToken(req: HttpRequest): string | null {
  const bearer = req.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  return bearer ?? req.headers.get('x-ms-token-aad-access-token') ?? null;
}

/** The signed-in person. Only when an app calls as itself does a ticket count: that is Foundry, answering someone. */
async function person(req: HttpRequest) {
  const who = principalFrom(req.headers), ticket = req.headers.get(TICKET_HEADER);
  return who ?? (ticket && ticket !== 'none' && req.headers.get('x-ms-client-principal') ? liveTickets().redeem(ticket) : null);
}

app.http('mcp', {
  route: 'mcp',
  methods: ['GET', 'POST', 'DELETE'],
  authLevel: 'anonymous', // App Service authentication decides, before this code runs
  extraOutputs: [queueOut],
  handler: async (req: HttpRequest, c: InvocationContext): Promise<HttpResponseInit> => {
    const no = refuse(req, c);
    if (no) return no;

    // No sessions, so nothing to stream or end. A GET would open an event stream that never closes,
    // and each would hold one of the instance's few request slots (4 at 512 MB) until every tool call
    // queues behind them. The MCP spec has a server without that stream answer 405.
    if (req.method !== 'POST') return { status: 405, headers: { Allow: 'POST' }, jsonBody: { jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed: this server has no event stream or sessions. Use POST.' }, id: null } };

    const queued: object[] = [];
    const env: ToolEnv = {
      log: (m) => c.log(m),
      warn: (m, d) => c.warn(m, d ?? ''),
      error: (m, d) => c.error(m, d ?? ''),
      enqueue: (msgs) => { queued.push(...msgs); },
      userToken: userToken(req),
      caller: caller(req),
      who: await person(req),
    };
    const profile = new URL(req.url).searchParams.get('profile');
    if (profile && !PROFILES[profile]) return { status: 400, jsonBody: { error: 'unknown_profile', profiles: Object.keys(PROFILES) } };
    const server = buildServer(env, profile, process.env.APP_ROLE);
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    try {
      const body = await req.text();
      const res = await transport.handleRequest(new Request(req.url, { method: req.method, headers: req.headers, body }));
      if (queued.length) c.extraOutputs.set(queueOut, queued);
      const headers: Record<string, string> = {};
      res.headers.forEach((v, k) => { headers[k] = v; });
      return { status: res.status, headers, body: await res.text() };
    } finally {
      await transport.close();
      await server.close();
    }
  },
});
