// The real Otway folio (Geoscience Australia eCat 149358, CC BY 4.0). The files aren't in this repo, so this
// runs only when OTWAY_DIR points at a folder with las/*.las and, optionally, readings/<well>.json (saved
// Document Intelligence readings of the composite PDFs).
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { inStore, privateTo } from '../src/core/access';
import { planBulk, runBulk, summary, type FileSource } from '../src/core/bulk';
import { ingest, type Core } from '../src/core/ingest';
import { Library } from '../src/core/library';
import { ProfileSchema } from '../src/core/profile';
import { MemoryIndex, MemoryStore } from '../src/core/store';
import { components } from '../src/components';
import profile from '../profiles/otway.json';

const dir = process.env.OTWAY_DIR ?? '';
test('Otway: 28 real logs and two composites', { skip: !existsSync(join(dir, 'las')) && 'OTWAY_DIR is not set' }, async (t) => {
  const make = () => {
    const core: Core = { store: new MemoryStore(), index: new MemoryIndex(), profile: ProfileSchema.parse({ ...profile, stewards: ['sue'] }), components: components({ read: async (pdf) => JSON.parse(readFileSync(join(dir, 'readings', `${pdf}.json`), 'utf8')) }) };
    return { core, as: (id: string | null) => new Library(core, id ? { id, groups: [] } : null) };
  };
  const files = new Map<string, Buffer>(readdirSync(join(dir, 'las')).map((f) => [f, readFileSync(join(dir, 'las', f))]));
  if (existsSync(join(dir, 'readings'))) for (const f of readdirSync(join(dir, 'readings'))) files.set(f.replace('.json', '.pdf'), Buffer.from(f.replace('.json', '')));
  const src: FileSource = { name: 'folio', async *list() { for (const [key, b] of files) yield { key, size: b.length }; }, read: async (k) => files.get(k)!, groups: async () => [] };
  const x = make(), started = Date.now();
  const job = await planBulk(x.core, src, 'otway-folio', 'j'); job.approved = { by: 'sue', at: '' };
  await runBulk(x.core, src, job, async () => {});
  const lib = x.as('ann'), s = summary(job);
  t.diagnostic(`${JSON.stringify(s)} in ${Date.now() - started} ms`);
  assert.deepEqual(s.failed, []);
  const docs = await lib.list();
  for (const d of docs) if (d.notes.length) t.diagnostic(`${d.source_name}: ${d.notes.join('; ')}`);
  const before = await lib.places();
  t.diagnostic(`on the map before approval: ${before.placed.map((p) => `${p.name} (${p.status} ${p.crs} ${p.wgs84})`).join(', ') || 'none'}; off: ${before.unplaced.length}`);
  const r = await x.as('sue').review();
  for (const c of r.conflicts) t.diagnostic(`conflict: ${c.summary} | ${c.claims.map((k) => `${k.source_name}=${k.value}`).join(' ')}`);
  for (const p of r.proposals.slice(0, 8)) t.diagnostic(`proposal: ${p.question} ${JSON.stringify(p.rule)} ${p.hints.join('; ')}`);
  t.diagnostic(`${r.proposals.length} proposals`);
  await x.as('sue').approve({ kind: 'coordinate-system', collection: 'otway-folio', crs: 'GDA94' }, 'test');
  const after = await lib.places();
  t.diagnostic(`after approval: ${after.placed.length} on, off: ${after.unplaced.map((u) => `${u.name}: ${u.reason}`).join('; ') || 'none'}`);
  for (const p of after.placed) assert.ok(p.wgs84[0] > 138 && p.wgs84[0] < 144 && p.wgs84[1] < -36.5 && p.wgs84[1] > -41, `${p.name} is inside the folio's stated area`);
  const curves = (await Promise.all(docs.map((d) => lib.evidence(d.doc_id)))).flat().filter((e) => e.type === 'log-curve');
  const n = (i: string) => curves.filter((c) => c.interfaces.includes(i as never)).length;
  t.diagnostic(`${curves.length} curves: place ${n('Spatial')}, depth ${n('Vertical')}, time ${n('Temporal')}, meaning ${n('Measured')}`);
  t.diagnostic(`why not depth or time: ${[...new Set(curves.flatMap((c) => c.gaps.filter((g) => g.interface !== 'Measured').map((g) => `${c.source_name}: ${g.reason}`)))].join('; ')}`);
  // The other lane, private then shared, gives the same records.
  const y = make();
  for (const [name, bytes] of [...files].reverse()) { const { doc } = await ingest(y.core, { name, bytes, access: privateTo('ann'), collection: null }); assert.deepEqual(await y.as('bob').list().then((l) => l.filter((d) => d.access.scope === 'private')), []); await y.as('ann').share(doc.doc_id, { collection: 'otway-folio' }); }
  assert.deepEqual(await y.core.store.listDocs(), await x.core.store.listDocs());
  for (const d of docs) assert.deepEqual(await y.core.store.getParts(d.doc_id), await x.core.store.getParts(d.doc_id));
  assert.ok(inStore() && statSync(dir));
});
