// Ingestion that asks: what a private file leaves out, its owner's answer, and what that may and may not change.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { components } from '../src/components';
import { inStore, privateTo } from '../src/core/access';
import { ingest, Refused, type Core } from '../src/core/ingest';
import { Library } from '../src/core/library';
import { ProfileSchema } from '../src/core/profile';
import { MemoryIndex, MemoryStore } from '../src/core/store';
import { subsurfaceMap } from '../src/lib/map';
import { MemoryPermits } from '../src/lib/permit-store';
import { buildServer } from '../src/mcp/server';
import otway from '../profiles/otway.json';

const install = (): Core => ({ store: new MemoryStore(), index: new MemoryIndex(), profile: ProfileSchema.parse({ ...otway, stewards: ['sue'] }), components: components({ read: async () => { throw new Error('no PDF reader here'); } }) });
const as = (core: Core, id: string) => new Library(core, { id, groups: [] });
const surface = (name: string, top: number, crs = 'WGS84 UTM57S') => Buffer.from(`GOCAD TSurf 1\nHEADER {\nname:${name}\n}\nGOCAD_ORIGINAL_COORDINATE_SYSTEM\nNAME ${crs}\nAXIS_NAME "X" "Y" "Z"\nAXIS_UNIT "m" "m" "m"\nZPOSITIVE Depth\nEND_ORIGINAL_COORDINATE_SYSTEM\nTFACE\nVRTX 1 600000 7000000 ${top}\nVRTX 2 610000 7000000 ${top + 1000}\nVRTX 3 610000 7010000 ${top + 1000}\nTRGL 1 2 3\nEND\n`);
const las = (well: string, lat: number, more = '', curve = 'GR.gAPI:') => Buffer.from(`~V\nVERS. 2.0:\nWRAP. NO:\n~W\nNULL. -9999:\nWELL. ${well}:\nLATI. ${lat} S:\nLONG. 141.7 E:\n${more}~C\nDEPT.m:\n${curve}\n~A\n100 50\n110 60\n`);
const mine = (core: Core, name: string, bytes: Buffer, who = 'ann') => ingest(core, { name, bytes, access: privateTo(who), collection: null }).then((r) => r.doc.doc_id);
const shared = (core: Core, name: string, bytes: Buffer, collection = 'Otway') => ingest(core, { name, bytes, access: inStore(), collection }).then((r) => r.doc.doc_id);
const drawn = async (l: Library) => subsurfaceMap({ placed: [], unplaced: [], surfaces: await l.surfaces() }, 't', null).view.shapes?.map((s) => s.label) ?? [];

test('a surface whose depths start nowhere is asked about once, and then drawn', async () => {
  const core = install(), ann = as(core, 'ann'), id = await mine(core, 'faults.ts', surface('Faults_A', 1500));
  assert.deepEqual(await drawn(ann), []); const [q, ...rest] = await ann.questions(id); assert.deepEqual([q.id, rest], ['depth-origin', []]); assert.match(q.unlocks, /Faults A can be drawn underground/);
  const r = await ann.answer(id, q.id, 'Mean sea level'); assert.deepEqual([r.kept!.value, r.kept!.by, r.doubt, r.now], ['sea level', 'ann', null, { Vertical: 1 }]);
  assert.deepEqual(await drawn(ann), ['Faults A']); assert.deepEqual(await ann.questions(id), []); assert.ok(await ann.mesh(id));
  const [e] = await ann.evidence(id); assert.equal(e.vertical!.status, 'inferred'); assert.match(e.vertical!.basis!, /stated by the person who imported the file.*not by the file/);
  await ingest(core, { name: 'faults.ts', bytes: surface('Faults_A', 1500), access: privateTo('ann'), collection: null }); assert.deepEqual(await drawn(ann), ['Faults A'], 'importing it again keeps the answer');
});

test('"I don\'t know" leaves it off, and takes an answer back', async () => {
  const core = install(), ann = as(core, 'ann'), id = await mine(core, 'faults.ts', surface('Faults_A', 1500));
  for (const say of ['I don\'t know', 'not sure', 'Unknown.']) assert.equal((await ann.answer(id, 'depth-origin', say)).kept, null);
  assert.equal((await ann.questions(id)).length, 1); await ann.answer(id, 'depth-origin', 'sea level'); await ann.answer(id, 'depth-origin', 'I do not know');
  assert.deepEqual([await drawn(ann), (await ann.questions(id)).length, (await ann.get(id))!.answers], [[], 1, []]);
  await ann.answer(id, 'depth-origin', 'the seafloor'); assert.deepEqual(await drawn(ann), []); assert.match((await ann.evidence(id))[0].gaps.map((g) => g.reason).join(), /measured from the seafloor .*only depths from sea level/);
});

test('an answer changes nobody else\'s files, and not the company\'s', async () => {
  const core = install(), ann = as(core, 'ann'), ben = as(core, 'ben'), a = await mine(core, 'faults.ts', surface('Faults_A', 1500)), b = await mine(core, 'faults.ts', surface('Faults_A', 1500), 'ben'), s = await shared(core, 'other.ts', surface('Other', 1500), 'model');
  await ann.answer(a, 'depth-origin', 'sea level');
  assert.deepEqual([await drawn(ben), (await ben.questions(b)).length], [[], 1]); assert.deepEqual(await drawn(ann), ['Faults A'], 'the shared surface stays off');
  await assert.rejects(ben.answer(a, 'depth-origin', 'sea level'), /no file of yours/); await assert.rejects(ann.answer(s, 'depth-origin', 'sea level'), /data steward/);
  await assert.rejects(new Library(core, null).answer(a, 'depth-origin', 'sea level'), /sign in/); await assert.rejects(ann.answer(a, 'curve:GR', 'gamma_ray'), /isn't an open question/);
});

test('once shared, the answer is evidence for the steward, whose rule is what counts', async () => {
  const core = install(), ann = as(core, 'ann'), sue = as(core, 'sue'), id = await mine(core, 'faults.ts', surface('Faults_A', 1500)); await ann.answer(id, 'depth-origin', 'sea level');
  await ann.share(id, { collection: 'model' }); assert.deepEqual(await drawn(ann), []);
  const p = (await sue.review()).proposals.find((x) => x.id === 'depth-origin:model')!; assert.match(p.hints.join(), /whoever shared faults\.ts said sea level/); assert.ok(!JSON.stringify(p).includes('"ann"'));
  const rule = await sue.approve({ kind: 'depth-origin', collection: 'model', from: 'sea level' }, 'the report says so'); assert.deepEqual(await drawn(ann), ['Faults A']); assert.match((await ann.surfaces())[0].vertical!.basis!, /approved for this collection by sue/);
  assert.equal((await sue.review()).proposals.length, 0); await sue.undo(rule.version); assert.deepEqual(await drawn(ann), []);
});

test('a depth answer that puts a fault above the seafloor is caught, and kept only if its owner insists', async () => {
  const core = install(), ann = as(core, 'ann'); await shared(core, 'sf.ts', surface('Seafloor', 1400), 'model'); await as(core, 'sue').approve({ kind: 'depth-origin', collection: 'model', from: 'sea level' }, 'the report says so');
  const shallow = await mine(core, 'f.ts', surface('Faults_B', 200)), r = await ann.answer(shallow, 'depth-origin', 'sea level');
  assert.equal(r.kept, null); assert.match(r.doubt!, /200 m below sea level, but the seafloor there is nowhere shallower than 1400 m \(sf\.ts\)/); assert.deepEqual(await drawn(ann), ['Seafloor']);
  assert.equal((await ann.answer(shallow, 'depth-origin', 'sea level', true)).kept!.value, 'sea level'); assert.equal((await drawn(ann)).length, 2);
  const fine = await mine(core, 'g.ts', surface('Faults_C', 1500)); assert.equal((await ann.answer(fine, 'depth-origin', 'sea level')).doubt, null);
  const high = await mine(core, 'h.ts', surface('Sea_floor_2', -300)); assert.match((await ann.answer(high, 'depth-origin', 'sea level')).doubt!, /300 m above the sea/);
});

test('a well without a datum is placed by its owner\'s answer, unless another file puts it elsewhere', async () => {
  const core = install(), ann = as(core, 'ann'), id = await mine(core, 'w.las', las('Gull 1', 38.5));
  const [q] = await ann.questions(id); assert.equal(q.id, 'coordinate-system'); assert.ok(q.choices.includes('GDA94')); await assert.rejects(ann.answer(id, q.id, 'AGD66'), /can't be converted yet/);
  const r = await ann.answer(id, q.id, 'gda 94'); assert.deepEqual([r.kept!.value, r.placed], ['GDA94', [{ name: 'Gull 1', longitude: 141.7, latitude: -38.5 }]]);
  const { placed: [w] } = await ann.places(); assert.deepEqual([w.status, w.crs], ['inferred', 'GDA94']); assert.match(w.basis, /stated by the person who imported/);
  const said = await shared(core, 'x.las', las('Tern 2', 38.5, 'GDAT. GDA94:\n')); assert.ok((await ann.claims(said)).some((c) => c.property === 'crs'));
  const off = await mine(core, 'y.las', las('Tern 2', 38.502)); const d = await ann.answer(off, 'coordinate-system', 'GDA94'); assert.equal(d.kept, null); assert.match(d.doubt!, /Tern 2 would be 222 m from where x\.las puts it/);
  const stated = await mine(core, 'z.las', las('Auk 3', 38.5, 'GDAT. AGD66:\n')); assert.ok(!(await ann.questions(stated)).some((x) => x.id === 'coordinate-system')); await assert.rejects(ann.answer(stated, 'coordinate-system', 'GDA94'), /isn't an open question/, 'what a file states is not overruled');
});

test('a grid without its datum can be completed, and a curve explained', async () => {
  const core = install(), ann = as(core, 'ann'), g = await mine(core, 'g.ts', surface('Top_X', 1500, 'UTM57S'));
  const q = (await ann.questions(g)).find((x) => x.id === 'grid-system')!; assert.match(q.question, /UTM57S, without a datum/); assert.ok(q.choices.includes('GDA94 UTM57S')); await assert.rejects(ann.answer(g, q.id, 'GDA94'), Refused);
  const r = await ann.answer(g, q.id, 'GDA94 UTM57S'); assert.equal(r.now.Spatial, 1); await ann.answer(g, 'depth-origin', 'sea level'); assert.deepEqual(await drawn(ann), ['Top X']);
  await shared(core, 'k.las', las('Gull 9', 38.5)); const c = await mine(core, 'c.las', las('Gull 1', 38.5, '', 'QQZ.gAPI: Something odd')), c2 = await mine(core, 'c2.las', las('Gull 2', 38.5, '', 'QQZ.ohmm: Something odd'));
  const family = core.profile.curves.gamma_ray ? 'gamma_ray' : assert.fail('no gamma ray family'); await assert.rejects(ann.answer(c, 'curve:QQZ', 'magic'), /there is no curve family/);
  assert.equal((await ann.answer(c, 'curve:QQZ', core.profile.curves[family].label)).now.Measured, 1); const m = (await ann.evidence(c)).find((e) => e.measured)!.measured!; assert.deepEqual([m.variable, m.status], [family, 'inferred']); assert.match(m.basis!, /stated by the person/);
  assert.match((await ann.answer(c2, 'curve:QQZ', family)).doubt!, /it is in ohmm, and .* in gAPI/i);
});

test('clues come from files about the same thing, and a curve\'s own description may suggest its meaning', async () => {
  const core = install(), ann = as(core, 'ann'), id = await mine(core, 'w.las', las('Gull 1', 38.5, '', 'GR_CDR.gAPI: CDR API Gamma Ray Average')), says = (well: string) => ({ doc: well, text: `The horizontal datum of ${well} is GDA94` });
  for (const [name, well] of [['far.las', 'Tern 2'], ['near.las', 'Gull 1']]) { const o = await shared(core, name, las(well, 38.5, 'GDAT. GDA94:\n')), d = (await core.store.getDoc(o))!, p = (await core.store.getParts(o))!; p.evidence[0].text = says(well).text; await core.store.putParts(o, p); await core.index.put(d, p.evidence); }
  const qs = await ann.questions(id); assert.deepEqual(qs.map((q) => [q.id, q.suggested]), [['coordinate-system', null], ['curve:GR_CDR', 'gamma_ray']]); assert.deepEqual(qs[0].hints, ['near.las says "The horizontal datum of Gull 1 is GDA94"']);
});

test('the chat asks at most three things, and passes on only what the user said', async () => {
  const core = install(), server = buildServer({ log() {}, warn() {}, error: (_: string, e: unknown) => { throw e; }, enqueue() {}, userToken: null, caller: null, who: { id: 'ann', groups: [] }, core, permits: new MemoryPermits(), imports: { add: async () => 'x', list: async () => [] } } as any, null);
  const [x, y] = InMemoryTransport.createLinkedPair(), client = new Client({ name: 't', version: '1' }); await Promise.all([server.connect(x), client.connect(y)]);
  const call = async (name: string, args: object) => JSON.parse(((await client.callTool({ name, arguments: args as any })) as any).content[0].text);
  const id = await mine(core, 'many.las', Buffer.from(las('Gull 1', 38.5).toString().replace('GR.gAPI:\n', 'QA.x: a\nQB.x: b\nQC.x: c\n').replace('100 50\n110 60', '100 1 2 3\n110 4 5 6')));
  assert.equal((await call('list_documents', {})).subsurface.files[0].open_questions, 4);
  const f = await call('file_questions', { doc_id: id }); assert.deepEqual([f.questions.length, f.more_after_these, f.questions[0].question_id], [3, 1, 'coordinate-system']);
  const args = { file_name: 'many.las', doc_id: id, question_id: 'coordinate-system', answer: 'GDA94' }; assert.equal((await call('answer_question', { ...args, file_name: 'other.las' })).error, 'invalid_input');
  const r = await call('answer_question', args); assert.deepEqual([r.kept, r.it_puts[0].latitude, r.questions.length], ['GDA94', -38.5, 3]); assert.match(r.applies_to, /this file only/);
  assert.match((await call('share_document', { file_name: 'many.las', doc_id: id, collection: 'Otway' })).note, /data steward approves/); assert.equal((await call('file_questions', { doc_id: id })).error !== undefined, true);
});
