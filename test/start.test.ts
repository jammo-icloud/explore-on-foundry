// The first five minutes: what someone new is told to try, and public starter sets coming in.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { components } from '../src/components';
import { inStore, privateTo } from '../src/core/access';
import { ingest, Refused, type Core } from '../src/core/ingest';
import { ProfileSchema } from '../src/core/profile';
import { fetchStarter, STARTER_SETS, type StarterPlace, type StarterSet, type StarterState } from '../src/core/starters';
import { MemoryIndex, MemoryStore } from '../src/core/store';
import type { Principal } from '../src/core/types';
import { MemoryPermits } from '../src/lib/permit-store';
import { TRIES, work, type Jobs } from '../src/lib/worker';
import { buildServer } from '../src/mcp/server';
import capel from '../profiles/capel-faust.json';
import midland from '../profiles/midland.json';
import otway from '../profiles/otway.json';

const ANN = { id: 'ann', groups: [] }, SUE = { id: 'sue', groups: [] };
const las = (name: string, more = '') => Buffer.from(`~V\nVERS. 2.0:\nWRAP. NO:\n~W\nNULL. -9999:\nWELL. ${name}:\nLATI. 38.5 S:\nLONG. 141.7 E:\n${more}~C\nDEPT.m:\nGR.gAPI:\n~A\n100 50\n`);
const install = (profile: object): Core => ({ store: new MemoryStore(), index: new MemoryIndex(), profile: ProfileSchema.parse({ ...profile, stewards: ['sue'] }), components: components({ read: async () => { throw new Error('no PDF reader here'); } }) });
function place() {
  const states = new Map<string, StarterState>(), files = new Map<string, Buffer>(), loads: string[] = [];
  const p: StarterPlace = { state: async (id) => states.get(id) ?? null, note: async (id, s) => { states.set(id, s); }, has: async (c, n, b) => files.get(`${c}/${n}`)?.length === b, put: async (c, n, b) => { files.set(`${c}/${n}`, b); }, load: async (c, by) => { loads.push(`${c} ${by}`); } };
  return { ...p, states, files, loads };
}
async function as(core: Core, who: Principal | null, starters = place()) {
  const queued: object[] = [], server = buildServer({ log() {}, warn() {}, error: (_, e) => { throw e; }, enqueue: (m) => { queued.push(...m); }, userToken: null, caller: null, who, core, permits: new MemoryPermits(), imports: { add: async () => 'x', list: async () => [] }, starters }, null);
  const [a, b] = InMemoryTransport.createLinkedPair(), client = new Client({ name: 't', version: '1' }); await Promise.all([server.connect(a), client.connect(b)]);
  return { queued, starters, call: async (name: string, args = {}) => JSON.parse(((await client.callTool({ name, arguments: args })) as any).content[0].text) };
}

test('what someone new is told to try is what this install can answer, for them', async () => {
  const core = install(otway), asks = async (who: Principal | null) => (await (await as(core, who)).call('get_started')).try_these.map((q: any) => q.question).join('\n');
  assert.ok(!/Thylacine|SWD-067|subsurface files/.test(await asks(ANN)), 'nothing about files that aren\'t there'); assert.match(await asks(ANN), /SWD-087/);
  await ingest(core, { name: 'Thylacine 1.las', bytes: las('Thylacine 1'), access: privateTo('ann'), collection: null });
  assert.match(await asks(ANN), /Thylacine 1/); for (const who of [SUE, null]) assert.ok(!/Thylacine/.test(JSON.stringify(await (await as(core, who)).call('get_started'))), 'a private file is not even hinted at');
  for (let i = 1; i <= 5; i++) await ingest(core, { name: `w${i}.las`, bytes: las(`Gull ${i}`), access: inStore(), collection: 'Otway' });
  const sue = await as(core, SUE), before = await sue.call('get_started');
  assert.equal(before.not_on_the_map.wells, 5); assert.ok(!/subsurface files on a map/.test(await asks(SUE)), 'no map that would be nearly empty'); assert.match(before.waiting_for_your_decision.first[0], /coordinate system/);
  assert.equal((await (await as(core, ANN)).call('get_started')).waiting_for_your_decision, undefined, 'only a steward is asked to decide');
  await sue.call('approve_rule', { proposal_id: 'coordinate-system:Otway', value: 'GDA94', reason: 'the folio says so' });
  assert.match(await asks(SUE), /subsurface files on a map/); assert.equal((await sue.call('get_started')).not_on_the_map, undefined);
});

test('an empty install says so, and only a data steward can add a starter set', async () => {
  const core = install(capel), [set] = STARTER_SETS, args = { title: set.title, set_id: set.id }, ann = await as(core, ANN), sue = await as(core, SUE);
  const g = await ann.call('get_started'); assert.match(g.first_step, /no documents yet/); assert.deepEqual(g.try_these, []); assert.equal(g.you_are_a_data_steward, false);
  const [s] = g.starter_sets; assert.deepEqual([s.state, s.can_be_added_here, s.size_mb, s.pages], ['not added', true, 13, 190]); assert.match(s.licence, /CC BY 4\.0/); assert.match(s.cost, /US\$2/);
  for (const who of [ann, await as(core, null)]) assert.equal((await who.call('add_starter_set', args)).error, 'refused');
  for (const bad of [{ ...args, set_id: 'https://example.com/a.pdf' }, { ...args, title: 'Something else' }]) assert.equal((await sue.call('add_starter_set', bad)).error, 'invalid_input');
  assert.deepEqual([...ann.queued, ...sue.queued], []);
  assert.equal((await sue.call('add_starter_set', args)).started, true); assert.deepEqual(sue.queued, [{ starter: set.id, by: 'sue' }]);
  assert.equal((await sue.call('get_started')).starter_sets[0].state, 'downloading'); assert.equal((await sue.call('add_starter_set', args)).error, 'invalid_input', 'not twice');
  sue.starters.states.set(set.id, { state: 'loading', at: new Date(Date.now() - 2 * 3600e3).toISOString() }); assert.equal((await sue.call('add_starter_set', args)).started, true, 'again, when it has been stuck for an hour');
  const other = await as(install(otway), SUE); assert.equal((await other.call('get_started')).starter_sets[0].can_be_added_here, false); assert.match((await other.call('add_starter_set', args)).message, /another company/); assert.deepEqual(other.queued, []);
});

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex'), A = Buffer.from('first'), B = Buffer.from('second');
const small: StarterSet = { ...STARTER_SETS[0], files: [A, B].map((b, i) => ({ name: `${i}.pdf`, url: `https://example.org/${i}.pdf`, page: 'https://example.org', bytes: b.length, sha256: sha(b) })) };
const web = (bodies: Record<string, Buffer | number>, asked: string[] = []) => (async (u: string, o: RequestInit) => { assert.equal(o.redirect, 'error'); asked.push(u); const b = bodies[u.slice(-5)]; return typeof b === 'number' ? new Response('', { status: b }) : new Response(new Uint8Array(b)); }) as typeof fetch;
test('a starter set is loaded only when every file is the one that was checked', async () => {
  const p = place(), asked: string[] = []; await fetchStarter(small, 'sue', p, web({ '0.pdf': A, '1.pdf': B }, asked));
  assert.deepEqual([p.files.size, p.loads, p.states.get(small.id)!.state], [2, [`${small.collection} sue`], 'loading']);
  await fetchStarter(small, 'sue', p, web({}, asked)); assert.equal(asked.length, 2, 'nothing is downloaded twice');
  for (const bad of [Buffer.from('FIRST'), Buffer.from('longer than it was')]) { const q = place(); await assert.rejects(fetchStarter(small, 'sue', q, web({ '0.pdf': bad, '1.pdf': B })), (e: Error) => e instanceof Refused && /has changed/.test(e.message)); assert.deepEqual([q.files.size, q.loads], [0, []]); }
  const q = place(); await assert.rejects(fetchStarter(small, 'sue', q, web({ '0.pdf': A, '1.pdf': 503 })), /HTTP 503/); assert.deepEqual([q.files.size, q.loads], [1, []]);
});
test('a file inside an archive is taken by its place in it, and checked like any other', async () => {
  const body = Buffer.from('GOCAD TSurf 1\n'.repeat(50)), packed = deflateRawSync(body), head = Buffer.alloc(30); head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(8, 8); head.writeUInt16LE(4, 26); head.writeUInt16LE(3, 28);
  const zip = Buffer.concat([Buffer.alloc(500, 1), head, Buffer.from('a.tsxyz'), packed, Buffer.alloc(5000, 2)]);
  const set: StarterSet = { ...small, files: [{ name: 'a.ts', url: 'https://example.org/m.zip', page: 'https://example.org', bytes: body.length, sha256: sha(body), part: { at: 500, packed: packed.length } }] };
  const serve = (z: Buffer, whole = false) => (async (_: string, o: RequestInit) => { const [, a, b] = /bytes=(\d+)-(\d+)/.exec((o.headers as Record<string, string>).range)!; return new Response(new Uint8Array(whole ? z : z.subarray(+a, +b + 1)), { status: whole ? 200 : 206 }); }) as typeof fetch;
  const p = place(); await fetchStarter(set, 'sue', p, serve(zip)); assert.deepEqual(p.files.get(`${set.collection}/a.ts`), body);
  const q = place(); await assert.rejects(fetchStarter(set, 'sue', q, serve(zip, true)), /HTTP 200/, 'the whole archive is turned away');
  for (const bad of [zip.subarray(1), Buffer.concat([zip.subarray(0, 540), Buffer.alloc(3000, 7)]), Buffer.alloc(9000)]) await assert.rejects(fetchStarter(set, 'sue', q, serve(bad)), (e: Error) => e instanceof Refused && /has changed/.test(e.message));
  const grown = { ...set, files: [{ ...set.files[0], bytes: 10 }] }; await assert.rejects(fetchStarter(grown, 'sue', q, serve(zip)), /has changed/, 'it stops unpacking at the size we checked');
  assert.deepEqual([q.files.size, q.loads], [0, []]);
});
test('a set with a very large report is offered only where the app can read it', async () => {
  const set = STARTER_SETS.find((s) => s.needs_memory_mb > 512)!, sue = await as(install(capel), SUE), of = async () => (await sue.call('get_started')).starter_sets.find((s: any) => s.set_id === set.id), args = { title: set.title, set_id: set.id }, was = process.env.APP_MEMORY_MB;
  try {
    delete process.env.APP_MEMORY_MB; assert.equal((await of()).can_be_added_here, false); assert.match((await of()).why_not, /APP_MEMORY_MB=2048/); assert.match((await sue.call('add_starter_set', args)).message, /too small/); assert.deepEqual(sue.queued, []);
    process.env.APP_MEMORY_MB = '2048'; const s = await of(); assert.equal(s.can_be_added_here, true); assert.equal(s.size_mb, 113, 'what is downloaded, not the archive or the unpacked size'); assert.equal(s.sources.length, 2);
    assert.equal((await sue.call('add_starter_set', args)).started, true);
  } finally { if (was === undefined) delete process.env.APP_MEMORY_MB; else process.env.APP_MEMORY_MB = was; }
});
test('the worker loads a set after downloading it, and says so when it can\'t', async () => {
  const p = place(), id = STARTER_SETS[0].id; for (const f of STARTER_SETS[0].files) p.has = async () => true;
  const send = (msg: object, place: StarterPlace, dequeueCount = 1) => work({ starters: () => place } as unknown as Jobs, msg, { log() {}, warn() {}, triggerMetadata: { dequeueCount } });
  assert.deepEqual(await send({ starter: id, by: 'sue' }, p), [{ load: STARTER_SETS[0].collection }]); assert.deepEqual(p.loads, [`${STARTER_SETS[0].collection} sue`]);
  const down = place(); down.has = async () => { throw new Error('storage is down'); };
  await assert.rejects(send({ starter: id, by: 'sue' }, down)); assert.equal(down.states.size, 0, 'it is tried again first');
  await assert.rejects(send({ starter: id, by: 'sue' }, down, TRIES)); assert.equal(down.states.get(id)!.state, 'failed');
  const none = place(); assert.deepEqual(await send({ starter: 'nope', by: 'sue' }, none), []); assert.deepEqual(none.loads, []);
});

test('the list, the profiles and the package agree with each other', () => {
  const profiles = { otway, midland, 'capel-faust': capel }; for (const [k, p] of Object.entries(profiles)) assert.equal(p.id, k);
  for (const s of STARTER_SETS) { const names = s.files.map((f) => f.name), qs = ProfileSchema.parse(profiles[s.profile as keyof typeof profiles]).assistant.questions.filter((q) => q.needs.files.length && q.needs.files.every((f) => names.includes(f))); assert.ok(qs.length >= 3 && qs.some((q) => q.shows === 'map'), `${s.id} gives someone new enough to ask`); }
  const agent = JSON.parse(readFileSync('copilot/appPackage/declarativeAgent.json', 'utf8')); assert.equal(agent.conversation_starters[0].title, 'Get started'); assert.ok(agent.conversation_starters.length <= 6);
  for (const s of agent.agent_skills) assert.ok(existsSync(`copilot/appPackage/${s.folder}/SKILL.md`), s.folder);
});
