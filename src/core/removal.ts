/**
 * Taking a file back out of the company's store. A data steward may remove any shared file; the person who
 * put it there may remove that one. A steward's removal lasts: later loads skip the file, and only a
 * steward can share it again. Every kind of document follows these rules, wherever it is kept.
 */
import { Refused, type Core } from './ingest';
import type { Principal } from './types';

const isSteward = (core: Core, who: Principal) => core.profile.stewards.includes(who.id);
const now = () => new Date().toISOString();

/** Before sharing. `id` is the id the file has, or would have, in the store. */
export async function allowSharing(core: Core, who: Principal, id: string): Promise<void> {
  if (!isSteward(core, who) && await core.store.marked('removed', id)) throw new Refused('a data steward removed this file from the store, so only a data steward can share it again');
}
/** After sharing. Someone who shares a file the store already had did not put it there. */
export async function noteShared(core: Core, who: Principal, id: string, isNew: boolean, collection?: string): Promise<void> {
  if (isNew) await core.store.mark('shared', id, { by: who.id, at: now() });
  await core.store.unmark('removed', id);
  await core.store.log({ at: now(), by: who.id, what: 'shared', doc_id: id, detail: collection });
}
/** Before removing: on what grounds this person may, or a refusal. */
export async function allowRemoval(core: Core, who: Principal, id: string): Promise<'data steward' | 'person who shared it'> {
  if (isSteward(core, who)) return 'data steward';
  if ((await core.store.marked('shared', id))?.by === who.id) return 'person who shared it';
  throw new Refused('only a data steward, or the person who shared it, can remove a shared file');
}
/** Then the removal itself. The mark goes first, so the next load leaves the file out; one running now is dealt with in erase.ts. */
export async function removeShared(core: Core, who: Principal, file: { doc_id: string; source_name: string }, reason: string, erase: () => Promise<void>): Promise<'data steward' | 'person who shared it'> {
  const as = await allowRemoval(core, who, file.doc_id);
  if (as === 'data steward') await core.store.mark('removed', file.doc_id, { by: who.id, at: now() });
  await erase();
  await core.store.unmark('shared', file.doc_id);
  await core.store.log({ at: now(), by: who.id, what: 'removed', doc_id: file.doc_id, detail: `${file.source_name}: ${reason}` });
  return as;
}
