/**
 * The bulk lane, live. A data steward puts files in the `store` container, sees what loading them would
 * involve, and starts it. The worker takes a few files per queue message, so a load survives a restart.
 */
import { planBulk, remaining, runBulk, summary, type BulkJob, type FileSource } from '../core/bulk';
import { Refused, type Core } from '../core/ingest';
import type { StarterPlace, StarterState } from '../core/starters';
import type { Principal } from '../core/types';
import { container } from './doc-store';
import { importFile } from './importer';

export const CHUNK = 5;
const STALE_MS = 20 * 60_000;
type Saved = BulkJob & { updated_at: string };

export function collectionName(raw: unknown): string {
  const c = String(raw ?? '').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9 _.-]{1,60}$/.test(c)) throw new Refused('give a collection name: letters, numbers, spaces, dots and dashes, up to 60 characters');
  return c;
}
export function needSteward(core: Core, who: Principal | null): Principal {
  if (!who) throw new Refused('sign in first');
  if (!core.profile.stewards.includes(who.id)) throw new Refused('only a data steward can do this');
  return who;
}

const files = () => container('store');
const jobBlob = (c: string) => container('core').getBlockBlobClient(`jobs/${c}.json`);
const stopBlob = (c: string) => container('core').getBlockBlobClient(`jobs/${c}.stop`);

/** Everything here is for the whole company: only a steward can put a file in this container. */
export const storeSource = (collection: string): FileSource => ({
  name: 'store',
  async *list() { await files().createIfNotExists(); for await (const b of files().listBlobsFlat({ prefix: `${collection}/` })) yield { key: b.name, size: b.properties.contentLength ?? 0 }; },
  read: (key) => files().getBlobClient(key).downloadToBuffer(),
  groups: async () => [],
});
export async function putStoreFile(collection: string, name: string, bytes: Buffer) {
  await files().createIfNotExists();
  await files().getBlockBlobClient(`${collection}/${name}`).uploadData(bytes);
}
async function readJob(c: string): Promise<Saved | null> {
  try { return JSON.parse((await jobBlob(c).downloadToBuffer()).toString('utf8')); } catch (e) { if ((e as { statusCode?: number }).statusCode === 404) return null; throw e; }
}
async function saveJob(j: BulkJob) {
  await container('core').createIfNotExists();
  await jobBlob(j.collection).uploadData(Buffer.from(JSON.stringify({ ...j, updated_at: new Date().toISOString() })));
}
const active = (j: Saved | null) => j?.state === 'running' && Date.now() - Date.parse(j.updated_at) < STALE_MS;

export async function loadStatus(core: Core, collection: string) {
  const job = await readJob(collection), plan = await planBulk(core, storeSource(collection), collection, 'plan');
  const looking = (await core.store.listDocs()).filter((d) => d.later && d.access.scope === 'store' && d.collection === collection);
  return {
    collection, waiting_in_store: summary(plan), last_load: job && { ...summary(job), updated_at: job.updated_at },
    figures_in_background: looking.length ? { files: looking.length, left: looking.reduce((n, d) => n + d.later!.left, 0) } : null,
  };
}
export async function startLoad(core: Core, collection: string, who: Principal) {
  const before = await readJob(collection);
  if (active(before)) throw new Refused('this collection is already loading');
  const job = await planBulk(core, storeSource(collection), collection, `${collection} ${new Date().toISOString()}`);
  if (!job.items.length) throw new Refused(`nothing in "${collection}" can be loaded`);
  // Carry on from a stopped load rather than repeat it.
  const finished = new Map((before && before.state !== 'done' ? before.items : []).filter((i) => i.state === 'loaded' || i.state === 'already there').map((i) => [`${i.key}|${i.size}`, i]));
  job.items = job.items.map((i) => finished.get(`${i.key}|${i.size}`) ?? i);
  Object.assign(job, { state: 'running', approved: { by: who.id, at: new Date().toISOString() } });
  await stopBlob(collection).deleteIfExists();
  await saveJob(job);
  await core.store.log({ at: new Date().toISOString(), by: who.id, what: 'started load', detail: `${collection}: ${job.items.length} files` });
  return summary(job);
}
export async function stopLoad(core: Core, collection: string, who: Principal) {
  await stopBlob(collection).uploadData(Buffer.from(who.id));
  await core.store.log({ at: new Date().toISOString(), by: who.id, what: 'stopped load', detail: collection });
}
/** One queue message: load a few files. `more` is true when another message is needed. */
export async function loadChunk(core: Core, collection: string, log: (m: string) => void): Promise<{ more: boolean; figures: string[]; later: boolean }> {
  const job = await readJob(collection);
  if (!job || job.state !== 'running') return { more: false, figures: [], later: false };
  if (await stopBlob(collection).exists()) { await saveJob({ ...job, state: 'stopped' }); return { more: false, figures: [], later: false }; }
  const figures: string[] = []; let later = false;
  const left = (j: BulkJob) => remaining(j) > 0;
  // Between chunks the load is still running: 'stopped' means a person stopped it.
  const save = (j: BulkJob) => saveJob(j.state === 'stopped' && left(j) ? { ...j, state: 'running' } : j);
  const after = await runBulk(core, storeSource(collection), job, save, { limit: CHUNK, load: async (f) => { const r = await importFile(core, f, log); if (r.figures) figures.push(r.doc_id); later ||= r.later; return r; } });
  // A failed file is tried again in a later chunk, so a pass that reached the end may still have work.
  const more = left(after);
  if (more) await saveJob({ ...after, state: 'running' });
  return { more, figures, later };
}

const starterBlob = (id: string) => container('core').getBlockBlobClient(`jobs/starter-${id}.json`);
/** Starter sets use the same store and the same load as the company's own files. */
export const starterPlace = (core?: Core): StarterPlace => ({
  async state(id) { try { return JSON.parse((await starterBlob(id).downloadToBuffer()).toString('utf8')) as StarterState; } catch (e) { if ((e as { statusCode?: number }).statusCode === 404) return null; throw e; } },
  async note(id, s) { await container('core').createIfNotExists(); await starterBlob(id).uploadData(Buffer.from(JSON.stringify(s))); },
  async has(collection, name, bytes) { try { return (await files().getBlobClient(`${collection}/${name}`).getProperties()).contentLength === bytes; } catch (e) { if ((e as { statusCode?: number }).statusCode === 404) return false; throw e; } },
  put: putStoreFile,
  async load(collection, by) { if (!core) throw new Error('only the worker loads'); if (!active(await readJob(collection))) await startLoad(core, collection, { id: by, groups: [] }); },
});
