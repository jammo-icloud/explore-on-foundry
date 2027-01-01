// Both stores must behave the same. The Azure one runs against Azurite, Microsoft's local storage emulator:
//   npx azurite --silent --skipApiVersionCheck --inMemoryPersistence &   then   AZURITE=1 npm test
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { BlobServiceClient } from '@azure/storage-blob';
import { TableClient } from '@azure/data-tables';
import { inStore } from '../src/core/access';
import { MemoryStore, type CoreStore } from '../src/core/store';
import { AzureStore } from '../src/core/store-azure';
import { BlobGate } from '../src/lib/looking';
import type { DocRecord } from '../src/core/types';

const DEV = 'UseDevelopmentStorage=true';
const doc = (id: string): DocRecord => ({ doc_id: id, sha256: 'x', source_name: 'a.las', source_url: null, collection: 's', kind: 'k', type: 't', access: inStore(['g'], 'AU'), reader: 'r 1', entities: [], evidence: 0, claims: 0, notes: ['n'] });
const A = 'a'.repeat(20), B = 'b'.repeat(20);

async function contract(s: CoreStore) {
  assert.deepEqual([await s.getDoc(A), await s.getOriginal(A), await s.getReading(A, 'r 1'), await s.getParts(A), await s.listDocs(), await s.rules()], [null, null, null, null, [], []]);
  await s.putOriginal(A, Buffer.from('one')); await s.putOriginal(A, Buffer.from('two'));
  assert.equal((await s.getOriginal(A))!.toString(), 'one', 'an original never changes');
  await s.putReading(A, 'r 1', { v: 1 }); await s.putReading(A, 'r 1', { v: 2 }); await s.putReading(A, 'r 2', { v: 3 });
  assert.deepEqual([await s.getReading(A, 'r 1'), await s.getReading(A, 'r 2')], [{ v: 1 }, { v: 3 }]);
  await s.putLearned(A, 'r 1', 'look 1.1', { v: 1 }); await s.putLearned(A, 'r 1', 'look 1.1', { v: 2 }); await s.putLearned(A, 'r 1', 'look 1.2', null); await s.putLearned(A, 'r 2', 'x', 1);
  assert.deepEqual(await s.getLearned(A, 'r 1'), { 'look 1.1': { v: 2 }, 'look 1.2': null }); assert.deepEqual(await s.getLearned(B, 'r 1'), {});
  await s.putParts(A, { claims: [], evidence: [] }); await s.putDoc(doc(A)); await s.putDoc(doc(B)); await s.putDoc({ ...doc(A), notes: [] });
  assert.deepEqual((await s.listDocs()).map((d) => [d.doc_id, d.notes.length]), [[A, 0], [B, 1]]);
  const note = (n: string) => s.changeDoc(A, (d) => ({ ...d, notes: [...d.notes, n] })); await Promise.all([note('p'), note('q'), note('r')]);
  assert.deepEqual([...(await s.getDoc(A))!.notes].sort(), ['p', 'q', 'r'], 'no change is lost');
  await s.remove(A); assert.deepEqual([await note('s'), await s.getLearned(A, 'r 1')], [null, {}], 'a removed record stays removed');
  assert.deepEqual([await s.getDoc(A), await s.getOriginal(A), await s.getReading(A, 'r 2'), await s.getParts(A)], [null, null, null, null]);
  assert.ok(await s.getDoc(B)); await s.remove(A);
  const rule = { kind: 'coordinate-system', collection: 's', crs: 'GDA94' } as const;
  const both = await Promise.allSettled([s.addRule(0, rule, 'sue', 'x'), s.addRule(0, rule, 'tom', 'y')]);
  assert.deepEqual(both.map((r) => r.status).sort(), ['fulfilled', 'rejected'], 'two approvals at once: one wins');
  await s.undoRule(1, 'sue'); assert.equal((await s.rules())[0].undone!.by, 'sue');
  await assert.rejects(s.undoRule(9, 'sue'), /no such rule/);
  assert.equal(await s.marked('shared', A), null); await s.unmark('shared', A);
  await s.mark('shared', A, { by: 'ann', at: '1' }); await s.mark('shared', A, { by: 'bob', at: '2' });
  assert.deepEqual([await s.marked('shared', A), await s.marked('removed', A)], [{ by: 'bob', at: '2' }, null]);
  await s.unmark('shared', A); assert.equal(await s.marked('shared', A), null);
  await s.log({ at: new Date().toISOString(), by: 'sue', what: 'x' });
}
test('store contract: memory', () => contract(new MemoryStore()));
test('store contract: Azure storage (Azurite)', { skip: !process.env.AZURITE && 'AZURITE is not set' }, async () => {
  const run = randomUUID().replace(/-/g, '').slice(0, 12);
  await contract(new AzureStore(BlobServiceClient.fromConnectionString(DEV).getContainerClient(`t${run}`), (n) => TableClient.fromConnectionString(DEV, `${n}${run}`)));
});
test('only one job passes the gate (Azurite)', { skip: !process.env.AZURITE && 'AZURITE is not set' }, async () => {
  const c = BlobServiceClient.fromConnectionString(DEV).getContainerClient(`g${randomUUID().slice(0, 8)}`), a = new BlobGate(c), b = new BlobGate(c), held = await a.enter();
  assert.ok(held && !held.lost()); assert.equal(await b.enter(), null); await held.leave(); const next = await b.enter(); assert.ok(next); await next.leave();
});
