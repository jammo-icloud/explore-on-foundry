/**
 * The core: one function takes one file from bytes to searchable, citable records. Both lanes call it, and
 * they differ only in when. Register, read, standardize, embed, publish.
 */
import { createHash } from 'node:crypto';
import type { Component, Learned, Standardized } from './component';
import { coreFiles, erasedMeanwhile, settle } from './erase';
import type { Profile } from './profile';
import type { CoreStore, SearchIndex } from './store';
import type { Access, DocRecord } from './types';

export interface Core { store: CoreStore; index: SearchIndex; profile: Profile; components: ReadonlyArray<Component<any>> }
export interface Incoming { name: string; bytes: Buffer; access: Access; collection: string | null; source_url?: string | null }
export type Outcome = { doc: DocRecord; did: 'loaded' | 'already there' | 'access updated' };

/** Refused for a reason the person can act on. */
export class Refused extends Error {}
export const DELETED = 'it was deleted while it was being read, so nothing of it was kept';

/**
 * A private copy and the store's copy of one file are separate records. Otherwise loading a file could
 * reveal that someone else already has it, or hand one person another's record.
 */
export function docId(sha256: string, access: Access): string {
  return createHash('sha256').update(`${sha256}|${access.scope === 'private' ? `private:${access.owner}` : 'store'}`).digest('hex').slice(0, 20);
}

export const componentFor = (core: Core, name: string) => core.components.find((c) => c.accepts(name)) ?? null;

export async function ingest(core: Core, f: Incoming, opts: { reading?: unknown; /** Its pictures are already stored. */ kept?: boolean; /** The caller has settled an earlier deletion, before it did anything else. */ settled?: boolean } = {}): Promise<Outcome> {
  const component = componentFor(core, f.name);
  if (!component) throw new Refused(`${f.name}: no reader for this kind of file`);
  if (f.access.scope === 'private' && (!f.access.owner || f.collection)) throw new Refused('a private file needs an owner, and joins a collection only when it is shared');
  const access: Access = { ...f.access, groups: [...f.access.groups].sort(), country: f.access.country ?? core.profile.country };
  if (!access.country) throw new Refused(`${f.name}: no country is given, and the profile has no default`);

  // Register
  const sha256 = createHash('sha256').update(f.bytes).digest('hex');
  const id = docId(sha256, access);
  if (!opts.settled) await settle(coreFiles(core), id);
  const before = await core.store.getDoc(id);
  const current = before && before.reader === component.reader;
  if (current && JSON.stringify(before.access) === JSON.stringify(access)) return { doc: before, did: 'already there' };
  await core.store.putOriginal(id, f.bytes);

  // Read. A saved reading is used again only for this same record.
  const saved = await core.store.getReading(id, component.reader), reading = opts.reading ?? saved ?? await component.read(f.bytes);
  if (!saved && !opts.kept) await component.pictures?.(reading, (name, png) => core.store.putPicture(id, name, png));
  await core.store.putReading(id, component.reader, reading);

  // Standardize
  const source_name = before?.source_name ?? f.name;
  const learned = component.later ? await core.store.getLearned(id, component.reader) : {}, s = records(core, component, { doc_id: id, source_name }, reading, learned);
  const left = component.later?.todo(reading, learned).length ?? 0;
  const doc: DocRecord = {
    doc_id: id, sha256, source_name, source_url: f.source_url ?? before?.source_url ?? null, collection: before?.collection ?? f.collection, kind: component.kind, type: s.type,
    access, reader: component.reader, entities: s.entities, evidence: s.evidence.length, claims: s.claims.length, notes: s.notes,
    ...(before?.answers ? { answers: before.answers } : {}),
    ...(left ? { later: { left, of: left + Object.keys(learned).length, tries: 0, since: before?.later?.since ?? new Date().toISOString() } } : {}),
  };

  // Embed and publish. The document record goes last: until it exists, nothing can be returned.
  await core.store.putParts(id, { claims: s.claims, evidence: s.evidence });
  await core.index.put(doc, s.evidence);
  await core.store.putDoc(doc);
  if (await erasedMeanwhile(coreFiles(core), id, s.evidence.map((e) => e.id))) throw new Refused(DELETED);
  return { doc, did: current ? 'access updated' : 'loaded' };
}

function records(core: Core, component: Component<any>, d: { doc_id: string; source_name: string }, reading: unknown, learned: Learned): Standardized {
  const s = component.standardize(component.later ? component.later.merge(reading, learned) : reading, { ...d, profile: core.profile });
  for (const e of s.evidence) if (!component.types[e.type]) throw new Error(`${component.kind} made evidence of a type it did not declare: ${e.type}`);
  return s;
}

/** The same file once more, with all that was learned since. If its record changes meanwhile, e.g. who may see it, it starts over, so an old access rule is never written back. */
export async function publishAgain(core: Core, component: Component<any>, id: string, reading: unknown, learned: Learned): Promise<void> {
  for (let indexed: string[] = []; ;) {
    const d = await core.store.getDoc(id);
    if (!d) return coreFiles(core).wipe(id, indexed);
    const s = records(core, component, d, reading, learned), { later: _, ...rest } = d, doc: DocRecord = { ...rest, type: s.type, entities: s.entities, evidence: s.evidence.length, claims: s.claims.length, notes: s.notes };
    await core.store.putParts(id, { claims: s.claims, evidence: s.evidence });
    await core.index.put(doc, s.evidence); indexed = s.evidence.map((e) => e.id);
    let same = false; await core.store.changeDoc(id, (now) => { same = JSON.stringify(now) === JSON.stringify(d); return same ? doc : now; });
    if (same) return;
  }
}
