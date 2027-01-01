/** Texas permits and records, limited to what one person may see. Tools read permits only through this. */
import { canSee, inStore } from '../core/access';
import { settle } from '../core/erase';
import { Refused, docId, type Core } from '../core/ingest';
import { allowSharing, noteShared, removeShared } from '../core/removal';
import type { Access, Principal } from '../core/types';
import type { DocumentRecord } from './documents';
import { erasePermit, importPermit, permitFiles } from './ingest';
import type { PermitStore } from './permit-store';

export const accessOf = (d: DocumentRecord): Access => d.access ?? inStore();
export const listPermits = async (permits: PermitStore, who: Principal | null) => (await permits.list()).filter((d) => canSee(who, accessOf(d)));
export async function getPermit(permits: PermitStore, who: Principal | null, id: string): Promise<DocumentRecord | null> {
  const d = await permits.get(id);
  return d && canSee(who, accessOf(d)) ? d : null;
}
async function mine(permits: PermitStore, who: Principal | null, id: string): Promise<DocumentRecord | null> {
  const d = await getPermit(permits, who, id);
  return d && accessOf(d).scope === 'private' ? d : null;
}
/** Null when it isn't a permit of theirs, so the caller can look in the core. */
export async function sharePermit(core: Core, permits: PermitStore, who: Principal, id: string, log: (m: string) => void): Promise<DocumentRecord | null> {
  const d = await mine(permits, who, id);
  if (!d) return null;
  const storeId = docId(d.sha256, inStore());
  await allowSharing(core, who, storeId);
  await settle(permitFiles(permits), storeId);
  const there = await permits.get(storeId);
  const [bytes, reading] = await Promise.all([permits.original(id), permits.reading(id)]);
  if (!reading) throw new Refused('its reading is missing; import it again, then share it');
  const shared = await importPermit(permits, { name: d.source_name, bytes, access: inStore(), source_url: d.source_url ?? null }, { result: reading, resultId: '' }, log, id);
  await noteShared(core, who, shared.doc_id, !there);
  await forgetPermit(permits, who, id);
  return shared;
}
export async function forgetPermit(permits: PermitStore, who: Principal, id: string): Promise<boolean> {
  if (!await mine(permits, who, id)) return false;
  await erasePermit(permits, id);
  return true;
}

/** Take a shared permit out of the store. Null when it isn't a permit, so the caller can look in the core. */
export async function removePermit(core: Core, permits: PermitStore, who: Principal, id: string, reason: string): Promise<{ doc: DocumentRecord; as: string } | null> {
  const doc = await getPermit(permits, who, id);
  if (!doc || accessOf(doc).scope !== 'store') return null;
  return { doc, as: await removeShared(core, who, doc, reason, () => erasePermit(permits, id)) };
}
