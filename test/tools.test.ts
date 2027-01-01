// The core through the real tool layer: who a request is for, and what each person can reach.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { BlobServiceClient } from '@azure/storage-blob';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { components } from '../src/components';
import { inStore, privateTo } from '../src/core/access';
import { planBulk, runBulk, summary, type FileSource } from '../src/core/bulk';
import { AzureIndex, evidenceIndex } from '../src/core/index-azure';
import { MemoryFindings } from '../src/core/findings';
import { ingest, type Core } from '../src/core/ingest';
import { ProfileSchema } from '../src/core/profile';
import { MemoryIndex, MemoryStore } from '../src/core/store';
import { MemoryTickets, TableTickets, TICKET_MINUTES, type Tickets } from '../src/core/tickets';
import type { Principal } from '../src/core/types';
import { principalFrom } from '../src/lib/identity';
import { Imports } from '../src/lib/imports';
import { describeFigures, isPermit } from '../src/lib/ingest';
import { liveProfile } from '../src/lib/live';
import { MemoryPermits } from '../src/lib/permit-store';
import { collectionName } from '../src/lib/store-load';
import type { ToolEnv } from '../src/mcp/env';
import { ruleFor } from '../src/mcp/library';
import { buildServer } from '../src/mcp/server';
import { LOOKED, putPermit } from './permit';
import otway from '../profiles/otway.json';
import { DEV, devTable, skip } from './azurite';

const ANN = { id: 'ann', groups: [] }, BOB = { id: 'bob', groups: [] }, SUE = { id: 'sue', groups: [] };
const las = (name: string, note = '') => Buffer.from(`~Version\nVERS . 2.0 :\nWRAP . NO :\n~Well\nNULL . -9999 :\nWELL . ${name} :\nLATI . 38.5 S :\nLONG . 141.7 E :\nEREF . 29 m :\nDREF . MSL :\n~Curve\nDEPT .m : Depth\nGR .gAPI : Gamma Ray ${note}\nQQ7 .v/v : Mystery\n~A\n100 50 1\n101 70 2\n`);
function install(): Core { return { store: new MemoryStore(), index: new MemoryIndex(), profile: ProfileSchema.parse({ ...otway, stewards: ['sue'] }), components: components({ read: async () => { throw new Error('no PDF reader here'); } }) }; }
/** Files on their way in, by owner. */
const waiting = (rows: Record<string, string[]> = {}) => ({ add: async () => 'id', list: async (owner: string) => (rows[owner] ?? []).map((name) => ({ id: name, name, source_url: null, state: 'waiting' as const, error: null, at: '' })) });
async function as(core: Core, who: Principal | null, role?: string, more: Partial<ToolEnv> = {}) {
  const errors: unknown[] = [];
  const server = buildServer({ log() {}, warn() {}, error: (_, e) => { errors.push(e); }, enqueue() {}, userToken: null, caller: null, who, core, permits: new MemoryPermits(), imports: waiting(), findings: new MemoryFindings(), ...more }, null, role);
  const [a, b] = InMemoryTransport.createLinkedPair(), client = new Client({ name: 't', version: '1' });
  await Promise.all([server.connect(a), client.connect(b)]);
  const raw = async (name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args }) as any;
  return { client, raw, errors, call: async (name: string, args: Record<string, unknown> = {}) => JSON.parse((await raw(name, args)).content[0].text) };
}

const header = (claims: Array<[string, string]>) => new Headers({ 'x-ms-client-principal': Buffer.from(JSON.stringify({ claims: claims.map(([typ, val]) => ({ typ, val })) })).toString('base64') });
test('only a person with a delegated token is a person; an app never is', () => {
  const LONG = 'http://schemas.microsoft.com/identity/claims/';
  assert.deepEqual(principalFrom(header([['oid', 'o1'], ['scp', 'user_impersonation'], ['groups', 'g1']])), { id: 'o1', groups: ['g1'] });
  assert.deepEqual(principalFrom(header([[`${LONG}objectidentifier`, 'o1'], [`${LONG}scope`, 'user_impersonation']])), { id: 'o1', groups: [] });
  assert.equal(principalFrom(header([['oid', 'app'], ['roles', 'x']])), null);
  assert.equal(principalFrom(header([['scp', 'user_impersonation']])), null);
  assert.equal(principalFrom(new Headers({ 'x-ms-client-principal': 'not json' })), null);
  assert.equal(principalFrom(new Headers()), null);
});

async function ticketRules(t: Tickets, later: () => void) {
  const a = await t.issue(ANN), b = await t.issue(BOB);
  assert.notEqual(a, b);
  assert.deepEqual([await t.redeem(a), await t.redeem(b)], [ANN, BOB]);
  for (const bad of ['none', '', '{{ticket}}', `${a}x`, a.slice(1), "' or 1 eq 1"]) assert.equal(await t.redeem(bad), null, bad);
  await t.end(a); await t.end(a);
  assert.equal(await t.redeem(a), null, 'over when the question is answered');
  later(); assert.equal(await t.redeem(b), null, 'over when time is up');
}
test('tickets: one person, one question, a few minutes', async () => {
  let now = Date.now(); const t = new MemoryTickets(() => now);
  await ticketRules(t, () => { now += TICKET_MINUTES * 60_000 + 1; });
  const x = await t.issue(ANN); assert.ok(!JSON.stringify([...t.rows]).includes(x), 'only a hash is kept');
});
const tableFor = (n: string) => devTable(`${n}${randomUUID().replace(/-/g, '').slice(0, 12)}`);
test('tickets in Azure Tables (Azurite)', { skip }, async () => {
  let now = Date.now(); await ticketRules(new TableTickets(tableFor('tick'), () => now), () => { now += TICKET_MINUTES * 60_000 + 1; });
});
test('a waiting file belongs to its owner, and a failure is listed (Azurite)', { skip }, async () => {
  const i = new Imports(BlobServiceClient.fromConnectionString(DEV).getContainerClient(`w${randomUUID().slice(0, 8)}`), tableFor('imp'));
  const id = await i.add('ann', { name: 'a.las', bytes: Buffer.from('x'), source_url: null });
  assert.equal(await i.take('bob', id), null); assert.deepEqual(await i.list('bob'), []);
  assert.equal((await i.take('ann', id))!.bytes.toString(), 'x');
  await i.fail('ann', id, 'bad'); assert.equal(await i.take('ann', id), null, 'not tried again');
  assert.deepEqual((await i.list('ann')).map((w) => [w.name, w.state, w.error]), [['a.las', 'failed', 'bad']]);
  await i.done('ann', id); assert.deepEqual(await i.list('ann'), []);
});

test('no tool lets anyone else reach a private file, an anonymous agent and a steward included', async () => {
  const core = install();
  await ingest(core, { name: 'shared.las', bytes: las('Gull 1'), access: inStore(), collection: 'Otway' });
  const { doc } = await ingest(core, { name: 'secret.las', bytes: las('Petrel 9'), access: privateTo('ann'), collection: null });
  const PNG = Buffer.from('a picture of petrel 9'), shown = PNG.toString('base64'); await core.store.putPicture(doc.doc_id, '1.1', PNG);
  const permits = new MemoryPermits(), permit = await putPermit(permits, privateTo('ann')); await describeFigures(permits, permit.doc_id, {}, () => {}, async () => LOOKED);
  const more = { permits, imports: waiting({ ann: ['coming.pdf'] }) }, ann = await as(core, ANN, undefined, more), hers = await ann.call('list_documents');
  // She reaches all of it, so what the others don't see below isn't simply missing.
  assert.deepEqual([hers.being_read, hers.permits[0].source_name, hers.permits[0].private_to_you], [['coming.pdf'], 'hidden.pdf', true]);
  assert.equal((await ann.call('get_document', { doc_id: permit.doc_id })).well_id, 'SWD-034');
  assert.ok((await ann.call('search_documents', { query: 'injection pressure' })).results.length);
  assert.equal((await ann.raw('map_picture', { doc_id: doc.doc_id, figure: '1.1' })).content[0].data, shown);
  assert.equal((await ann.call('save_findings', { topic: 'hers', findings: [{ statement: 'The limit is 6,000 psig.', sources: ['hidden.pdf, page 1'] }] })).saved, 1);
  assert.match((await ann.call('publish_well_record', { well_id: 'SWD-034', reason: 'testing' })).message, /no shared documents/, 'a private permit never feeds a company record');
  assert.equal((await ann.call('list_documents')).subsurface.files[0].private_to_you, true);
  assert.equal((await ann.call('search_subsurface', { query: 'gamma ray', well: 'PETREL-9' })).results.length > 0, true);
  assert.match((await ann.call('search_subsurface', { query: 'gamma ray', well: 'PETREL-9' })).results.map((r: any) => r.depth?.measured_from).join(), /a point \d+(\.\d+)? m above \w+/, 'in words, so nobody reads it as depth below the level itself');
  assert.equal((await ann.call('get_document', { doc_id: doc.doc_id })).wells[0], 'Petrel 9');
  for (const who of [BOB, SUE, null]) {
    const x = await as(core, who, undefined, more), seen: string[] = [];
    for (const [tool, args] of [
      ['list_documents', {}], ['list_documents', { well_id: 'Petrel 9' }], ['search_subsurface', { query: 'gamma ray petrel' }], ['search_subsurface', { query: 'gamma ray', well: 'Petrel 9' }], ['search_subsurface', { queries: ['gamma ray', 'mystery curve'] }], ['search_subsurface', { query: 'gamma ray', file: doc.doc_id }], ['read_pages', { file: doc.doc_id, from_page: 1 }],
      ['subsurface_wells', {}], ['get_document', { doc_id: doc.doc_id }], ['share_document', { file_name: 'x', doc_id: doc.doc_id, collection: 'Otway' }], ['delete_document', { file_name: 'x', doc_id: doc.doc_id }], ['remove_shared_document', { file_name: 'x', doc_id: doc.doc_id, reason: 'testing' }],
      ['share_document', { file_name: doc.source_name, doc_id: doc.doc_id, collection: 'Otway' }], ['delete_document', { file_name: doc.source_name, doc_id: doc.doc_id }], ['review_data', {}],
      ['show_map', { subsurface: true }], ['map_data', { subsurface: true }], ['map_picture', { doc_id: doc.doc_id, figure: '1.1' }],
      ['list_documents', { well_id: 'SWD-034' }], ['search_documents', { query: 'injection pressure wells circle' }], ['search_documents', { query: 'injection pressure', well_id: 'SWD-034' }], ['get_document', { doc_id: permit.doc_id }], ['publish_well_record', { well_id: 'SWD-034', reason: 'testing' }],
      ...['x', permit.source_name].flatMap((file_name) => [['share_document', { file_name, doc_id: permit.doc_id, collection: 'Otway' }], ['delete_document', { file_name, doc_id: permit.doc_id }], ['remove_shared_document', { file_name, doc_id: permit.doc_id, reason: 'testing' }]] as const),
    ] as const) seen.push(JSON.stringify(await x.raw(tool, args)));
    const all = seen.join('\n').replace(/"query\\?":\\?"[^"]*"/g, ''); for (const secret of [/petrel 9|secret\.las/i, /hidden\.pdf|coming\.pdf|6,000 psig|13285|777/, new RegExp(shown)]) assert.ok(!secret.test(all), `${who?.id} saw ${secret}`);
    // A finding can't cite it either. The refusal repeats the name that was asked for, and no more.
    if (who) for (const source of ['hidden.pdf, page 1', permit.doc_id, 'secret.las, curve GR']) assert.match((await x.call('save_findings', { topic: 'mine', findings: [{ statement: 'The limit is 6,000 psig.', sources: [source] }] })).message, /nothing was saved.*that you can see/, source);
    assert.deepEqual(x.errors, []);
  }
  assert.ok(await core.store.getDoc(doc.doc_id), 'and nobody else could delete it'); assert.deepEqual([...permits.records.values()].map((r) => r.access!.owner), ['ann'], 'or share the permit');
  // The confirmation shows a name, so the name has to be the file's.
  for (const t of ['share_document', 'delete_document']) assert.match((await ann.call(t, { file_name: 'other.las', doc_id: doc.doc_id, collection: 'Otway' })).message, /is "secret\.las", not "other\.las"/);
  assert.ok(await core.store.getDoc(doc.doc_id), 'and a wrong name changes nothing');
  await ann.call('share_document', { file_name: ' Secret.LAS', doc_id: doc.doc_id, collection: 'Otway' }); await ann.call('share_document', { file_name: 'hidden.pdf', doc_id: permit.doc_id });
  for (const [rows, mine] of [[[...(core.index as MemoryIndex).rows.values()].map((r) => r.doc), doc.doc_id], [[...permits.rows.values()].map((r) => ({ doc_id: r.p.doc_id, access: r.access })), permit.doc_id]] as const) assert.ok(rows.length && rows.every((r) => r.doc_id !== mine && r.access.scope === 'store'), 'nothing of a private copy is left in a search index');
  assert.deepEqual((await (await as(core, BOB, undefined, more)).call('list_documents')).permits.map((p: any) => [p.source_name, p.private_to_you]), [['hidden.pdf', false]]);
  assert.equal((await (await as(core, BOB)).call('list_documents', { well_id: 'Petrel 9' })).subsurface.count, 1);
  assert.equal(await core.store.getDoc(doc.doc_id), null, 'the private copy is gone');
  assert.equal((await ann.call('delete_document', { file_name: 'secret.las', doc_id: (await ann.call('list_documents', { well_id: 'Petrel 9' })).subsurface.files[0].doc_id })).error, 'refused');
});

test('searching several ways at once, reading pages, and sums', async () => {
  const para = (content: string, pageNumber: number) => ({ content, boundingRegions: [{ pageNumber, polygon: [1, 1, 7, 1, 7, 2, 1, 2] }], spans: [] }), long = `The basement is deepest in the north. ${'Reflections are weak here. '.repeat(40)}It reaches 5900 m.`;
  const pdfs: Record<string, unknown[]> = { a: [para(long, 1), para('The velocity function is from sonobuoys.', 2), para('No wells have been drilled.', 5)], b: [para('Gravity stations were spaced 11 km apart.', 1)] };
  const core = { ...install(), components: components({ read: async (b: Buffer) => ({ content: '', pages: [1, 2, 3, 4, 5].map((pageNumber) => ({ pageNumber, width: 8.5, height: 11, unit: 'inch', words: [], lines: [] })), paragraphs: pdfs[b.toString()], tables: [], figures: [] }) as any }) };
  for (const n of ['a', 'b']) await ingest(core, { name: `report-${n}.pdf`, bytes: Buffer.from(n), access: inStore(), collection: 'x' });
  const x = await as(core, ANN), two = await x.call('search_subsurface', { queries: ['basement deepest', 'velocity function', 'basement deepest'] });
  assert.deepEqual(two.searched, ['basement deepest', 'velocity function']); assert.deepEqual(new Set(two.results.map((r: any) => r.cite.at.page)), new Set([1, 2])); assert.deepEqual(two.files_with_no_match_here, ['report-b.pdf']);
  assert.match(two.results.find((r: any) => r.cite.at.page === 1).text, /5900 m/, 'the whole passage, to its end');
  assert.deepEqual((await x.call('search_subsurface', { query: 'gravity basement velocity', file: 'report-b' })).results.map((r: any) => r.cite.source_name), ['report-b.pdf']);
  for (const bad of [{}, { query: 'x' }, { query: 'basement', file: 'nothing' }]) assert.equal((await x.call('search_subsurface', bad)).error, 'invalid_input');
  const read = await x.call('read_pages', { file: 'report-a.pdf', from_page: 1, to_page: 2 }); assert.deepEqual([read.last_page, read.pages.map((p: any) => p.page)], [5, [1, 2]]); assert.match(read.pages[1].text.join(' '), /sonobuoys/);
  for (const [bad, why] of [[{ file: 'report', from_page: 1 }, /could be/], [{ file: 'zzz', from_page: 1 }, /no file/], [{ file: 'report-a', from_page: 9 }, /last page with text is 5/], [{ file: 'report-a', from_page: 1, to_page: 5 }, /four pages/], [{ file: 'report-a', from_page: 2, to_page: 1 }, /four pages/]] as const) assert.match((await x.call('read_pages', bad)).message, why);
  assert.equal((await x.call('calculate', { steps: ['t = 1.5', '250*t^2 + 869*t'] })).results[1].result, 1866); assert.match((await x.call('calculate', { steps: ['3 km'] })).message, /write \*/);
  assert.deepEqual(x.errors, []);
});

test('a shared file comes back out: by whoever shared it or a steward, for everyone, with a reason', async () => {
  const core = install(), store = core.store as MemoryStore, [ann, bob, sue, nobody] = await Promise.all([ANN, BOB, SUE, null].map((w) => as(core, w)));
  const share = async (who: Principal) => { const { doc } = await ingest(core, { name: 'p.las', bytes: las('Petrel 9'), access: privateTo(who.id), collection: null }); return (await (await as(core, who)).call('share_document', { file_name: 'p.las', doc_id: doc.doc_id, collection: 'Otway' })); };
  const id = (await share(ANN)).doc_id, args = { file_name: 'p.las', doc_id: id, reason: 'wrong file' };
  for (const x of [bob, nobody]) assert.equal((await x.call('remove_shared_document', args)).error, 'refused');
  for (const bad of [{ reason: ' ' }, { file_name: 'q.las' }]) assert.equal((await ann.call('remove_shared_document', { ...args, ...bad })).error, 'invalid_input');
  assert.ok(await core.store.getDoc(id));
  assert.equal((await ann.call('remove_shared_document', args)).removed_as, 'person who shared it');
  for (const x of [ann, bob, sue, nobody]) {
    assert.equal((await x.call('list_documents')).subsurface.count, 0);
    assert.deepEqual((await x.call('search_subsurface', { query: 'gamma ray petrel' })).results, []);
    assert.equal((await x.call('subsurface_wells')).unplaced, 0);
    assert.equal((await x.call('get_document', { doc_id: id })).error, 'invalid_input');
  }
  assert.equal(store.originals.size, 0, 'nothing is left behind');
  // Her own removal doesn't stop anyone; a steward's does.
  assert.equal((await share(BOB)).doc_id, id);
  assert.equal((await ann.call('remove_shared_document', args)).error, 'refused', 'she shared it once, but this time Bob did');
  assert.equal((await sue.call('remove_shared_document', args)).removed_as, 'data steward');
  assert.match((await share(ANN)).message, /only a data steward can share it again/);
  assert.equal((await ann.call('list_documents')).subsurface.files[0].private_to_you, true, 'her private copy is kept');
  assert.equal((await share(SUE)).doc_id, id);
  assert.deepEqual(store.events.map((e) => [e.by, e.what]), [['ann', 'shared'], ['ann', 'removed'], ['bob', 'shared'], ['sue', 'removed'], ['sue', 'shared']]);
  assert.equal(store.events[3].detail, 'p.las: wrong file');
});

test('a load leaves out what a steward removed, and makes a shared file the company\'s own', async () => {
  const core = install(), bytes: Record<string, Buffer> = { 'Otway/g.las': las('Gull 1'), 'Otway/p.las': las('Petrel 9') };
  const source: FileSource = { name: 's', async *list() { for (const key of Object.keys(bytes)) yield { key, size: 1 }; }, read: async (k) => bytes[k], groups: async () => [] };
  const load = async () => { const j = await planBulk(core, source, 'Otway', 'j'); j.approved = { by: 'sue', at: '' }; return runBulk(core, source, j, async () => {}); };
  const ann = await as(core, ANN), sue = await as(core, SUE);
  const { doc } = await ingest(core, { name: 'p.las', bytes: bytes['Otway/p.las'], access: privateTo('ann'), collection: null });
  const petrel = (await ann.call('share_document', { file_name: 'p.las', doc_id: doc.doc_id, collection: 'Otway' })).doc_id;
  const gull = (await load()).items[0].doc_id!;
  assert.equal((await ann.call('remove_shared_document', { file_name: 'p.las', doc_id: petrel, reason: 'I want it back' })).error, 'refused', 'the company loaded it too');
  assert.equal((await sue.call('remove_shared_document', { file_name: 'g.las', doc_id: gull, reason: 'wrong well' })).done, true);
  const again = await load();
  assert.deepEqual(again.items.map((i) => i.state), ['removed', 'already there']); assert.equal(summary(again).left_out, 1); assert.equal(again.state, 'done');
  assert.equal(await core.store.getDoc(gull), null);
});

test('the steward approves a coordinate system in the chat and the wells go on the map; undoing it takes them off', async () => {
  const core = install();
  await ingest(core, { name: 'g.las', bytes: las('Gull 1'), access: inStore(), collection: 'Otway' });
  const sue = await as(core, SUE), bob = await as(core, BOB);
  assert.equal((await bob.raw('show_map', { subsurface: true })).isError, true);
  const p = (await sue.call('review_data')).proposals.find((x: any) => x.proposal_id.startsWith('coordinate-system'));
  const args = { proposal_id: p.proposal_id, value: 'GDA94', reason: 'the composites say so' };
  for (const [t, a] of [['approve_rule', args], ['undo_rule', { version: 1 }], ['review_data', {}], ['load_status', { collection: 'Otway' }], ['load_store', { collection: 'Otway', action: 'start' }]] as const) assert.equal((await bob.call(t, a)).error, 'refused', t);
  assert.equal((await sue.call('approve_rule', { ...args, value: 'AGD84' })).error, 'invalid_input');
  assert.equal((await sue.call('approve_rule', args)).version, 1);
  const map = (await bob.raw('map_data', { subsurface: true })).structuredContent;
  assert.deepEqual([map.about, map.features[0].geometry.coordinates, map.summary.earthquakes], ['subsurface', [141.7, -38.5], 0]);
  await sue.call('undo_rule', { version: 1 });
  assert.equal((await bob.call('subsurface_wells')).placed, 0);
});

test('a proposal and a value make a rule, or are refused', () => {
  assert.deepEqual(ruleFor('curve-alias:zz9', 'gamma_ray'), { kind: 'curve-alias', mnemonic: 'ZZ9', family: 'gamma_ray' });
  assert.deepEqual(ruleFor('coordinate-system:Set: two', 'GDA94'), { kind: 'coordinate-system', collection: 'Set: two', crs: 'GDA94' });
  for (const [p, v] of [['nonsense', 'x'], ['curve-alias:', 'x'], ['delete-all:x', 'y'], ['coordinate-system:s', 'Mars']]) assert.throws(() => ruleFor(p, v));
});

test('anything done in a person\'s name is on the Copilot app only', async () => {
  const names = async (role: string) => (await (await as(install(), null, role)).client.listTools()).tools.map((t) => t.name);
  const tools = await names('tools'), copilot = await names('copilot');
  for (const t of ['save_findings', 'list_findings', 'delete_findings', 'create_report', 'share_document', 'delete_document', 'remove_shared_document', 'approve_rule', 'undo_rule', 'load_store', 'import_documents', 'review_data', 'file_questions', 'answer_question']) { assert.ok(!tools.includes(t), t); assert.ok(copilot.includes(t), t); }
  assert.ok(tools.includes('search_subsurface') && !copilot.includes('search_subsurface'));
});

test('the search index: access is in the query itself, and old pieces of a re-read file go', async () => {
  const sent: any[] = [];
  const index = new AzureIndex('evidence', async (_, path, body: any) => { sent.push({ path, body }); return { value: body.search === '*' ? [{ id: 'old' }] : [] }; }, async (t) => t.map(() => [0]));
  await index.search(BOB, 'x', { top: 3, entity: "well:o'neil", type: 'log-curve' });
  assert.match(sent[0].body.filter, /scope eq 'private' and owner eq 'bob'/); assert.match(sent[0].body.filter, /well:o''neil/); assert.equal(sent[0].body.vectorFilterMode, 'preFilter');
  await index.search(null, 'x', { top: 3 }); assert.ok(!sent[1].body.filter.includes('private'));
  const core = { ...install(), index };
  await ingest(core, { name: 'a.las', bytes: las('Gull 1'), access: privateTo('ann'), collection: null });
  const docs = sent.filter((s) => s.path.endsWith('/index')).flatMap((s) => s.body.value);
  assert.deepEqual(docs[0], { '@search.action': 'delete', id: 'old' });
  const fields = new Set(evidenceIndex('evidence', 1).fields.map((f) => f.name));
  for (const d of docs.slice(1)) { assert.deepEqual([d.scope, d.owner], ['private', 'ann']); for (const k of Object.keys(d)) assert.ok(k.startsWith('@') || fields.has(k), k); }
});

test('settings and routing: stewards come from the install, permits are told apart by what they say', () => {
  assert.deepEqual(liveProfile({ PROFILE: 'otway', DATA_STEWARDS: 'a, b,,a' } as any).stewards, ['a', 'b']);
  assert.throws(() => liveProfile({ PROFILE: 'nope' } as any), /no profile/);
  for (const bad of ['', '../x', 'a/b', '.hid', 'x'.repeat(70)]) assert.throws(() => collectionName(bad));
  const page = (...lines: string[]) => ({ content: '', pages: [{ pageNumber: 1, width: 8, height: 11, unit: 'inch', lines: lines.map((content) => ({ content, polygon: [0, 0, 1, 0, 1, 1, 0, 1] })) }] }) as any;
  assert.ok(isPermit(page('RAILROAD COMMISSION OF TEXAS', 'PERMIT TO DISPOSE OF OIL AND GAS WASTE BY INJECTION (Form W-14)')));
  assert.ok(!isPermit(page('Well folio Casino 4', 'Well: Casino 4 UWI: ENO0398304')));
});
