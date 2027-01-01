/**
 * One file in, by either lane. A Texas permit goes to the permit reader, which checks its facts against the
 * regulator; everything else goes to the core. A PDF is read once, and what it says decides.
 */
import { createHash } from 'node:crypto';
import { coreFiles, settle } from '../core/erase';
import { docId, ingest, type Core, type Incoming } from '../core/ingest';
import { analyzeLayout, type Reading } from './azure-ai';
import { importPermit, isPermit, PERMIT_READER, permitFiles } from './ingest';
import { livePermits, type PermitStore } from './permit-store';

export interface Imported { doc_id: string; did: 'loaded' | 'already there' | 'access updated'; kind: string; figures: number; /** Its figures are still to be looked at, in the background. */ later: boolean; notes: string[] }

export async function importFile(core: Core, f: Incoming, log: (m: string) => void = () => {}, read: (pdf: Buffer) => Promise<Reading> = analyzeLayout, permits: PermitStore = livePermits): Promise<Imported> {
  const intoCore = async (reading?: unknown): Promise<Imported> => { const { doc, did } = await ingest(core, f, { reading, settled: true }); return { doc_id: doc.doc_id, did, kind: doc.type, figures: 0, later: Boolean(doc.later), notes: doc.notes }; };
  const id = docId(createHash('sha256').update(f.bytes).digest('hex'), f.access);
  await settle(coreFiles(core), id); await settle(permitFiles(permits), id);
  if (!/\.pdf$/i.test(f.name)) return intoCore();
  const permit = await permits.get(id);
  if (permit && permit.reader !== PERMIT_READER) {
    const saved = await permits.reading(id);
    if (saved) { const rec = await importPermit(permits, { name: permit.source_name, bytes: f.bytes, access: f.access, source_url: f.source_url ?? permit.source_url ?? null }, { result: saved, resultId: '' }, log, id); return { doc_id: id, did: 'loaded', kind: rec.form, figures: 0, later: false, notes: [] }; }
  }
  if (permit) return { doc_id: id, did: 'already there', kind: permit.form, figures: 0, later: false, notes: [] };
  const reader = core.components.find((c) => c.accepts(f.name))?.reader;
  if (reader && await core.store.getReading(id, reader)) return intoCore(); // read before: no second charge
  const r = await read(f.bytes);
  if (!isPermit(r.result)) return intoCore({ ...r.result, result_id: r.resultId });
  const rec = await importPermit(permits, { name: f.name, bytes: f.bytes, access: f.access, source_url: f.source_url ?? null }, r, log);
  return { doc_id: rec.doc_id, did: 'loaded', kind: rec.form, figures: rec.figures ?? 0, later: false, notes: [] };
}
