// The Explore viewer: ask the Foundry agent, and see its map.
//
//   node viewer/server.mjs [--agent NAME]   then open http://127.0.0.1:8797
//
// Foundry's playground can't render an MCP Apps widget, so this page is a small MCP Apps
// host for the agent's answers:
// 1. Your question goes to the Foundry agent (scripts/agent.mjs, your Entra sign-in).
// 2. When the agent called show_map, the page puts the widget in a sandboxed frame on a
//    second origin (http://localhost:8798), fetched with resources/read and served with
//    the CSP the resource declares, and hands it show_map's input and result over the MCP
//    Apps protocol.
// 3. The widget then asks this host to call map_data (an app-only tool) for the full map.
//    This server makes that call as its own MCP client: principal viewer-mcp through the MCP
//    gateway while one is on (docs/gateway-hook.md), allowed to call map_data and read the widget only.
//
// Both ports listen on loopback only. Never prints a token or key.

import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGENTS, call, respond } from '../scripts/agent.mjs';
import { connect } from '../scripts/mcp-client.mjs';
import { gateway, gatewayOn } from '../scripts/gateway-hook.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const APP_PORT = Number(process.env.VIEWER_PORT ?? 8797);
const SANDBOX_PORT = APP_PORT + 1;
const argAgent = process.argv.indexOf('--agent');
// The default agent follows the mode: the gateway's while one is on, Foundry's own otherwise.
const gwAgent = gateway()?.agent?.name;
let agent = argAgent > 0 ? process.argv[argAgent + 1] : gatewayOn() && gwAgent && AGENTS[gwAgent] ? gwAgent : 'operator-advisor';
const WIDGET_URI = 'ui://explore/map.html';

let mcp = null;
const mcpClient = async () => (mcp ??= await connect('viewer', 'explore-viewer'));
let conversationId = null;

async function newConversation() {
  if (conversationId) await call('DELETE', `/openai/v1/conversations/${conversationId}`, undefined, { allow404: true }).catch(() => {});
  conversationId = (await call('POST', '/openai/v1/conversations', {})).json.id;
}

const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
const readBody = (req) => new Promise((ok) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { try { ok(JSON.parse(b || '{}')); } catch { ok({}); } }); });

// ---------- the app: page, agent, map data ----------
createServer(async (req, res) => {
  try {
    if (req.method === 'GET' && (req.url === '/' || req.url === '/index.html')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(readFileSync(join(here, 'index.html'), 'utf8').replaceAll('__SANDBOX__', `http://localhost:${SANDBOX_PORT}`));
    }
    if (req.method === 'GET' && req.url === '/api/info') {
      return json(res, 200, { agent, agents: Object.keys(AGENTS).filter((a) => a.startsWith('operator')), via: (await mcpClient()).via });
    }
    if (req.method === 'POST' && req.url === '/api/agent') {
      const { name } = await readBody(req);
      if (!AGENTS[name]) return json(res, 400, { error: `unknown agent ${name}` });
      agent = name; await newConversation();
      return json(res, 200, { agent });
    }
    if (req.method === 'POST' && req.url === '/api/reset') { await newConversation(); return json(res, 200, { ok: true }); }
    if (req.method === 'POST' && req.url === '/api/ask') {
      const { question } = await readBody(req);
      if (!conversationId) await newConversation();
      const turn = await respond(String(question ?? '').slice(0, 2000), { conversation: conversationId, agent, approve: 'deny' });
      const calls = turn.tools.filter((t) => t.kind === 'call');
      return json(res, 200, {
        answer: turn.answer, agent: `${turn.agent?.name}:${turn.agent?.version}`, ms: turn.ms, tokens: turn.usage?.total_tokens,
        calls: calls.map((c) => ({ name: c.name, arguments: c.arguments, error: c.error ? String(c.error.message ?? JSON.stringify(c.error)).slice(0, 300) : null, output: String(c.output ?? '').slice(0, 400) })),
        approvals: turn.tools.filter((t) => t.kind === 'approval_request').map((a) => ({ name: a.name, decision: a.decision })),
        map: calls.filter((c) => c.name === 'show_map' && !c.error).map((c) => ({ arguments: c.arguments, output: String(c.output ?? '') })).pop() ?? null,
      });
    }
    if (req.method === 'POST' && req.url === '/api/tool') {
      // The widget's tools/call, proxied. Only the app-only map tool; the agent's tools stay the agent's.
      const { name, arguments: args } = await readBody(req);
      if (name !== 'map_data' && name !== 'map_picture') return json(res, 200, { error: { code: -32601, message: `this host lets the widget call map_data and map_picture only, not ${name}` } });
      const m = await mcpClient();
      return json(res, 200, { via: m.via, ...(await m.call('tools/call', { name, arguments: args ?? {} })) });
    }
    json(res, 404, { error: 'not found' });
  } catch (err) {
    json(res, 500, { error: err.message });
  }
}).listen(APP_PORT, '127.0.0.1', () => console.log(`Explore viewer: http://127.0.0.1:${APP_PORT}  (agent ${agent})`));

// ---------- the sandbox origin: the widget, as the MCP server declares it ----------
createServer(async (req, res) => {
  try {
    if (req.method !== 'GET' || !req.url.startsWith('/widget')) { res.writeHead(404); return res.end(); }
    const body = await (await mcpClient()).call('resources/read', { uri: WIDGET_URI });
    if (body.error || !body.result?.contents?.[0]?.text) {
      res.writeHead(502, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(`<p style="font:13px sans-serif;padding:16px">The widget wasn't served: ${JSON.stringify(body.error ?? 'no content').replace(/</g, '&lt;')}</p>`);
    }
    const content = body.result.contents[0];
    // MCP Apps puts the CSP in the resource's _meta.ui. The Azure Functions host returns it on
    // resources/list but not on resources/read (seen 2026-11-19), so fall back to the listing.
    let csp = content._meta?.ui?.csp;
    if (!csp) {
      const list = await (await mcpClient()).call('resources/list', {});
      csp = (list.result?.resources ?? []).find((r) => r.uri === WIDGET_URI)?._meta?.ui?.csp ?? {};
    }
    const src = (list) => (list ?? []).join(' ');
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      // The resource's declared CSP (MCP Apps: connectDomains -> connect-src, resourceDomains -> script/style/img/font),
      // as strict as the hosts we've seen (VS Code): no blob: and no workers, so a widget that
      // needs them fails here too, not only in Copilot or VS Code.
      'content-security-policy': [
        `default-src 'none'`,
        `script-src 'unsafe-inline' ${src(csp.resourceDomains)}`,
        `style-src 'unsafe-inline' ${src(csp.resourceDomains)}`,
        `img-src data: ${src(csp.resourceDomains)}`,
        `font-src data: ${src(csp.resourceDomains)}`,
        `connect-src ${src(csp.connectDomains)}`,
        `worker-src 'none'`,
        `object-src 'none'`,
      ].join('; '),
    });
    res.end(content.text);
  } catch (err) {
    res.writeHead(500); res.end(String(err.message));
  }
}).listen(SANDBOX_PORT, 'localhost', () => console.log(`  widget sandbox origin: http://localhost:${SANDBOX_PORT}`));

process.on('SIGINT', async () => { if (conversationId) await call('DELETE', `/openai/v1/conversations/${conversationId}`, undefined, { allow404: true }).catch(() => {}); process.exit(0); });
