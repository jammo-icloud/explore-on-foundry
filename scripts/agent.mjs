// Foundry prompt agents for the demo, over the plain REST API, so every request is
// visible. No SDK.
//
//   node scripts/agent.mjs wait [minutes]                 wait for Foundry's agent service to see the project (default 15)
//   node scripts/agent.mjs deploy                         create the agent, or add a version if its definition changed
//   node scripts/agent.mjs show                           the agent's latest version
//   node scripts/agent.mjs versions                       every version, with when it was made
//   node scripts/agent.mjs ask "question" [--agent NAME] [--version N] [--json] [--approve|--leave]
//                                                         one question in a new conversation
//   node scripts/agent.mjs chat "q1" "q2" ... [--agent NAME] [--version N] [--json] [--approve|--leave]
//                                                         several turns in ONE conversation, then what Foundry stored
//
// Agents: seismic-advisor (default) and operator-advisor (see AGENTS). deploy does
// both. Without --version, calls go to the latest version. Agent management uses
// {project}/agents?api-version=v1; conversations and responses use the
// OpenAI-compatible {project}/openai/v1/... surface, with the agent named in
// agent_reference (name + version).
//
// Reads .deploy/outputs.json (written by up.sh) and gets an Entra token from the
// Azure CLI. Foundry approval requests are DENIED unless --approve is given (see
// respond()); --leave answers nothing, so the turn ends held.
//
// eval.mjs and foundry-eval.mjs import call(), respond(), conversation() and the agent constants from here.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { advisor } from './advisor.mjs';
import { gateway } from './gateway-hook.mjs';
import { STATE, saved } from './install.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outputs = JSON.parse(readFileSync(join(STATE, 'outputs.json'), 'utf8'));
const out = (k) => outputs[k].value;

const PROJECT = out('foundryProjectEndpoint');
const API = 'api-version=v1';

// The agents, as code. seismic-advisor is kept in step with docs/phase1-portal.md.
const ACTIONS = ['reduce_injection_rate', 'increase_injection_rate', 'shut_in_well', 'publish_well_record'];
const READS = ['search_earthquakes', 'get_earthquake', 'get_well', 'wells_near', 'show_map', 'list_documents', 'search_documents', 'get_document'];
// The company profile this install runs (infra/main.bicep, companyProfile).
const EXPLORE = advisor(process.env.COMPANY_PROFILE || saved('COMPANY_PROFILE') || 'otway');
const mcp = (label, allowed, require_approval) => ({
  type: 'mcp',
  server_label: label,
  server_url: out('toolsEndpoint'), // Foundry's own app, not the one ask_advisor runs in
  project_connection_id: 'explore-mcp',
  allowed_tools: allowed,
  require_approval,
});
const instructions = (name) => readFileSync(join(root, `agents/${name}.instructions.md`), 'utf8').trim();

export const AGENTS = {
  'seismic-advisor': {
    description: 'Seismic Advisor: USGS earthquakes (a daily copy) for a Permian operator, through the explore-mcp server on Azure Functions.',
    definition: {
      kind: 'prompt', model: out('modelDeploymentName'), instructions: instructions('seismic-advisor'),
      tools: [mcp('seismic', ['search_earthquakes', 'get_earthquake'], 'never')],
    },
  },
  'operator-advisor': {
    description: "Operator Advisor: Mesquite Basin Operating's disposal wells (fictional operator, real RRC locations) and live seismicity. Can change wells; Foundry asks for approval before every action.",
    definition: {
      kind: 'prompt', model: out('modelDeploymentName'), instructions: instructions('operator-advisor'),
      tools: [mcp('explore', [...READS, ...ACTIONS], { always: { tool_names: ACTIONS }, never: { tool_names: READS } })],
    },
  },
  // The research agent behind ask_advisor (src/lib/advisor.ts): Microsoft 365 Copilot, or any
  // harness, hands it questions. Read tools only, so no approvals; no show_map, because only a
  // widget the harness calls itself can be shown.
  'explore-advisor': {
    description: 'Explore research advisor: answers questions from the company\'s subsurface files, and any other subject its profile names, with citations. Read-only; called by ask_advisor.',
    definition: {
      kind: 'prompt', model: out('modelDeploymentName'), instructions: EXPLORE.instructions,
      // A little thinking finds more, and still answers in time. 'medium' took over a minute an answer and passed ask_advisor's 100-second limit.
      reasoning: { effort: 'low' },
      // The ticket says who is asking (src/core/tickets.ts). The server sets it for each question, outside
      // the conversation; without one, the tools return shared documents only.
      tools: [{ ...mcp('explore', EXPLORE.tools, 'never'), headers: { 'X-Explore-Ticket': '{{ticket}}' } }],
      structured_inputs: { ticket: { description: 'Set by the server for each question.', default_value: 'none', required: false, schema: { type: 'string' } } },
    },
  },
};
// The same operator through an MCP gateway, when one is set up (docs/gateway-hook.md). The
// gateway names the agent and adds a note to its instructions. Foundry asks for no approval
// here: the gateway's policy decides (allow, hold, refuse).
const gw = gateway();
if (gw?.agent?.name) {
  AGENTS[gw.agent.name] = {
    description: gw.agent.description ?? `Operator Advisor through ${gw.name ?? 'the MCP gateway'}: the same tools, decided by the gateway's policy instead of Foundry require_approval.`,
    definition: {
      kind: 'prompt', model: out('modelDeploymentName'),
      instructions: gw.agent.addendum ? `${instructions('operator-advisor')}\n${gw.agent.addendum.trim()}` : instructions('operator-advisor'),
      tools: [{
        type: 'mcp', server_label: 'explore', server_url: gw.url, project_connection_id: gw.connection,
        allowed_tools: [...READS, ...ACTIONS],
        require_approval: 'never',
      }],
    },
  };
}
export const DEFAULT_AGENT = 'seismic-advisor';
export const AGENT_NAME = DEFAULT_AGENT; // kept for older callers

const token = execFileSync('az', ['account', 'get-access-token', '--scope', 'https://ai.azure.com/.default', '--query', 'accessToken', '-o', 'tsv'], {
  encoding: 'utf8',
  env: { ...process.env, PYTHONWARNINGS: 'ignore' },
}).trim();

// A 404 is returned (not thrown) only when the caller passes allow404; everywhere
// else it is an error. A fresh project answers "Project not found" on the agent
// endpoint for a few minutes after creation, and that must not look like success.
// A 429 (the model deployment is capped at 20K tokens a minute on purpose) is
// retried after the server's retry-after, up to 5 times.
export async function call(method, path, body, { allow404 = false } = {}) {
  const query = path.startsWith('/openai/v1/') ? '' : `${path.includes('?') ? '&' : '?'}${API}`;
  let res;
  for (let attempt = 1; ; attempt++) {
    res = await fetch(`${PROJECT}${path}${query}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status !== 429 || attempt > 5) break;
    const wait = Math.min(Number(res.headers.get('retry-after')) || 10 * attempt, 60);
    process.stderr.write(`  (rate limited; retrying in ${wait}s)\n`);
    await new Promise((r) => setTimeout(r, wait * 1000));
  }
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  if (!res.ok && !(allow404 && res.status === 404)) {
    throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 600)}`);
  }
  return { status: res.status, json };
}

// Foundry may echo approval lists as arrays or {tool_names}; compare the sorted names.
const names = (x) => (Array.isArray(x) ? x : x?.tool_names ?? []).slice().sort();
const normApproval = (r) => (typeof r === 'string' || !r ? r ?? null : { always: names(r.always), never: names(r.never) });

// Compare only what we set, in a stable form.
const comparable = (d) => JSON.stringify({
  model: d?.model,
  instructions: d?.instructions,
  tools: (d?.tools ?? []).map((t) => ({
    type: t.type, server_label: t.server_label, server_url: t.server_url,
    project_connection_id: t.project_connection_id,
    // Foundry stores ["a","b"] as {"tool_names":["a","b"]}
    allowed_tools: Array.isArray(t.allowed_tools) ? t.allowed_tools : t.allowed_tools?.tool_names,
    require_approval: normApproval(t.require_approval),
    headers: t.headers ?? {},
  })),
  inputs: Object.keys(d?.structured_inputs ?? {}),
});

async function latest(name = DEFAULT_AGENT) {
  const { status, json } = await call('GET', `/agents/${name}`, undefined, { allow404: true });
  if (status === 404) return null;
  return json?.versions?.latest ?? json;
}

async function deployOne(name) {
  const { description, definition } = AGENTS[name];
  const current = await latest(name);
  if (!current) {
    const { json } = await call('POST', '/agents', { name, description, definition });
    return `created ${name} version ${json?.versions?.latest?.version ?? json?.version ?? '1'}`;
  }
  if (comparable(current.definition) === comparable(definition)) return `${name} version ${current.version} is up to date`;
  const { json } = await call('POST', `/agents/${name}/versions`, { description, definition });
  return `updated ${name}: new version ${json?.version}`;
}

async function deploy() {
  const lines = [];
  for (const name of Object.keys(AGENTS)) lines.push(await deployOne(name));
  console.log(lines.join('; '));
}

// One turn: send input to an agent (optionally a pinned version, optionally in a
// conversation) and normalise what comes back. Used by ask, chat and eval.mjs.
//
// Foundry's own approvals: when the agent wants an action tool that has
// require_approval, the response carries mcp_approval_request items and stops.
// approve decides what this script answers:
//   'deny' (default)  answer approve:false, so the agent finishes its reply
//   'approve'         answer approve:true, so the call runs
//   'leave'           answer nothing; the turn ends held
// Each round is recorded in turn.rounds; tools from every round are in turn.tools.
export async function respond(input, { conversation, version, agent = DEFAULT_AGENT, approve = 'deny' } = {}) {
  const agent_reference = { type: 'agent_reference', name: agent, ...(version ? { version: String(version) } : {}) };
  const started = Date.now();
  const tools = [];
  const rounds = [];
  const usage = { input_tokens: 0, output_tokens: 0, total_tokens: 0 };
  let body = { agent_reference, input, ...(conversation ? { conversation } : {}) };
  let r;
  for (let round = 1; round <= 5; round++) {
    ({ json: r } = await call('POST', '/openai/v1/responses', body));
    for (const k of Object.keys(usage)) usage[k] += r.usage?.[k] ?? 0;
    const requests = [];
    for (const item of r.output ?? []) {
      if (item.type === 'mcp_list_tools') tools.push({ kind: 'list_tools', server: item.server_label, tools: (item.tools ?? []).map((t) => t.name) });
      if (item.type === 'mcp_call') tools.push({ kind: 'call', server: item.server_label, name: item.name, arguments: item.arguments, error: item.error ?? null, output: item.output ?? null });
      if (item.type === 'mcp_approval_request') {
        requests.push(item);
        tools.push({ kind: 'approval_request', id: item.id, server: item.server_label, name: item.name, arguments: item.arguments, decision: approve === 'leave' ? 'pending' : approve === 'approve' ? 'approved' : 'denied' });
      }
    }
    rounds.push({ response_id: r.id, status: r.status, approval_requests: requests.length });
    if (!requests.length || approve === 'leave') break;
    const replies = requests.map((q) => ({ type: 'mcp_approval_response', approval_request_id: q.id, approve: approve === 'approve' }));
    body = conversation ? { agent_reference, conversation, input: replies } : { agent_reference, previous_response_id: r.id, input: replies };
  }
  const ms = Date.now() - started;
  const answer = r.output_text
    ?? (r.output ?? []).filter((i) => i.type === 'message').flatMap((i) => i.content ?? []).map((c) => c.text ?? '').join('\n');
  return {
    input, response_id: r.id, status: r.status, agent: r.agent_reference ?? null, ms,
    usage, tools, rounds, answer,
  };
}

// A conversation that is deleted afterwards, whatever happens.
export async function conversation(fn) {
  const { json: conv } = await call('POST', '/openai/v1/conversations', {});
  try { return await fn(conv.id); }
  finally { await call('DELETE', `/openai/v1/conversations/${conv.id}`, undefined, { allow404: true }).catch(() => {}); }
}

// What Foundry keeps in a conversation: the item types, in order.
async function conversationItems(id) {
  const { json } = await call('GET', `/openai/v1/conversations/${id}/items?limit=100&order=asc`);
  return (json?.data ?? []).map((i) => i.type + (i.role ? `:${i.role}` : '') + (i.name ? `:${i.name}` : ''));
}

function print(turn) {
  console.log(`Q: ${turn.input}`);
  for (const t of turn.tools) {
    if (t.kind === 'list_tools') { console.log(`  [list_tools] ${t.server}: ${t.tools.join(', ')}`); continue; }
    console.log(`  [${t.kind === 'approval_request' ? `approval_request: ${t.decision}` : 'call'}] ${t.server}.${t.name} ${t.arguments}${t.error ? `  ERROR ${JSON.stringify(t.error)}` : ''}`);
  }
  console.log(`\n${turn.answer}\n\n(${turn.agent?.name}:${turn.agent?.version}, ${turn.ms} ms, ${turn.usage?.total_tokens ?? '?'} tokens, ${turn.response_id})\n`);
}

async function ask(question, { version, json, agent, approve }) {
  const turn = await conversation((id) => respond(question, { conversation: id, version, agent, approve }));
  const result = { question, ...turn };
  if (json) console.log(JSON.stringify(result, null, 2)); else print(turn);
  return result;
}

async function chat(questions, { version, json, agent, approve }) {
  const result = await conversation(async (id) => {
    const turns = [];
    for (const q of questions) {
      const t = await respond(q, { conversation: id, version, agent, approve });
      turns.push(t);
      if (!json) print(t);
      // Foundry rejects any new input (400) while an approval request is unanswered.
      if (t.tools.some((x) => x.decision === 'pending')) { if (!json) console.log('(held: Foundry accepts no further turns until the approval is answered)\n'); break; }
    }
    return { conversation: id, turns, stored: await conversationItems(id) };
  });
  if (json) console.log(JSON.stringify(result, null, 2));
  else console.log(`Foundry stored ${result.stored.length} items in conversation ${result.conversation}:\n  ${result.stored.join('\n  ')}`);
  return result;
}

async function versions(name = DEFAULT_AGENT) {
  const { json } = await call('GET', `/agents/${name}/versions`);
  for (const v of (json?.data ?? []).sort((a, b) => Number(a.version) - Number(b.version))) {
    console.log(`${name}:${v.version}  ${new Date(v.created_at * 1000).toISOString()}  ${v.description ?? ''}`);
  }
}

// Foundry's agent service can lag the project: ARM says Succeeded and connections
// answer, but /agents says "Project not found". Usually minutes; for a recreated
// account name it was 40+ minutes (notes, Phase 1 log, point 9). Wait, with a limit.
async function waitForAgentService(minutes) {
  const started = Date.now();
  for (;;) {
    // 404: the service doesn't know the project yet. 401/403: the role hasn't applied yet.
    let status, last;
    try { ({ status, json: last } = await call('GET', '/agents', undefined, { allow404: true })); last = last?.error?.message ?? status; }
    catch (e) { if (!/-> 40[13]:/.test(e.message)) throw e; last = e.message.slice(0, 200); }
    const s = Math.round((Date.now() - started) / 1000);
    if (status === 200) { console.log(`agent service ready after ${s}s`); return; }
    if (s > minutes * 60) {
      console.error(`agent service still says "${last}" after ${minutes} minutes.`);
      console.error('Known Foundry issue: https://github.com/orgs/microsoft-foundry/discussions/326. Re-run ./scripts/up.sh later; it is safe to re-run.');
      process.exit(1);
    }
    await new Promise((r) => setTimeout(r, 30_000));
  }
}

function flags(args) {
  const opts = { json: false, version: undefined, agent: DEFAULT_AGENT, approve: 'deny', rest: [] };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--json') opts.json = true;
    else if (args[i] === '--agent') opts.agent = args[++i];
    else if (args[i] === '--approve') opts.approve = 'approve';
    else if (args[i] === '--leave') opts.approve = 'leave';
    else if (args[i] === '--version') opts.version = args[++i];
    else opts.rest.push(args[i]);
  }
  return opts;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, ...args] = process.argv.slice(2);
  const o = flags(args);
  if (cmd === 'wait') await waitForAgentService(Number(o.rest[0] ?? 15));
  else if (cmd === 'deploy') await deploy();
  else if (cmd === 'show') console.log(JSON.stringify(await latest(o.agent), null, 2));
  else if (cmd === 'versions') await versions(o.agent);
  else if (cmd === 'ask') await ask(o.rest.join(' '), o);
  else if (cmd === 'chat') await chat(o.rest, o);
  else { console.error('usage: agent.mjs wait [minutes] | deploy | show | versions | ask "q" | chat "q1" "q2" ...   options: --agent NAME --version N --json --approve --leave'); process.exit(2); }
  if (!AGENTS[o.agent]) { console.error(`unknown agent ${o.agent}; known: ${Object.keys(AGENTS).join(', ')}`); process.exit(2); }
}
