import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { readAnswer } from '../src/lib/advisor';
import { checkLink, inboxName, shareId } from '../src/lib/sharepoint';
import type { ToolEnv } from '../src/mcp/env';
import { buildServer } from '../src/mcp/server';

// The MCP server as a client sees it, over an in-memory transport: no Functions host, no network.
async function connect(env: Partial<ToolEnv> = {}, profile?: string) {
  const queued: object[] = [];
  const server = buildServer({ log() {}, warn() {}, error() {}, enqueue: (m) => { queued.push(...m); }, userToken: null, caller: null, who: null, ...env }, profile);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1' });
  await Promise.all([server.connect(a), client.connect(b)]);
  return { client, queued };
}

test('every read is labelled read-only and every action is not, so Copilot asks only before actions', async () => {
  const { client } = await connect();
  const tools = (await client.listTools()).tools;
  const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
  const reads = ['search_earthquakes', 'get_earthquake', 'get_well', 'wells_near', 'show_map', 'map_data', 'map_picture', 'map_mesh', 'list_documents', 'search_documents', 'get_document', 'ask_advisor', 'search_subsurface', 'read_pages', 'calculate', 'subsurface_wells', 'review_data', 'load_status', 'list_findings', 'list_map_styles', 'get_started', 'file_questions'];
  const actions = ['reduce_injection_rate', 'increase_injection_rate', 'shut_in_well', 'import_documents', 'publish_well_record', 'share_document', 'delete_document', 'save_findings', 'delete_findings', 'create_report', 'remove_shared_document', 'approve_rule', 'undo_rule', 'load_store', 'save_map_style', 'delete_map_style', 'add_starter_set', 'answer_question'];
  assert.deepEqual(tools.map((t) => t.name).sort(), [...reads, ...actions].sort());
  for (const n of reads) assert.equal(byName[n].annotations?.readOnlyHint, true, n);
  for (const n of actions) assert.equal(byName[n].annotations?.readOnlyHint, false, n);
  assert.equal(byName.shut_in_well.annotations?.destructiveHint, true);
});

test('the map widget: show_map names it, map_data is for the app only, and the CSP comes back on read', async () => {
  const { client } = await connect();
  const tools = Object.fromEntries((await client.listTools()).tools.map((t) => [t.name, t]));
  assert.equal((tools.show_map._meta as any).ui.resourceUri, 'ui://explore/map.html');
  assert.deepEqual((tools.map_data._meta as any).ui.visibility, ['app']);
  const [listed] = (await client.listResources()).resources;
  assert.equal(listed.mimeType, 'text/html;profile=mcp-app');
  const read = await client.readResource({ uri: listed.uri });
  const csp = (read.contents[0]._meta as any)?.ui?.csp;
  assert.ok(csp, 'the CSP is on the read contents, where MCP Apps hosts look');
  assert.ok(csp.connectDomains.includes('https://atlas.microsoft.com'));
});

test('import_documents needs a SharePoint link and a signed-in user', async () => {
  const { client, queued } = await connect();
  const call = async (args: Record<string, unknown>) => JSON.parse(((await client.callTool({ name: 'import_documents', arguments: args })).content as any)[0].text);
  assert.equal((await call({ links: ' ' })).error, 'invalid_input');
  const r = await call({ links: 'https://contoso.sharepoint.com/:b:/s/explore/EaBcD?e=x1' });
  assert.equal(r.error, 'invalid_input');
  assert.match(r.message, /signed-in user/);
  assert.match((await call({ links: 'https://example.com/a.pdf' })).message, /only SharePoint/);
  assert.equal(queued.length, 0);
});

test('SharePoint links: Graph share ids, only tenant links, only PDFs', () => {
  const url = 'https://contoso.sharepoint.com/:b:/s/explore/EaBcD?e=x1';
  const id = shareId(url);
  assert.match(id, /^u![A-Za-z0-9_-]+$/);
  assert.equal(Buffer.from(id.slice(2).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'), url);
  assert.equal(checkLink(` ${url} `), url);
  assert.throws(() => checkLink('http://contoso.sharepoint.com/x'), /only SharePoint/);
  assert.throws(() => checkLink('https://sharepoint.com.evil.example/x'), /only SharePoint/);
  assert.equal(inboxName('Shared Documents/W-14 permit (2014).pdf'), 'W-14 permit (2014).pdf');
  assert.throws(() => inboxName('notes.docx'), /only PDF files, LAS well logs and GOCAD/);
});

test('ask_advisor returns the Foundry agent\'s answer, version and the tools it used', () => {
  const a = readAnswer({
    status: 'completed', agent_reference: { name: 'explore-advisor', version: '3' }, usage: { total_tokens: 2100 },
    output: [
      { type: 'mcp_list_tools' },
      { type: 'mcp_call', name: 'search_documents', arguments: '{"query":"max pressure","well_id":"SWD-034"}' },
      { type: 'message', content: [{ text: 'The permitted maximum is 6,000 psi (5-56951_56947.pdf, page 13), verified.' }] },
    ],
  }, 'explore-advisor', 4200);
  assert.equal(a.version, '3');
  assert.deepEqual(a.tools_used.map((t) => t.name), ['search_documents']);
  assert.match(a.answer, /6,000 psi/);
  assert.equal(a.tokens, 2100);
});

test('the copilot profile offers the advisor, the map and document import, and hides the well actions', async () => {
  const { client } = await connect({}, 'copilot');
  const names = (await client.listTools()).tools.map((t) => t.name).sort();
  assert.deepEqual(names, ['add_starter_set', 'answer_question', 'approve_rule', 'ask_advisor', 'create_report', 'delete_document', 'delete_findings', 'delete_map_style', 'file_questions', 'get_started', 'import_documents', 'list_documents', 'list_findings', 'list_map_styles', 'load_status', 'load_store', 'map_data', 'map_mesh', 'map_picture', 'remove_shared_document', 'review_data', 'save_findings', 'save_map_style', 'share_document', 'show_map', 'undo_rule']);
  const r = await client.callTool({ name: 'shut_in_well', arguments: { well_id: 'SWD-014', reason: 'test' } });
  assert.equal(r.isError, true); // not offered, so not callable
  assert.equal((await client.listResources()).resources.length, 1); // the widget is still there
});

test('each app offers only its own tools, whatever the URL asks for', async () => {
  const { offers } = await import('../src/mcp/server');
  assert.ok(offers('ask_advisor', 'copilot', 'copilot'));
  assert.ok(!offers('search_earthquakes', null, 'copilot'));
  assert.ok(offers('search_earthquakes', null, 'tools'));
  assert.ok(!offers('ask_advisor', 'copilot', 'tools')); // Foundry's agent must not be able to call itself
  assert.ok(offers('ask_advisor') && offers('shut_in_well')); // local: both apps in one
});
