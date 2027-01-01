// The queue worker: what each message does, what it queues next, and what happens when a try fails or is the last one.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import otway from '../profiles/otway.json';
import { components } from '../src/components';
import { Refused, type Core } from '../src/core/ingest';
import { ProfileSchema } from '../src/core/profile';
import { MemoryIndex, MemoryStore } from '../src/core/store';
import { importFile } from '../src/lib/importer';
import { BlobGate, lookNow } from '../src/lib/looking';
import { MemoryPermits } from '../src/lib/permit-store';
import { TRIES, wake, work, type Jobs } from '../src/lib/worker';
import { permitReading } from './permit';

const LAS = '~V\nVERS. 2.0:\nWRAP. NO:\n~W\nNULL. -1:\nWELL. Gull 1:\n~C\nD.M:\nGR.API: Gamma\n~A\n1 2\n';
const REPORT = { content: 'A report.', pages: [{ pageNumber: 1, width: 8, height: 11, unit: 'inch', lines: [] }], tables: [], paragraphs: [], figures: [{ id: '1.1', boundingRegions: [{ pageNumber: 1, polygon: [1, 1, 6, 1, 6, 5, 1, 5] }], caption: { content: 'Figure 1. A map of the basin.' } }] } as any;
/** A worker over memory. `files` are waiting, all of them Ann's. `said` is everything the worker did to them. */
function worker(files: Record<string, string> = {}, over: Partial<Jobs> = {}) {
  const said: string[] = [], warned: string[] = [], permits = new MemoryPermits();
  const core: Core = { store: new MemoryStore(), index: new MemoryIndex(), profile: ProfileSchema.parse(otway), components: components({ read: async () => REPORT, later: { todo: (_, learned) => ('look' in learned ? [] : ['look']), step: async () => 1, merge: (r) => r } }) };
  const jobs: Jobs = {
    describe: async (id, force) => { said.push(`describe ${id} ${force}`); return { described: 1, skipped: 0, tokens: 1 }; },
    look: async () => ({ more: false }), load: async () => ({ more: false, figures: [], later: false }),
    starters: () => { throw new Error('not in this test'); },
    imports: () => ({
      take: async (owner, id) => (owner === 'ann' && files[id] !== undefined ? { name: id, bytes: Buffer.from(files[id]), source_url: null } : null),
      done: async (owner, id) => { said.push(`done ${owner} ${id}`); delete files[id]; }, fail: async (owner, id, why) => { said.push(`fail ${owner} ${id}: ${why}`); },
    }),
    read: (f, log) => importFile(core, f, log, async (b) => ({ result: /permit/.test(b.toString()) ? permitReading() : REPORT, resultId: '' }), permits), ...over,
  };
  return { core, permits, said, warned, send: (msg: unknown, dequeueCount?: number) => work(jobs, msg, { log() {}, warn: (...a: unknown[]) => { warned.push(a.join(' ')); }, triggerMetadata: dequeueCount === undefined ? undefined : { dequeueCount } }) };
}

test('an imported file is its owner\'s alone, and only what has figures queues a next step', async () => {
  const w = worker({ 'a.las': LAS, 'p.pdf': 'a permit', 'r.pdf': 'a report' }), send = (id: string) => w.send({ import: id, owner: 'ann' });
  assert.deepEqual(await send('a.las'), [], 'a log is finished at once');
  const next = await send('p.pdf'), [permit] = w.permits.records.values(); assert.deepEqual(next, [{ describe: permit.doc_id }], 'a permit\'s figures are described next');
  assert.deepEqual(await send('r.pdf'), [{ look: true }], 'a report\'s figures are looked at next');
  assert.deepEqual([...(await w.core.store.listDocs()).map((d) => d.access), permit.access!].map((a) => [a.scope, a.owner]), Array(3).fill(['private', 'ann']));
  assert.deepEqual(w.said, ['done ann a.las', 'done ann p.pdf', 'done ann r.pdf']);
  assert.deepEqual([await send('a.las'), await w.send({ import: 'a.las', owner: 'bob' }), w.said.length], [[], [], 3], 'already dealt with, or not theirs: nothing happens');
});

test('a file that can\'t be used is failed at once; one a service failed on is tried again, and failed on the last try', async () => {
  const no = worker({ 'x.dwg': '?' }); assert.deepEqual(await no.send({ import: 'x.dwg', owner: 'ann' }, 1), []); assert.deepEqual(no.said, ['fail ann x.dwg: x.dwg: no reader for this kind of file']);
  const down = worker({ 'a.las': LAS }, { read: async () => { throw new Error('HTTP 503 at https://inside'); } }), msg = { import: 'a.las', owner: 'ann' };
  for (const n of [undefined, 1, TRIES - 1]) await assert.rejects(down.send(msg, n), /503/, 'thrown, so the queue tries again'); assert.deepEqual(down.said, [], 'still waiting');
  await assert.rejects(down.send(msg, TRIES), /503/); assert.deepEqual(down.said, ['fail ann a.las: it could not be read, after several tries'], 'its owner is told, without what went wrong inside');
  const late = worker({ 'a.las': LAS }, { read: async () => { throw new Refused('no country is given'); } }); assert.deepEqual(await late.send(msg, TRIES), []); assert.deepEqual(late.said, ['fail ann a.las: no country is given'], 'a reason they can act on is kept');
});

test('the other messages: what each does and what it queues', async () => {
  const d = worker(); assert.deepEqual([await d.send({ describe: 'p1' }), await d.send({ describe: 'p1', force: true }), await d.send({ describe: 'p1', force: 'yes' })], [[], [], []]); assert.deepEqual(d.said, ['describe p1 false', 'describe p1 true', 'describe p1 false']);
  for (const more of [true, false]) assert.deepEqual(await worker({}, { look: async () => ({ more }) }).send({ look: true }), more ? [{ look: true }] : []);
  const load = (r: { more: boolean; figures: string[]; later: boolean }) => worker({}, { load: async (c) => { assert.equal(c, 'Otway'); return r; } }).send({ load: 'Otway' });
  assert.deepEqual(await load({ more: false, figures: [], later: false }), []);
  assert.deepEqual(await load({ more: true, figures: ['p1', 'p2'], later: true }), [{ describe: 'p1' }, { describe: 'p2' }, { load: 'Otway' }, { look: true }]);
  for (const job of ['describe', 'look', 'load'] as const) await assert.rejects(worker({}, { [job]: async () => { throw new Error('down'); } }).send({ [job]: 'x' }, TRIES), /down/, `${job}: never lost in silence`);
});

test('a message nobody understands is reported and does nothing; a file without an owner is one', async () => {
  const w = worker({ 'a.las': LAS }); for (const bad of [null, 'text', {}, { import: 'a.las' }, { owner: 'ann' }]) assert.deepEqual(await w.send(bad), []);
  assert.equal(w.warned.length, 5); assert.match(w.warned[3], /not understood \{"import":"a\.las"\}/); assert.deepEqual([w.said, await w.core.store.listDocs()], [[], []]);
});

test('once an hour, files left waiting get a wake-up, and only then', async () => {
  const w = worker({ 'r.pdf': 'a report' }); assert.deepEqual(await wake(w.core, w.permits, () => {}), []); await w.send({ import: 'r.pdf', owner: 'ann' }); assert.deepEqual(await wake(w.core, w.permits, () => {}), [{ look: true }]);
  await lookNow(w.core, { enter: async () => ({ lost: () => false, leave: async () => {} }) }, () => {}); assert.deepEqual(await wake(w.core, w.permits, () => {}), []);
});

test('the lock is lost when it can\'t be renewed, and kept while it can', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] }); let up = true, released = 0;
  const lease = { acquireLease: async () => {}, renewLease: async () => { if (!up) throw new Error('down'); }, releaseLease: async () => { released++; } }, blob = { uploadData: async () => {}, getBlobLeaseClient: () => lease };
  const held = (await new BlobGate({ createIfNotExists: async () => {}, getBlockBlobClient: () => blob } as any).enter())!, pass = async (s: number) => { for (let i = 0; i < s; i += 5) { t.mock.timers.tick(5000); await Promise.resolve(); await Promise.resolve(); } };
  await pass(300); assert.equal(held.lost(), false, 'five minutes of renewals'); up = false;
  await pass(45); assert.equal(held.lost(), false, 'the lease still runs'); await pass(10); assert.equal(held.lost(), true, 'given up before someone else can take it, at 60 seconds');
  await held.leave(); assert.equal(released, 1);
});
