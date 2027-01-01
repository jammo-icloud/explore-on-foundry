// A minimal MCP client for our own scripts and the viewer (streamable HTTP, one session).
//
//   const mcp = await connect('viewer');   // through the MCP gateway as viewer-mcp while one is on
//   await mcp.call('tools/call', { name: 'show_map', arguments: {...} });
//
// Where it connects:
// - a gateway is on (.deploy/mcp-gateway/on, docs/gateway-hook.md), or VIA=gateway: the gateway,
//   as principal <who>-mcp (Authorization: Bearer, from .deploy/mcp-gateway/<who>-mcp-token);
// - otherwise, or VIA=direct: the Function directly, with the signed-in user's Entra token (az).
// Never prints a token or key.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gateway, gatewayName, gatewayOn, gatewayToken } from './gateway-hook.mjs';
import { STATE } from './install.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const az = (...a) => execFileSync('az', a, { encoding: 'utf8', env: { ...process.env, PYTHONWARNINGS: 'ignore' }, stdio: ['ignore', 'pipe', 'ignore'] }).trim();

// The build's resource group: RG, else .deploy/settings.env (written by up.sh), else the default.
export function resourceGroup() {
  if (process.env.RG) return process.env.RG;
  const f = join(STATE, 'settings.env');
  const m = existsSync(f) && readFileSync(f, 'utf8').match(/^RG=(.+)$/m);
  return m ? m[1].trim() : 'rg-explore-foundry';
}

// app: 'tools' (the wells, earthquake, document and map tools) or 'copilot' (what Copilot sees, with ask_advisor).
export function target(who = 'viewer', app = 'tools') {
  // Through the gateway while one is on, or when asked to with VIA=gateway; otherwise straight to the Function.
  const viaGateway = process.env.VIA ? process.env.VIA === 'gateway' : gatewayOn();
  const token = viaGateway && gateway() ? gatewayToken(who) : null;
  if (token) return { url: gateway().url, headers: { Authorization: `Bearer ${token}` }, via: `${gatewayName()} as ${who}-mcp` };
  const out = JSON.parse(readFileSync(join(STATE, 'outputs.json'), 'utf8'));
  // The signed-in user's Entra token for the endpoint, through the Azure CLI (a pre-authorized client).
  const userToken = az('account', 'get-access-token', '--scope', `${out.mcpAudience.value}/user_impersonation`, '--query', 'accessToken', '-o', 'tsv');
  return { url: (app === 'copilot' ? out.mcpEndpoint : out.toolsEndpoint).value, headers: { Authorization: `Bearer ${userToken}` }, via: `the ${app} app directly, signed in with Entra (no gateway)` };
}

export async function connect(who = 'viewer', clientName = 'explore-viewer', app = 'tools') {
  const t = target(who, app);
  let session = null;
  let id = 0;
  async function post(method, params, notify = false) {
    const res = await fetch(t.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(session ? { 'Mcp-Session-Id': session } : {}), ...t.headers },
      body: JSON.stringify(notify ? { jsonrpc: '2.0', method, params } : { jsonrpc: '2.0', id: ++id, method, params }),
    });
    session = res.headers.get('mcp-session-id') ?? session;
    const text = await res.text();
    if (notify) return null;
    const data = text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('');
    let body;
    try { body = JSON.parse(data || text); } catch { throw new Error(`${method}: HTTP ${res.status}, not JSON: ${text.slice(0, 200)}`); }
    return { status: res.status, body };
  }
  const init = await post('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: clientName, version: '1' } });
  if (init.status !== 200 || init.body.error) throw new Error(`initialize via ${t.via}: HTTP ${init.status} ${JSON.stringify(init.body.error ?? '')}`);
  await post('notifications/initialized', {}, true);
  return {
    via: t.via,
    /** The JSON-RPC body: { result } or { error }. */
    async call(method, params) { return (await post(method, params)).body; },
  };
}
