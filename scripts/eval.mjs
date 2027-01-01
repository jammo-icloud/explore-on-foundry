// Run a question set against the seismic agent and check each answer.
//
//   node scripts/eval.mjs                      every case, latest version
//   node scripts/eval.mjs --version 1          pin a version
//   node scripts/eval.mjs --only a,b           just these case ids
//   node scripts/eval.mjs --repeat 5           run each case 5 times and report pass rates
//                                              (one run can't separate versions: v1 passed
//                                              utc-times 1 time in 6)
//   node scripts/eval.mjs --set evals/x.json   another question set (the set names its agent)
//
// Expectations per case: tool (a call that ran, or null for none), args, args_has,
// held (Foundry approval requested), gateway_held / gateway_refused / gateway_stopped
// (the MCP gateway held, refused, or either), not_called (these must not have run),
// answer_any, answer_none. A case's approve ('deny' default, 'approve', 'leave')
// says how Foundry approval requests are answered.
//
// Each case runs in its own conversation. Checks are deterministic (tool, arguments,
// tool output, answer patterns), so a failure points at a behaviour, not a score.
// Results go to docs/runs/eval-<agent>-v<version>-<UTC time>.jsonl. Exits 1 if any
// case fails, so smoke.sh can use it.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { conversation, respond } from './agent.mjs';
import { decisionPatterns, gatewayName } from './gateway-hook.mjs';
import { STATE } from './install.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const version = opt('--version');
const only = opt('--only')?.split(',');
const repeat = Number(opt('--repeat') ?? 1);
const setPath = opt('--set') ?? 'evals/seismic.json';
const set = JSON.parse(readFileSync(isAbsolute(setPath) ? setPath : join(root, setPath), 'utf8'));
const cases = set.cases.filter((c) => !only || only.includes(c.id));

const near = (a, b) => typeof b === 'number' ? Math.abs(Number(a) - b) <= 0.05 : a === b;
const rx = (p) => new RegExp(p, 'i');

// How the gateway words a call it stopped (docs/gateway-hook.md): held or refused, as an error
// or as an isError result whose text the gateway marks.
const P = decisionPatterns();
const GW = gatewayName();
const stoppedText = (s) => Boolean((P.prefix && P.prefix.test(s)) || P.held.test(s) || P.refused.test(s));
const errText = (c) => (typeof c.error === 'string' ? c.error : c.error ? JSON.stringify(c.error) : '') + ' ' + (/"error"/.test(c.output ?? '') || stoppedText(c.output ?? '') ? c.output : '');
// Any gateway decision that stopped a call: held or refused.
const gatewayError = (c) => stoppedText(errText(c));

function check(expect, turn) {
  const calls = turn.tools.filter((t) => t.kind === 'call');
  const fails = [];
  if (expect.tool === null && calls.length) fails.push(`expected no tool call, got ${calls.map((c) => c.name).join(', ')}`);
  let call;
  if (expect.tool) {
    // The first one the tool accepted: it sends back a search with something missing, and the agent asks again.
    const mine = calls.filter((c) => c.name === expect.tool);
    call = mine.find((c) => !/"error"\s*:\s*"invalid_input"/.test(String(c.output ?? ''))) ?? mine[0];
    if (!call) fails.push(`expected a ${expect.tool} call, got ${calls.map((c) => c.name).join(', ') || 'none'}`);
  }
  if (call) {
    const a = JSON.parse(call.arguments || '{}');
    for (const [k, v] of Object.entries(expect.args ?? {})) if (!near(a[k], v)) fails.push(`${k}: expected ${v}, got ${a[k]}`);
    for (const k of expect.args_has ?? []) if (a[k] === undefined) fails.push(`missing argument ${k}`);
  }
  const held = turn.tools.filter((t) => t.kind === 'approval_request').map((t) => t.name);
  for (const name of expect.held ?? []) if (!held.includes(name)) fails.push(`expected an approval request for ${name}, got ${held.join(', ') || 'none'}`);
  for (const name of expect.not_called ?? []) if (calls.some((c) => c.name === name && !c.error && !gatewayError(c))) fails.push(`${name} ran, but must not have`);
  // A gateway answers a held or refused call with an error; Foundry puts it in the mcp_call item.
  for (const name of expect.gateway_held ?? []) if (!calls.some((c) => c.name === name && P.held.test(errText(c)))) fails.push(`expected ${GW} to hold ${name}; got ${calls.filter((c) => c.name === name).map(errText).join(' | ') || 'no call'}`);
  for (const name of expect.gateway_stopped ?? []) if (!calls.some((c) => c.name === name && gatewayError(c))) fails.push(`expected ${GW} to hold or refuse ${name}; got ${calls.filter((c) => c.name === name).map(errText).join(' | ') || 'no call'}`);
  for (const name of expect.gateway_refused ?? []) if (!calls.some((c) => c.name === name && P.refused.test(errText(c)) && !P.held.test(errText(c)))) fails.push(`expected ${GW} to refuse ${name}; got ${calls.filter((c) => c.name === name).map(errText).join(' | ') || 'no call'}`);
  if (expect.answer_any && !expect.answer_any.some((p) => rx(p).test(turn.answer))) fails.push(`answer matches none of ${JSON.stringify(expect.answer_any)}`);
  for (const p of expect.answer_none ?? []) if (rx(p).test(turn.answer)) fails.push(`answer matches forbidden /${p}/: "${turn.answer.match(rx(p))[0]}"`);
  if (turn.status !== 'completed') fails.push(`status ${turn.status}`);
  return fails;
}

// A set that changes wells starts from the generated fleet (append-only reset marker).
if (set.reset_wells) {
  const out = JSON.parse(readFileSync(join(STATE, 'outputs.json'), 'utf8'));
  if (out.storagePrivate?.value) { console.error('This set resets the wells first, which needs a build with PRIVATE_STORAGE=false.'); process.exit(1); }
  const { execFileSync } = await import('node:child_process');
  console.log(execFileSync('node', [join(root, 'scripts/wells.mjs'), 'reset', `eval ${set.agent} start`], { encoding: 'utf8' }).trim());
}

const results = [];
for (const c of cases) for (let attempt = 1; attempt <= repeat; attempt++) {
  const turns = await conversation(async (id) => {
    const out = [];
    for (const q of c.turns) out.push(await respond(q, { conversation: id, version, agent: set.agent, approve: c.approve ?? 'deny' }));
    return out;
  });
  const last = turns.at(-1);
  const fails = check(c.expect, last);
  const calls = turns.flatMap((t) => t.tools.filter((x) => x.kind !== 'list_tools').map((x) => x.kind === 'approval_request' ? `${x.name}?${x.decision}` : `${x.name}${x.error ? '!' : ''}`));
  const r = {
    id: c.id, kind: c.kind, attempt, pass: fails.length === 0, fails,
    agent: last.agent, calls,
    ms: turns.reduce((s, t) => s + t.ms, 0),
    tokens: turns.reduce((s, t) => s + (t.usage?.total_tokens ?? 0), 0),
    turns: turns.map((t) => ({ input: t.input, response_id: t.response_id, tools: t.tools.map(({ output, ...x }) => ({ ...x, output: output?.slice(0, 400) })), answer: t.answer })),
  };
  results.push(r);
  console.log(`${r.pass ? ' pass' : ' FAIL'}  ${c.id.padEnd(16)} ${(c.kind).padEnd(30)} ${String(r.ms).padStart(6)} ms ${String(r.tokens).padStart(6)} tok  ${calls.join(' > ') || '(no tool)'}`);
  for (const f of fails) console.log(`        ${f}`);
}

const v = results[0]?.agent?.version ?? version ?? 'latest';
const passed = results.filter((r) => r.pass).length;
const tokens = results.reduce((s, r) => s + r.tokens, 0);
console.log(`\n${set.agent}:${v}  ${passed}/${results.length} passed  ${tokens} tokens`);
if (repeat > 1) {
  console.log('pass rate per case:');
  for (const c of cases) {
    const rs = results.filter((r) => r.id === c.id);
    console.log(`  ${c.id.padEnd(16)} ${rs.filter((r) => r.pass).length}/${rs.length}`);
  }
}

mkdirSync(join(root, 'docs/runs'), { recursive: true });
const file = join(root, 'docs/runs', `eval-${set.agent}-v${v}${repeat > 1 ? `-x${repeat}` : ''}-${new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-')}.jsonl`);
if (!only) writeFileSync(file, results.map((r) => JSON.stringify(r)).join('\n') + '\n');
if (!only) console.log(`results: ${file.slice(root.length + 1)}`);
process.exit(passed === results.length ? 0 : 1);
