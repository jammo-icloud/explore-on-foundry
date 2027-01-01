/**
 * What takes too long for an import: a file is searchable first, and looked at more closely afterwards, one saved step
 * at a time. A stop or a restart costs the step it was on. One of these runs at a time (lib/looking.ts sees to that).
 */
import { publishAgain, type Core } from './ingest';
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
async function oneFile(core: Core, { doc_id: id, reader }: DocRecord, run: Run): Promise<boolean> {
  const component = core.components.find((c) => c.reader === reader), later = component?.later, reading = later && await core.store.getReading(id, reader);
  if (!component || !later || !reading) { await core.store.changeDoc(id, ({ later: _, ...d }) => d); return true; }
  const learned = await core.store.getLearned(id, reader);
  for (;;) {
    const [name] = later.todo(reading, learned);
    if (!name) { await publishAgain(core, component, id, reading, learned); run.log(`${id}: looked at, ${Object.keys(learned).length} steps`); return true; }
    if (run.stop()) return true;
    // Counted before the step, so that one which stops the whole process is given up too.
    const d = await core.store.changeDoc(id, (x) => (x.later ? { ...x, later: { ...x.later, tries: x.later.tries + 1 } } : x));
    if (!d) return erase(core, id);
    let value: unknown;
    if (d.later && d.later.tries > TRIES) value = { failed: `it did not work in ${TRIES} tries` };
    else try { value = await later.step(name, { reading, learned, picture: (n) => core.store.getPicture(id, n), original: () => core.store.getOriginal(id) }); }
    catch (err) { run.log(`${id} ${name}: ${(err as Error).message}`); if (!(err instanceof Lasting)) return false; value = { failed: err.message.slice(0, 300) }; }
    await core.store.putLearned(id, reader, name, value); learned[name] = value;
    const left = later.todo(reading, learned).length;
    // Deleted or shared while the step ran: what it just saved must not outlive the file.
    if (!await core.store.changeDoc(id, (x) => (x.later ? { ...x, later: { ...x.later, tries: 0, left, of: left + Object.keys(learned).length } } : x))) return erase(core, id);
  }
}
async function erase(core: Core, id: string): Promise<true> { await core.index.remove(id); await core.store.remove(id); return true; }
