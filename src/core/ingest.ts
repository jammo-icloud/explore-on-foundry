/**
 * The core: one function takes one file from bytes to searchable, citable records. Both lanes call it, and
 * they differ only in when. Register, read, standardize, embed, publish.
 */
import { createHash } from 'node:crypto';
import type { Component } from './component';
import type { Profile } from './profile';
import type { CoreStore, SearchIndex } from './store';
import type { Access, DocRecord } from './types';

export interface Core { store: CoreStore; index: SearchIndex; profile: Profile; components: ReadonlyArray<Component<any>> }
export interface Incoming { name: string; bytes: Buffer; access: Access; collection: string | null; source_url?: string | null }
export type Outcome = { doc: DocRecord; did: 'loaded' | 'already there' | 'access updated' };

/** Refused for a reason the person can act on. */
export class Refused extends Error {}

/**
 * A private copy and the store's copy of one file are separate records. Otherwise loading a file could
 * reveal that someone else already has it, or hand one person another's record.
 */
export function docId(sha256: string, access: Access): string {
  return createHash('sha256').update(`${sha256}|${access.scope === 'private' ? `private:${access.owner}` : 'store'}`).digest('hex').slice(0, 20);
}

export const componentFor = (core: Core, name: string) => core.components.find((c) => c.accepts(name)) ?? null;

export async function ingest(core: Core, f: Incoming, opts: { reading?: unknown } = {}): Promise<Outcome> {
  const component = componentFor(core, f.name);
  if (!component) throw new Refused(`${f.name}: no reader for this kind of file`);
  if (f.access.scope === 'private' && (!f.access.owner || f.collection)) throw new Refused('a private file needs an owner, and joins a collection only when it is shared');
  const access: Access = { ...f.access, groups: [...f.access.groups].sort(), country: f.access.country ?? core.profile.country };
  if (!access.country) throw new Refused(`${f.name}: no country is given, and the profile has no default`);

  // Register
  const sha256 = createHash('sha256').update(f.bytes).digest('hex');
  const id = docId(sha256, access);
  const before = await core.store.getDoc(id);
  const current = before && before.reader === component.reader;
  if (current && JSON.stringify(before.access) === JSON.stringify(access)) return { doc: before, did: 'already there' };
  await core.store.putOriginal(id, f.bytes);

  // Read. A saved reading is used again only for this same record.
  let reading = opts.reading ?? await core.store.getReading(id, component.reader);
  if (!reading) reading = await component.read(f.bytes, (name, png) => core.store.putPicture(id, name, png));
  await core.store.putReading(id, component.reader, reading);

  // Standardize
  const source_name = before?.source_name ?? f.name;
  const s = component.standardize(reading, { doc_id: id, source_name, profile: core.profile });
  for (const e of s.evidence) if (!component.types[e.type]) throw new Error(`${component.kind} made evidence of a type it did not declare: ${e.type}`);
  const doc: DocRecord = {
    doc_id: id, sha256, source_name, source_url: f.source_url ?? before?.source_url ?? null, collection: before?.collection ?? f.collection, kind: component.kind, type: s.type,
    access, reader: component.reader, entities: s.entities, evidence: s.evidence.length, claims: s.claims.length, notes: s.notes,
  };

  // Embed and publish. The document record goes last: until it exists, nothing can be returned.
  await core.store.putParts(id, { claims: s.claims, evidence: s.evidence });
  await core.index.put(doc, s.evidence);
  await core.store.putDoc(doc);
  return { doc, did: current ? 'access updated' : 'loaded' };
}
