/**
 * The bulk lane: list a company's store, say what loading it would involve, wait for a yes, then load at a
 * set pace. It calls the same ingest() as a chat file. It can stop at any point and carry on later, because
 * each file's result is saved as it finishes.
 */
import { createHash } from 'node:crypto';
import { inStore } from './access';
import { componentFor, docId, ingest, type Core, type Incoming } from './ingest';

/** Where a company keeps its files. Blob storage first; SharePoint or a file share would be another of these. */
export interface FileSource {
  name: string;
  list(): AsyncIterable<{ key: string; size: number }>;
  read(key: string): Promise<Buffer>;
  /** The groups that may see this file in the source. Empty means everyone in the company. */
  groups(key: string): Promise<string[]>;
}
export interface BulkItem { key: string; size: number; state: 'waiting' | 'loaded' | 'already there' | 'removed' | 'failed'; tries: number; doc_id?: string; error?: string }
export interface BulkJob {
  job_id: string; source: string; collection: string; state: 'planned' | 'running' | 'stopped' | 'done';
  items: BulkItem[]; skipped: Array<{ key: string; reason: string }>; approved: { by: string; at: string } | null;
}
export const MAX_TRIES = 3;

export async function planBulk(core: Core, source: FileSource, collection: string, job_id: string): Promise<BulkJob> {
  if (!collection) throw new Error('a bulk load needs a collection');
  const job: BulkJob = { job_id, source: source.name, collection, state: 'planned', items: [], skipped: [], approved: null };
  for await (const f of source.list()) {
    if (!componentFor(core, f.key)) job.skipped.push({ key: f.key, reason: 'no reader for this kind of file' });
    else job.items.push({ key: f.key, size: f.size, state: 'waiting', tries: 0 });
  }
  job.items.sort((a, b) => a.key.localeCompare(b.key));
  return job;
}

export function summary(job: BulkJob) {
  const count = (s: BulkItem['state']) => job.items.filter((i) => i.state === s).length;
  const kinds: Record<string, number> = {};
  for (const i of job.items) { const k = i.key.split('.').pop()!.toLowerCase(); kinds[k] = (kinds[k] ?? 0) + 1; }
  return { job_id: job.job_id, state: job.state, files: job.items.length, megabytes: Math.round(job.items.reduce((s, i) => s + i.size, 0) / 1e5) / 10, kinds, waiting: count('waiting'), loaded: count('loaded'), already_there: count('already there'), left_out: count('removed'), skipped: job.skipped.length, failed: job.items.filter((i) => i.state === 'failed').map((i) => ({ key: i.key, error: i.error })) };
}

/** Files still to do, counting failures that have tries left. */
export const remaining = (job: BulkJob) => job.items.filter((i) => i.state === 'waiting' || (i.state === 'failed' && i.tries < MAX_TRIES)).length;

/** Load up to `limit` more files. Saves after each, so a crash repeats at most one, which is harmless. */
export async function runBulk(core: Core, source: FileSource, job: BulkJob, save: (j: BulkJob) => Promise<void>, opts: { limit?: number; stop?: () => boolean; load?: (f: Incoming) => Promise<{ doc_id: string; did: string }> } = {}): Promise<BulkJob> {
  if (!job.approved) throw new Error('this load has not been approved');
  job.state = 'running';
  let left = opts.limit ?? Infinity;
  for (const item of job.items) {
    if (item.state !== 'waiting' && !(item.state === 'failed' && item.tries < MAX_TRIES)) continue;
    if (left-- <= 0 || opts.stop?.()) { job.state = 'stopped'; break; }
    item.tries++;
    try {
      const load = opts.load ?? (async (f: Incoming) => { const r = await ingest(core, f); return { doc_id: r.doc.doc_id, did: r.did }; });
      const bytes = await source.read(item.key), access = inStore(await source.groups(item.key));
      const id = docId(createHash('sha256').update(bytes).digest('hex'), access);
      if (await core.store.marked('removed', id)) Object.assign(item, { state: 'removed', doc_id: id, error: undefined }); // a steward took it out
      else {
        const { doc_id, did } = await load({ name: item.key.split('/').pop()!, bytes, access, collection: job.collection });
        await core.store.unmark('shared', doc_id); // the company's own file now, whoever shared it first
        Object.assign(item, { state: did === 'already there' ? 'already there' : 'loaded', doc_id, error: undefined });
      }
    } catch (err) { Object.assign(item, { state: 'failed', error: (err as Error).message.slice(0, 300) }); }
    await save(job);
  }
  if (job.state === 'running') job.state = 'done';
  await save(job);
  return job;
}
