/**
 * The import worker: one message, one step, so a long document never has to finish inside a tool call. What each step
 * needs is passed in, so every message can be tested. src/functions/documents.ts puts it on the queue.
 *
 * - { import: id, owner }: read one person's waiting file. The result is private to them.
 * - { load: collection }: load the next few files of a bulk load, then queue the next message.
 * - { describe: doc_id, force? }: describe a permit's figures (one vision call each).
 * - { starter: id, by }: download a public starter set into the store, then load it. `by` is the steward who said yes.
 * - { look: true }: a wake-up. Look at the figures of files already searchable, for a few minutes, then queue another.
 *
 * Retries come from the queue: 5 tries, then the poison queue.
 */
import type { InvocationContext } from '@azure/functions';
import { privateTo } from '../core/access';
import { coreFiles, finishErasing } from '../core/erase';
import { Refused, type Core, type Incoming } from '../core/ingest';
import { fetchStarter, STARTER_SETS, type StarterPlace } from '../core/starters';
import { waiting } from '../core/later';
import type { Imported } from './importer';
import type { Imports } from './imports';
import { permitFiles } from './ingest';
import type { PermitStore } from './permit-store';

export const TRIES = 5; // what the queue allows unless host.json says otherwise
type Log = (m: string) => void;
export interface Jobs {
  describe(docId: string, force: boolean, log: Log): Promise<{ described: number; skipped: number; tokens: number }>;
  look(log: Log): Promise<{ more: boolean }>;
  load(collection: string, log: Log): Promise<{ more: boolean; figures: string[]; later: boolean }>;
  starters(): StarterPlace;
  imports(): Pick<Imports, 'take' | 'done' | 'fail'>;
  read(f: Incoming, log: Log): Promise<Imported>;
}

/** Does what one message asks. Returns the messages to queue next. Throws to be tried again. */
export async function work(jobs: Jobs, msg: unknown, c: Pick<InvocationContext, 'log' | 'warn' | 'triggerMetadata'>): Promise<object[]> {
  const m = (msg ?? {}) as { import?: string; owner?: string; load?: string; describe?: string; force?: boolean; look?: boolean; starter?: string; by?: string }, log: Log = (t) => c.log(t);
  if (m.describe) {
    const r = await jobs.describe(String(m.describe), m.force === true, log);
    log(`DESCRIBED ${m.describe} ${r.described} figures, ${r.skipped} skipped, ${r.tokens} tokens`);
    return [];
  }
  if (m.look) return (await jobs.look(log)).more ? [{ look: true }] : [];
  if (m.load) {
    const r = await jobs.load(String(m.load), log);
    return [...r.figures.map((describe) => ({ describe })), ...(r.more ? [{ load: m.load }] : []), ...(r.later ? [{ look: true }] : [])];
  }
  const set = m.starter && m.by ? STARTER_SETS.find((s) => s.id === m.starter) : undefined;
  if (set) {
    const place = jobs.starters(), last = Number(c.triggerMetadata?.dequeueCount ?? 1) >= TRIES;
    try { await fetchStarter(set, m.by!, place); } catch (err) {
      if (err instanceof Refused || last) await place.note(set.id, { state: 'failed', at: new Date().toISOString(), why: err instanceof Refused ? err.message : 'it could not be downloaded, after several tries' });
      if (!(err instanceof Refused)) throw err;
      return [];
    }
    log(`STARTER ${set.id} in the store`);
    return [{ load: set.collection }];
  }
  if (m.import && m.owner) {
    const imports = jobs.imports(), f = await imports.take(m.owner, m.import);
    if (!f) return [];
    try {
      const r = await jobs.read({ ...f, access: privateTo(m.owner), collection: null }, log);
      await imports.done(m.owner, m.import);
      log(`IMPORTED ${r.doc_id} ${r.kind} ${r.did}`);
      return [...(r.figures ? [{ describe: r.doc_id }] : []), ...(r.later ? [{ look: true }] : [])];
    } catch (err) {
      const last = Number(c.triggerMetadata?.dequeueCount ?? 1) >= TRIES;
      if (err instanceof Refused || last) await imports.fail(m.owner, m.import, err instanceof Refused ? err.message : 'it could not be read, after several tries');
      if (!(err instanceof Refused)) throw err;
      return [];
    }
  }
  c.warn('import message not understood', JSON.stringify(msg));
  return [];
}

/** Once an hour: finish what was being deleted, then look for files put aside because a service was down, which have nothing left on the queue. */
export async function wake(core: Core, permits: PermitStore, log: Log): Promise<object[]> {
  for (const place of [coreFiles(core), permitFiles(permits)]) await finishErasing(place, log).catch((err) => log(`erasing: ${(err as Error).message}`));
  return waiting(await core.store.listDocs()).length ? [{ look: true }] : [];
}
