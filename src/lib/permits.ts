/** Texas permits and records, limited to what one person may see. Tools read permits only through this. */
import { canSee, inStore } from '../core/access';
import { Refused, docId, type Core } from '../core/ingest';
import { allowSharing, noteShared, removeShared } from '../core/removal';
import type { Access, Principal } from '../core/types';
import { deleteDocumentPassages } from './azure-ai';
import { DOCUMENTS, container, getReading, getRecord, listRecords, removeRecord } from './doc-store';
import type { DocumentRecord } from './documents';
import { importPermit } from './ingest';

export const accessOf = (d: DocumentRecord): Access => d.access ?? inStore();
export const listPermits = async (who: Principal | null) => (await listRecords()).filter((d) => canSee(who, accessOf(d)));
export async function getPermit(who: Principal | null, id: string): Promise<DocumentRecord | null> {
  const d = await getRecord(id);
  return d && canSee(who, accessOf(d)) ? d : null;
}
async function mine(who: Principal | null, id: string): Promise<DocumentRecord | null> {
  const d = await getPermit(who, id);
  return d && accessOf(d).scope === 'private' ? d : null;
}
/** Null when it isn't a permit of theirs, so the caller can look in the core. */
export async function sharePermit(core: Core, who: Principal, id: string, log: (m: string) => void): Promise<DocumentRecord | null> {
  const d = await mine(who, id);
  if (!d) return null;
  const storeId = docId(d.sha256, inStore());
  await allowSharing(core, who, storeId);
  const there = await getRecord(storeId);
  const [bytes, reading] = await Promise.all([container(DOCUMENTS).getBlobClient(`${id}.pdf`).downloadToBuffer(), getReading(id)]);
  if (!reading) throw new Refused('its reading is missing; import it again, then share it');
  const shared = await importPermit({ name: d.source_name, bytes, access: inStore(), source_url: d.source_url ?? null }, { result: reading, resultId: '' }, log, id);
  await noteShared(core, who, shared.doc_id, !there);
  await forgetPermit(who, id);
  return shared;
}
export async function forgetPermit(who: Principal, id: string): Promise<boolean> {
  if (!await mine(who, id)) return false;
  await erase(id);
  return true;
}
/** Search first: if this fails part way, the record is still there to try again. */
async function erase(id: string) { await deleteDocumentPassages(id); await removeRecord(id); }

/** Take a shared permit out of the store. Null when it isn't a permit, so the caller can look in the core. */
export async function removePermit(core: Core, who: Principal, id: string, reason: string): Promise<{ doc: DocumentRecord; as: string } | null> {
  const doc = await getPermit(who, id);
  if (!doc || accessOf(doc).scope !== 'store') return null;
  return { doc, as: await removeShared(core, who, doc, reason, () => erase(id)) };
}
