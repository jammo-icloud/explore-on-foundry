// The gateway hook: how any MCP gateway is put between Foundry and the tools without
// changing this demo. A gateway's own scripts write .deploy/mcp-gateway/; this demo only
// reads it. The contract is docs/gateway-hook.md.
//
//   .deploy/mcp-gateway/gateway.json    who the gateway is and where (below)
//   .deploy/mcp-gateway/on              present while every MCP call must go through it
//   .deploy/mcp-gateway/<who>-mcp-token a bearer token per caller (foundry, viewer, …)
//
// gateway.json:
//   { "name": "Example gateway",                  shown in the demo's output
//     "url": "https://gw.example/v1/mcp",         the gateway's MCP endpoint
//     "connection": "example-gateway",            the Foundry project connection that holds Foundry's token
//     "agent": { "name": "operator-advisor-gw",   optional: the operator agent, pointed at the gateway
//                "description": "…", "addendum": "text added to the operator's instructions" },
//     "decisions": { "held": "regex", "refused": "regex", "prefix": "regex",
//                    "approval_id": "regex with one group", "record": "regex with one group" },
//     "hints": ["lines the demo prints while the gateway is on"] }
//
// Never prints a token.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { STATE } from './install.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const HOOK_DIR = join(STATE, 'mcp-gateway');

let cached;
// The gateway's description, or null when none is set up.
export function gateway() {
  if (cached !== undefined) return cached;
  const f = join(HOOK_DIR, 'gateway.json');
  cached = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;
  return cached;
}

// True while every MCP call must go through the gateway.
export const gatewayOn = () => Boolean(gateway()) && existsSync(join(HOOK_DIR, 'on'));
export const gatewayName = () => gateway()?.name ?? 'the gateway';

// A caller's bearer token for the gateway, or null.
export function gatewayToken(who) {
  const f = join(HOOK_DIR, `${who}-mcp-token`);
  return existsSync(f) ? readFileSync(f, 'utf8').trim() : null;
}

// How the gateway words a call it stopped. A gateway answers a held or refused call with an
// error (or an isError result); these patterns tell the demo which is which. The defaults
// are generic; a gateway's gateway.json can name its own.
const DEFAULTS = {
  held: 'require_approval|held for approval|approval required',
  refused: '\\bdeny\\b|denied|refus|not allowed|forbidden',
  prefix: null,
  approval_id: 'approval[_ ]id["\':\\s]*([0-9a-f-]{8,})',
  record: null,
};
// The defaults ignore case. A gateway's own patterns are used exactly as written (no flags).
export function decisionPatterns() {
  const own = gateway()?.decisions ?? {};
  const re = (k) => {
    if (k in own) return own[k] ? new RegExp(own[k]) : null;
    return DEFAULTS[k] ? new RegExp(DEFAULTS[k], 'i') : null;
  };
  return { held: re('held'), refused: re('refused'), prefix: re('prefix'), approval_id: re('approval_id'), record: re('record') };
}
