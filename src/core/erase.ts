/**
 * Deleted means gone. Every deletion first leaves a mark, and the mark stays for an hour, for three reasons:
 *
 * - An import of the same file may be running. It looks for the mark after it has saved, and takes everything back out.
 * - The deletion may fail half way, when the record people could try again with is already gone.
 * - A search may not list passages that were indexed a moment ago, so some could be missed.
 *
 * So once an hour every marked file is erased again. Importing a marked file finishes the deletion first. Permits and
 * the core both use this.
 */
import type { Core } from './ingest';

/** What is being erased, and since when. */
export interface Erasing { set(id: string, at: string): Promise<void>; get(id: string): Promise<string | null>; clear(id: string): Promise<void>; list(): Promise<Array<{ id: string; at: string }>> }
/** Somewhere files are kept. `wipe` removes all there is of one file, and is no error when there is nothing. `also`: passages only just indexed. */
export interface Place { erasing: Erasing; wipe(id: string, also?: string[]): Promise<void> }

/** Longer than any import takes. */
export const KEEP_MS = 60 * 60_000;

export async function erase(p: Place, id: string): Promise<void> { await p.erasing.set(id, new Date().toISOString()); await p.wipe(id); }
/** Before anything is read or saved for a new import. From here on, a mark means: deleted while this import ran. */
export async function settle(p: Place, id: string): Promise<void> { if (await p.erasing.get(id)) { await p.wipe(id); await p.erasing.clear(id); } }
/** After an import has saved everything. True: it was deleted meanwhile, and what was saved is gone again. */
export async function erasedMeanwhile(p: Place, id: string, indexed: string[]): Promise<boolean> { if (!await p.erasing.get(id)) return false; await p.wipe(id, indexed); return true; }

/** Once an hour. One that fails is left for the next time and does not hold up the others. */
export async function finishErasing(p: Place, log: (m: string) => void, now = Date.now()): Promise<void> {
  for (const { id, at } of await p.erasing.list()) try {
    if (await p.erasing.get(id) !== at) continue; // imported or deleted again since the list was made
    await p.wipe(id);
    if (now - Date.parse(at) > KEEP_MS) await p.erasing.clear(id);
  } catch (err) { log(`${id}: still to be erased: ${(err as Error).message}`); }
}

export const coreFiles = ({ store, index }: Core): Place => ({
  erasing: {
    set: (id, at) => store.mark('erasing', id, { by: '', at }), get: async (id) => (await store.marked('erasing', id))?.at ?? null,
    clear: (id) => store.unmark('erasing', id), list: () => store.allMarked('erasing'),
  },
  /** Search first: what the file said is where the ids of its passages are. */
  async wipe(id, also = []) { const parts = await store.getParts(id); await index.remove(id, [...also, ...(parts?.evidence ?? []).map((e) => e.id)]); await store.remove(id); },
});
