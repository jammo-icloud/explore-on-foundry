// Permits: what describing figures, sharing and deleting leave behind, and who a search may answer.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inStore, privateTo } from '../src/core/access';
import { MemoryIndex, MemoryStore } from '../src/core/store';
import { hybridQuery } from '../src/lib/azure-ai';
import { aiWords, ownWords } from '../src/lib/figures';
import { describeFigures } from '../src/lib/ingest';
import { MemoryPermits } from '../src/lib/permit-store';
import { forgetPermit, sharePermit } from '../src/lib/permits';
import { LOOKED, putPermit } from './permit';

const ANN = { id: 'ann', groups: [] }, ask = async () => LOOKED, quiet = () => {};
const core = () => ({ store: new MemoryStore(), index: new MemoryIndex(), profile: { stewards: [] } as any, components: [] });
const left = (p: MemoryPermits) => [p.records.size, p.figs.size, p.readings.size, p.blobs.size, p.rows.size];

test('a permit\'s figures are described, and what the model said is kept apart from what is printed', async () => {
  const p = new MemoryPermits(), { doc_id } = await putPermit(p, privateTo('ann'));
  assert.deepEqual(await describeFigures(p, doc_id, {}, quiet, ask), { described: 1, skipped: 0, tokens: 1 });
  const [row] = [...p.rows.values()].filter((r) => r.p.kind === 'figure'); assert.deepEqual(row.access, { ...privateTo('ann'), country: 'US' });
  assert.equal(ownWords(row.p.text), 'Map on page 1: Area of review.'); assert.match(aiWords(row.p.text), /described by AI\): A map of 777[\s\S]*Labels \(read by AI\): .*Wells: 777 \(unconfirmed\)/);
});

test('a permit deleted or shared while its figures are described does not come back', async () => {
  const p = new MemoryPermits(), { doc_id } = await putPermit(p, privateTo('ann'));
  p.during = async () => { p.during = null; await forgetPermit(p, ANN, doc_id); };
  await describeFigures(p, doc_id, {}, quiet, ask); assert.equal(p.during, null, 'it was deleted during the embedding call');
  assert.deepEqual(left(p), [0, 0, 0, 0, 0]);

  const q = new MemoryPermits(), mine = (await putPermit(q, privateTo('ann'))).doc_id; let shared = '';
  q.during = async () => { q.during = null; shared = (await sharePermit(core(), q, ANN, mine, quiet))!.doc_id; };
  await describeFigures(q, mine, {}, quiet, ask);
  assert.deepEqual([[...q.records.keys()], [...q.figs.keys()], [...new Set([...q.rows.values()].map((r) => r.p.doc_id))]], [[shared], [shared], [shared]], 'only the shared copy');
  await describeFigures(q, shared, {}, quiet, ask); assert.ok([...q.rows.values()].some((r) => /777/.test(r.p.text)), 'and its figures still get their turn');
});

test('describing figures does not undo another change to the record', async () => {
  const p = new MemoryPermits(), { doc_id } = await putPermit(p, inStore());
  p.during = async () => { await p.change(doc_id, (r) => ({ ...r, source_url: 'https://x/new.pdf' })); };
  await describeFigures(p, doc_id, {}, quiet, ask); assert.equal((await p.get(doc_id))!.source_url, 'https://x/new.pdf');
});

test('sharing a permit leaves none of the private copy, in the search index or anywhere else', async () => {
  const p = new MemoryPermits(), mine = (await putPermit(p, privateTo('ann'))).doc_id; await describeFigures(p, mine, {}, quiet, ask);
  const { doc_id } = (await sharePermit(core(), p, ANN, mine, quiet))!; assert.notEqual(doc_id, mine);
  for (const m of [p.records, p.figs, p.readings, p.blobs, p.rows]) for (const k of m.keys()) assert.ok(!k.includes(mine), k);
  assert.ok([...p.rows.values()].every((r) => r.access.scope === 'store' && r.access.owner === null)); assert.ok([...p.rows.values()].some((r) => /777/.test(r.p.text)), 'what was learned goes along');
});

test('the permit search asks only for what the person may see', () => {
  const filter = (who: typeof ANN | null) => hybridQuery(who, 'x', [0], { well_id: 'SWD-034' }).filter;
  assert.match(filter(ANN), /scope eq 'private' and owner eq 'ann'/); assert.ok(!filter(null).includes('private')); assert.match(filter(null), /^\(scope eq 'store' and not groups\/any\(\)\) and /);
});
