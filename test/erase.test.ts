// Deleted means gone: when a search is slow to list new passages, when a deletion fails half way, and when the file is being imported again.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import otway from '../profiles/otway.json';
import { components } from '../src/components';
import { inStore, privateTo } from '../src/core/access';
import { KEEP_MS, finishErasing, coreFiles } from '../src/core/erase';
import { AzureIndex } from '../src/core/index-azure';
import { ingest, Refused, type Core } from '../src/core/ingest';
import { Library } from '../src/core/library';
import { ProfileSchema } from '../src/core/profile';
import { MemoryIndex, MemoryStore } from '../src/core/store';
import type { Access } from '../src/core/types';
import { importFile } from '../src/lib/importer';
import { describeFigures } from '../src/lib/ingest';
import { MemoryPermits } from '../src/lib/permit-store';
import { forgetPermit, removePermit, sharePermit } from '../src/lib/permits';
import { wake } from '../src/lib/worker';
import { LOOKED, permitReading, putPermit } from './permit';

const ANN = { id: 'ann', groups: [] }, SUE = { id: 'sue', groups: [] }, quiet = () => {};
const LAS = Buffer.from('~V\nVERS. 2.0:\nWRAP. NO:\n~W\nNULL. -1:\nWELL. Gull 1:\n~C\nD.M:\nGR.API: Gamma\n~A\n1 2\n');
function install() {
  const store = new MemoryStore(), index = new MemoryIndex(), permits = new MemoryPermits();
  const core: Core = { store, index, profile: { ...ProfileSchema.parse(otway), stewards: ['sue'] }, components: components({ read: async () => permitReading() }) };
  return { core, store, index, permits, ann: new Library(core, ANN), sue: new Library(core, SUE), wake: () => wake(core, permits, quiet) };
}
type Install = ReturnType<typeof install>;
const file = (access: Access = privateTo('ann')) => ({ name: 'g.las', bytes: LAS, access, collection: access.scope === 'store' ? 'Otway' : null });
const pdf = (access: Access = privateTo('ann')) => ({ name: 'hidden.pdf', bytes: Buffer.from('%PDF permit'), access, collection: null });
const left = ({ store: s, index, permits: p }: Install) => [s.docs, s.parts, s.originals, s.readings, index.rows, p.records, p.readings, p.figs, p.blobs, p.rows].map((m) => m.size);
const NONE = Array(10).fill(0);
/** Every permit was read by an older reader, so importing one again works it out again. */
const older = (p: MemoryPermits) => { for (const r of p.records.values()) r.reader = 'older'; };
const again = (x: Install, access?: Access) => importFile(x.core, pdf(access), quiet, async () => ({ result: permitReading(), resultId: '' }), x.permits);

test('passages too new for a search to list are deleted with their file', async () => {
  const x = install(), rows = new Set<string>();
  // AI Search as it is for a second or so: what was just indexed is there, but no search lists it.
  x.core.index = new AzureIndex('evidence', async (_, path, body: any) => { if (path.endsWith('/index')) for (const v of body.value) { if (v['@search.action'] === 'delete') rows.delete(v.id); else rows.add(v.id); } return { value: [] }; }, async (t) => t.map(() => [0]));
  const { doc } = await ingest(x.core, file()); assert.ok(rows.size); await x.ann.forget(doc.doc_id); assert.deepEqual([...rows], []);
  const s = (await ingest(x.core, file(inStore()))).doc; assert.ok(rows.size); await x.sue.remove(s.doc_id, 'wrong'); assert.deepEqual([...rows], []);

  const p = new MemoryPermits(), { doc_id } = await putPermit(p, privateTo('ann')); await describeFigures(p, doc_id, {}, quiet, async () => LOOKED);
  assert.deepEqual(new Set([...p.rows.values()].map((r) => r.p.kind)).has('figure'), true); p.slow = true; await forgetPermit(p, ANN, doc_id); assert.deepEqual([...p.rows.keys()], []);
});

test('a deletion that failed half way is finished within the hour', async () => {
  const x = install(), { doc } = await ingest(x.core, file()), permit = await putPermit(x.permits, privateTo('ann'));
  const down = (o: any, name: string, first: (id: string) => void = () => {}) => { const was = o[name]; o[name] = async (id: string) => { first(id); throw new Error('HTTP 503'); }; return () => { o[name] = was; }; };
  const up = [down(x.store, 'remove', (id) => { x.store.docs.delete(id); }), down(x.permits, 'remove', (id) => { x.permits.records.delete(id); })];
  await assert.rejects(x.ann.forget(doc.doc_id), /503/); await assert.rejects(forgetPermit(x.permits, ANN, permit.doc_id), /503/);
  assert.equal(await x.ann.get(doc.doc_id), null); assert.equal(await forgetPermit(x.permits, ANN, permit.doc_id), false, 'the person has nothing left to try again with');
  assert.ok(x.store.originals.size && x.permits.blobs.size, 'but the file is still there'); assert.deepEqual(await x.wake(), [], 'still down: the hourly job carries on');
  up.forEach((f) => f()); await x.wake(); assert.deepEqual(left(x), NONE);

  const y = install(), mine = (await ingest(y.core, file())).doc.doc_id, back = down(y.index, 'remove'); await assert.rejects(y.ann.forget(mine), /503/); back(); await y.wake(); assert.deepEqual(left(y), NONE, 'nor is one that failed at the start forgotten');
});

test('one deletion that keeps failing does not hold up the others, and a mark goes after an hour', async () => {
  const x = install(), p = coreFiles(x.core), said: string[] = [], at = new Date().toISOString(), wipe = p.wipe, wiped: string[] = [];
  for (const id of ['a', 'b']) await p.erasing.set(id, at); p.wipe = async (id) => { if (id === 'a') throw new Error('HTTP 503'); wiped.push(id); await wipe(id); };
  await finishErasing(p, (m) => said.push(m)); assert.deepEqual([wiped, said, (await p.erasing.list()).map((m) => m.id)], [['b'], ['a: still to be erased: HTTP 503'], ['a', 'b']], 'an import may still be running');
  await finishErasing(p, quiet, Date.parse(at) + KEEP_MS + 1); assert.deepEqual((await p.erasing.list()).map((m) => m.id), ['a'], 'kept until it works');
});

test('a permit deleted, or removed by a steward, while it is imported again does not come back', async () => {
  for (const [access, del] of [[privateTo('ann'), (x: Install, id: string) => forgetPermit(x.permits, ANN, id)], [inStore(), (x: Install, id: string) => removePermit(x.core, x.permits, SUE, id, 'wrong file')]] as const) {
    const x = install(), { doc_id } = await putPermit(x.permits, access); older(x.permits); let done: unknown;
    x.permits.during = async () => { x.permits.during = null; done = await del(x, doc_id); };
    await assert.rejects(again(x, access), (e) => e instanceof Refused && /deleted while it was being read/.test(e.message)); assert.ok(done); assert.deepEqual(left(x), NONE);
  }
  // Two imports of one file at once, and the first is deleted before the second ends. It had no record when the second began.
  const x = install(); x.permits.during = async () => { x.permits.during = null; await forgetPermit(x.permits, ANN, (await again(x)).doc_id); };
  await assert.rejects(again(x), Refused); assert.deepEqual(left(x), NONE);
});

test('the same for a core file, whether it is deleted while it is read or while it is indexed', async () => {
  for (const [access, del] of [[privateTo('ann'), (x: Install, id: string) => x.ann.forget(id)], [inStore(), (x: Install, id: string) => x.sue.remove(id, 'wrong file')]] as const) {
    const x = install(), { doc } = await ingest(x.core, file(access)); await x.store.putDoc({ ...doc, reader: 'older' });
    const put = x.index.put.bind(x.index); x.index.put = async (d, e) => { x.index.put = put; await del(x, doc.doc_id); await put(d, e); };
    await assert.rejects(ingest(x.core, file(access)), Refused); assert.deepEqual(left(x), NONE);
  }
  // A PDF is read before the core is asked to take it. What is deleted during that is no older deletion.
  const report = { content: 'A report.', pages: [{ pageNumber: 1, width: 8, height: 11, unit: 'inch', lines: [] }], tables: [], paragraphs: [], figures: [] } as any, y = install();
  y.core.components = components({ read: async () => report }); const load = (during = async () => {}) => importFile(y.core, { ...pdf(), name: 'r.pdf' }, quiet, async () => { await during(); return { result: report, resultId: '' }; }, y.permits);
  const { doc_id } = await load(); await y.store.putDoc({ ...(await y.store.getDoc(doc_id))!, reader: 'older' }); y.store.readings.clear();
  await assert.rejects(load(() => y.ann.forget(doc_id)), Refused); assert.deepEqual(left(y), NONE);
});

test('a file imported or shared again after it was deleted stays, and the hourly job leaves it alone', async () => {
  const x = install(), { doc } = await ingest(x.core, file()), permit = (await again(x)).doc_id; await x.ann.forget(doc.doc_id); await forgetPermit(x.permits, ANN, permit);
  await ingest(x.core, file()); await again(x); const now = left(x); await x.wake(); assert.deepEqual(left(x), now); assert.ok(await x.ann.get(doc.doc_id) && await x.permits.get(permit));

  const shared = await x.ann.share(doc.doc_id, { collection: 'Otway' }), sp = (await sharePermit(x.core, x.permits, ANN, permit, quiet))!.doc_id; await x.ann.remove(shared.doc_id, 'mine'); await removePermit(x.core, x.permits, ANN, sp, 'mine');
  await ingest(x.core, file()); await again(x); await x.ann.share(doc.doc_id, { collection: 'Otway' }); await sharePermit(x.core, x.permits, ANN, permit, quiet); await x.wake();
  assert.deepEqual([[...x.store.docs.keys()], [...x.permits.records.keys()]], [[shared.doc_id], [sp]], 'the shared copies, and nothing of the private ones'); assert.ok(x.store.originals.size === 1 && x.index.rows.size && x.permits.rows.size);

  // The deletion failed, then the same file is imported: the old one is cleared away first, and the new one is whole.
  const y = install(), id = (await ingest(y.core, file())).doc.doc_id, rm = y.index.remove.bind(y.index);
  for (const load of [() => ingest(y.core, file()), () => importFile(y.core, file(), quiet, undefined, y.permits)]) {
    y.index.remove = async () => { throw new Error('HTTP 503'); }; await assert.rejects(y.ann.forget(id)); y.index.remove = rm;
    assert.equal((await load()).did, 'loaded'); await y.wake(); assert.ok(await y.ann.get(id)); assert.ok(y.index.rows.size);
  }
});
