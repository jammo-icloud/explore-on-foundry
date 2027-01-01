/**
 * What takes too long for an import: a file is searchable first, and looked at more closely afterwards, one saved step
 * at a time. A stop or a restart costs the step it was on. One of these runs at a time (lib/looking.ts sees to that).
 */
import type { Component } from './component';
import { coreFiles } from './erase';
import { componentFor, publishAgain, type Core } from './ingest';
import type { DocRecord } from './types';

export const TRIES = 5;
/** Trying again can't help: this picture, not the service, is the trouble. */
export class Lasting extends Error {}

export interface Run { stop(): boolean; log(m: string): void }
/** Private files first: someone in a chat is waiting for theirs. Then the one that has waited longest. */
export const waiting = (docs: DocRecord[]) => docs.filter((d) => d.later).sort((a, b) => Number(b.access.scope === 'private') - Number(a.access.scope === 'private') || a.later!.since.localeCompare(b.later!.since) || a.doc_id.localeCompare(b.doc_id));

/** Works until told to stop or nothing is left. Returns the files it had to put aside because a service failed; they wait for the next time. */
export async function lookFurther(core: Core, run: Run): Promise<Set<string>> {
  const aside = new Set<string>();
  while (!run.stop()) {
    const doc = waiting(await core.store.listDocs()).find((d) => !aside.has(d.doc_id));
    if (!doc) break;
    try { if (!await oneFile(core, doc, run)) aside.add(doc.doc_id); }
    catch (err) { run.log(`${doc.doc_id}: put aside: ${(err as Error).message}`); aside.add(doc.doc_id); }
  }
  return aside;
}

/** False: a service failed, so leave this file for now. */
async function oneFile(core: Core, { doc_id: id, reader: was, source_name }: DocRecord, run: Run): Promise<boolean> {
  const component = componentFor(core, source_name), later = component?.later;
  if (!component || !later) { await core.store.changeDoc(id, done); return true; }
  const { reader } = component, reading = (was === reader && await core.store.getReading(id, reader)) || await readAgain(core, component, id, run);
  if (!reading) return true;
  const learned = await core.store.getLearned(id, reader);
  for (;;) {
    const [name] = later.todo(reading, learned);
    if (!name) { await publishAgain(core, component, id, reading, learned); run.log(`${id}: looked at, ${Object.keys(learned).length} steps`); return true; }
    if (run.stop()) return true;
    // Counted before the step, so that one which stops the whole process is given up too.
    const d = await core.store.changeDoc(id, oneMore);
    if (!d) return wipe(core, id);
    let value: unknown;
    if (d.later && d.later.tries > TRIES) value = { failed: `it did not work in ${TRIES} tries` };
    else try { value = await later.step(name, { reading, learned, picture: (n) => core.store.getPicture(id, n), original: () => core.store.getOriginal(id) }); }
    catch (err) { run.log(`${id} ${name}: ${(err as Error).message}`); if (!(err instanceof Lasting)) return false; value = { failed: err.message.slice(0, 300) }; }
    await core.store.putLearned(id, reader, name, value); learned[name] = value;
    const left = later.todo(reading, learned).length;
    // Deleted or shared while the step ran: what it just saved must not outlive the file.
    if (!await core.store.changeDoc(id, (x) => (x.later ? { ...x, later: { ...x.later, tries: 0, left, of: left + Object.keys(learned).length } } : x))) return wipe(core, id);
  }
}
const oneMore = (x: DocRecord): DocRecord => (x.later ? { ...x, later: { ...x.later, tries: x.later.tries + 1 } } : x);
const done = ({ later: _, ...x }: DocRecord): DocRecord => x;

/**
 * The reader has changed since this file was read, so the steps it was waiting for no longer exist. It is read again
 * here, and keeps its place. What is published already stays searchable until the looking is done. Null when there is
 * nothing more to do: the file is gone, or it can't be read again, and then its notes say so.
 */
async function readAgain(core: Core, component: Component<any>, id: string, run: Run): Promise<unknown | null> {
  const d = await core.store.changeDoc(id, oneMore), bytes = d && await core.store.getOriginal(id);
  if (!d) { await wipe(core, id); return null; }
  if (!bytes || (d.later && d.later.tries > TRIES)) {
    run.log(`${id}: given up: it could not be read again`);
    await core.store.changeDoc(id, (x) => ({ ...done(x), notes: [...x.notes, 'its figures have not been looked at: it could not be read again. Import it again'] })); return null;
  }
  const saved = await core.store.getReading(id, component.reader), reading = saved ?? await component.read(bytes);
  if (!saved) { await component.pictures?.(reading, (name, png) => core.store.putPicture(id, name, png)); await core.store.putReading(id, component.reader, reading); }
  if (!await core.store.changeDoc(id, (x) => ({ ...x, reader: component.reader, ...(x.later ? { later: { ...x.later, tries: 0 } } : {}) }))) { await wipe(core, id); return null; }
  run.log(`${id}: read again with ${component.reader}`);
  return reading;
}
async function wipe(core: Core, id: string): Promise<true> { await coreFiles(core).wipe(id); return true; }
