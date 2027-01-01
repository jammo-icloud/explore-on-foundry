/**
 * Public data sets an install can start from, so that the first question has something to find. The list is fixed
 * (profiles/starter-sets.json): a model can name a set, never an address. Each file must be exactly the one we
 * checked, by size and hash.
 */
import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { z } from 'zod';
import list from '../../profiles/starter-sets.json';
import { Refused } from './ingest';

const SetSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/), title: z.string(), about: z.string(),
  /** The company profile that knows how these files name things. */
  profile: z.string(), collection: z.string(), publisher: z.string(), licence: z.string(), credit: z.string(),
  pages: z.number(), cost_usd: z.number(), minutes: z.object({ text: z.number(), figures: z.number() }),
  /** The app's memory this set needs, in MB. A very large PDF is held whole while it is sent to be read. */
  needs_memory_mb: z.number().int().default(512),
  files: z.array(z.object({ name: z.string().regex(/^[\w.-]+$/), url: z.string().url().startsWith('https://'), page: z.string().url(), bytes: z.number().int().positive().max(120e6), sha256: z.string().regex(/^[0-9a-f]{64}$/),
    /** When `url` is a zip archive: where this file's entry starts in it, and its packed size. Only that part is downloaded. */
    part: z.object({ at: z.number().int().nonnegative(), packed: z.number().int().positive().max(50e6) }).optional() })).min(1),
});
export type StarterSet = z.infer<typeof SetSchema>;
export const STARTER_SETS: StarterSet[] = z.array(SetSchema).parse(list);

export type StarterState = { state: 'downloading' | 'loading' | 'failed'; at: string; why?: string };
/** Where a set's files and progress are kept. Live: lib/store-load.ts. */
export interface StarterPlace {
  state(id: string): Promise<StarterState | null>;
  note(id: string, s: StarterState): Promise<void>;
  has(collection: string, name: string, bytes: number): Promise<boolean>;
  put(collection: string, name: string, bytes: Buffer): Promise<void>;
  load(collection: string, by: string): Promise<void>;
}

const HEADER = 30, NAMES = 1024; // a zip entry's fixed header, and room for its name and extra fields
/** One file's bytes: all of `url`, or its part of the archive there. */
async function download(f: StarterSet['files'][number], get: typeof fetch): Promise<Buffer> {
  const end = f.part && f.part.at + HEADER + NAMES + f.part.packed - 1;
  const r = await get(f.url, { redirect: 'error', signal: AbortSignal.timeout(300_000), ...(f.part ? { headers: { range: `bytes=${f.part.at}-${end}` } } : {}) });
  // A server that ignores the range would send the whole archive, so anything but a part is turned away unread.
  if (r.status !== (f.part ? 206 : 200)) { await r.body?.cancel(); throw new Error(`${f.name}: HTTP ${r.status}`); }
  const b = Buffer.from(await r.arrayBuffer());
  if (!f.part) return b;
  const changed = new Refused(`${f.name} has changed since it was checked, so it was not loaded`);
  if (b.length < HEADER || b.readUInt32LE(0) !== 0x04034b50 || b.readUInt16LE(8) !== 8) throw changed;
  const from = HEADER + b.readUInt16LE(26) + b.readUInt16LE(28);
  try { return inflateRawSync(b.subarray(from, from + f.part.packed), { maxOutputLength: f.bytes }); } catch { throw changed; }
}

/** Download a set into the company's store and start loading it. Run again after a failure, it skips what it has. */
export async function fetchStarter(set: StarterSet, by: string, place: StarterPlace, get: typeof fetch = fetch): Promise<void> {
  for (const f of set.files) {
    if (await place.has(set.collection, f.name, f.bytes)) continue;
    const b = await download(f, get);
    if (b.length !== f.bytes || createHash('sha256').update(b).digest('hex') !== f.sha256) throw new Refused(`${f.name} has changed since it was checked, so it was not loaded`);
    await place.put(set.collection, f.name, b);
  }
  await place.load(set.collection, by);
  await place.note(set.id, { state: 'loading', at: new Date().toISOString() });
}
