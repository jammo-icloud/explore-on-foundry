// Run the same question set through Foundry's own cloud evaluation, for comparison
// with eval.mjs. Foundry calls the agent itself, then scores each answer with
// LLM judges (the built-in agent evaluators), using our model deployment as judge.
//
//   node scripts/foundry-eval.mjs [--version N]
//
// Only single-turn cases are sent (the target template takes one query). The
// evaluation stays in the project, so it shows under Evaluations in the portal.
// Cost: the agent's tokens plus the judges' tokens, at the model's normal rates.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGENT_NAME, call } from './agent.mjs';
import { STATE } from './install.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const version = args.includes('--version') ? args[args.indexOf('--version') + 1] : undefined;
const model = JSON.parse(readFileSync(join(STATE, 'outputs.json'), 'utf8')).modelDeploymentName.value;
const set = JSON.parse(readFileSync(join(root, 'evals/seismic.json'), 'utf8'));
const cases = set.cases.filter((c) => c.turns.length === 1);

const judge = (name, response, extra = {}) => ({
  type: 'azure_ai_evaluator',
  name,
  evaluator_name: `builtin.${name}`,
  initialization_parameters: { model },
  data_mapping: { query: '{{item.query}}', response, ...extra },
});

const { json: ev } = await call('POST', '/openai/v1/evals', {
  name: `${AGENT_NAME} question set${version ? ` (v${version})` : ''}`,
  data_source_config: {
    type: 'custom',
    item_schema: { type: 'object', properties: { id: { type: 'string' }, query: { type: 'string' } }, required: ['query'] },
    include_sample_schema: true,
  },
  testing_criteria: [
    judge('task_adherence', '{{sample.output_items}}'),
    judge('intent_resolution', '{{sample.output_text}}'),
    // Without this mapping every case errors with "Tool definitions input is required",
    // even though the target is the agent and Foundry knows its tools.
    judge('tool_call_accuracy', '{{sample.output_items}}', { tool_definitions: '{{sample.tool_definitions}}' }),
  ],
});
console.log(`eval ${ev.id}`);

const { json: run } = await call('POST', `/openai/v1/evals/${ev.id}/runs`, {
  name: `${AGENT_NAME}${version ? `:${version}` : ''} ${new Date().toISOString().slice(0, 16)}`,
  data_source: {
    type: 'azure_ai_target_completions',
    source: { type: 'file_content', content: cases.map((c) => ({ item: { id: c.id, query: c.turns[0] } })) },
    input_messages: {
      type: 'template',
      template: [{ type: 'message', role: 'user', content: { type: 'input_text', text: '{{item.query}}' } }],
    },
    target: { type: 'azure_ai_agent', name: AGENT_NAME, ...(version ? { version: String(version) } : {}) },
  },
});
console.log(`run  ${run.id} (${cases.length} cases)`);

const started = Date.now();
let r = run;
while (!['completed', 'failed', 'canceled'].includes(r.status)) {
  await new Promise((res) => setTimeout(res, 15_000));
  r = (await call('GET', `/openai/v1/evals/${ev.id}/runs/${run.id}`)).json;
  process.stderr.write(`  ${r.status} ${Math.round((Date.now() - started) / 1000)}s ${JSON.stringify(r.result_counts ?? {})}\n`);
}
if (r.status !== 'completed') { console.error(JSON.stringify(r.error ?? r, null, 2).slice(0, 2000)); process.exit(1); }

const { json: items } = await call('GET', `/openai/v1/evals/${ev.id}/runs/${run.id}/output_items?limit=100`);
const rows = (items.data ?? []).map((it) => ({
  id: it.datasource_item?.id,
  results: Object.fromEntries((it.results ?? []).map((x) => [x.name, {
    passed: x.passed, score: x.score, label: x.label ?? null,
    reason: x.reason ?? x.sample?.reason ?? x.properties?.reason ?? null,
  }])),
}));
for (const row of rows.sort((a, b) => cases.findIndex((c) => c.id === a.id) - cases.findIndex((c) => c.id === b.id))) {
  const cells = Object.entries(row.results).map(([n, x]) => `${n}=${x.passed === undefined ? '?' : x.passed ? 'pass' : 'FAIL'}${x.score !== undefined && x.score !== null ? `(${x.score})` : ''}`);
  console.log(`  ${String(row.id).padEnd(16)} ${cells.join('  ')}`);
}
console.log(`\nper criterion: ${JSON.stringify(r.per_testing_criteria_results ?? r.result_counts)}`);
if (r.report_url) console.log(`portal: ${r.report_url}`);

const file = join(root, 'docs/runs', `foundry-eval-${AGENT_NAME}-v${version ?? 'latest'}-${new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-')}.json`);
writeFileSync(file, JSON.stringify({ eval_id: ev.id, run: r, rows, raw_items: items.data }, null, 2));
console.log(`results: ${file.slice(root.length + 1)}`);
