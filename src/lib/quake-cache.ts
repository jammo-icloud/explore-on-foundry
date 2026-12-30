/**
 * The only way this app reaches USGS: one saved copy of the region's catalog, shared by everything.
 *
 * USGS is a free public service, so no tool call, map or user ever queries it directly. One fetch
 * gets the whole region (usgs.ts, REGION), page by page if it needs to; every search then runs against the copy. It is:
 * - refreshed at most once every REFRESH_HOURS, whatever the traffic or number of instances;
 * - kept in the Function's own storage, so a restart or a second instance doesn't fetch again;
 * - still served when it is old and USGS can't be reached. Failed tries are RETRY_MINUTES apart.
 *
 * A fetch must first be claimed in storage (a conditional write only one instance can win). If
 * storage can't be reached there is no claim, so no fetch: failures never turn into more traffic.
 */

import { BlobServiceClient } from '@azure/storage-blob';
import { DefaultAzureCredential } from '@azure/identity';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fetchCatalog, type Catalog } from './usgs';

export const REFRESH_HOURS = 25;
export const RETRY_MINUTES = 15;
const CONTAINER = 'cache';
const DATA = 'usgs-catalog.json';
const CLAIM = 'usgs-last-try.json';

export interface CacheStore {
  read(): Promise<Catalog | null>;
  write(c: Catalog): Promise<void>;
  /** True for one caller only, and only if nobody has claimed a fetch in the last gapMs. */
  claim(now: Date, gapMs: number): Promise<boolean>;
}

const status = (e: unknown) => (e as { statusCode?: number }).statusCode;

/** Deployed: the Function's own storage account, with its managed identity. */
class BlobStore implements CacheStore {
  private box;
  constructor(account: string) {
    this.box = new BlobServiceClient(`https://${account}.blob.core.windows.net`, new DefaultAzureCredential()).getContainerClient(CONTAINER);
  }
  async read() {
    try { return JSON.parse((await this.box.getBlobClient(DATA).downloadToBuffer()).toString('utf8')) as Catalog; }
    catch (e) { if (status(e) === 404) return null; throw e; }
  }
  async write(c: Catalog) {
    const body = Buffer.from(JSON.stringify(c));
    await this.box.getBlockBlobClient(DATA).uploadData(body, { blobHTTPHeaders: { blobContentType: 'application/json' } });
  }
  async claim(now: Date, gapMs: number) {
    await this.box.createIfNotExists();
    const blob = this.box.getBlockBlobClient(CLAIM);
    let conditions: { ifMatch?: string; ifNoneMatch?: string } = { ifNoneMatch: '*' };
    try {
      const p = await blob.getProperties();
      if (now.getTime() - p.lastModified!.getTime() < gapMs) return false;
      conditions = { ifMatch: p.etag };
    } catch (e) { if (status(e) !== 404) throw e; }
    const body = JSON.stringify({ at: now.toISOString() });
    try { await blob.upload(body, Buffer.byteLength(body), { conditions }); return true; }
    catch (e) { if (status(e) === 409 || status(e) === 412) return false; throw e; }
  }
}

/** Local runs: files under local/cache (git-ignored), so restarting doesn't fetch again. */
export class FileStore implements CacheStore {
  constructor(private dir = join(process.cwd(), 'local', 'cache')) {}
  private async json<T>(name: string): Promise<T | null> {
    try { return JSON.parse(await readFile(join(this.dir, name), 'utf8')) as T; }
    catch (e) { if ((e as { code?: string }).code === 'ENOENT') return null; throw e; }
  }
  private async put(name: string, v: unknown) {
    await mkdir(this.dir, { recursive: true });
    await writeFile(join(this.dir, name), JSON.stringify(v));
  }
  read() { return this.json<Catalog>(DATA); }
  write(c: Catalog) { return this.put(DATA, c); }
  async claim(now: Date, gapMs: number) {
    const last = await this.json<{ at: string }>(CLAIM);
    if (last && now.getTime() - Date.parse(last.at) < gapMs) return false;
    await this.put(CLAIM, { at: now.toISOString() });
    return true;
  }
}

/** A catalog reader over a store. Tests give it a fake store, fetch and clock. */
export function catalogReader(store: CacheStore, fetchFn: typeof fetch = fetch, clock = () => new Date(), waitMs = 1000) {
  let held: Catalog | null = null;
  let checkAfter = 0;
  let pending: Promise<Catalog> | null = null;
  const fresh = (c: Catalog | null) => c !== null && clock().getTime() - Date.parse(c.as_of) < REFRESH_HOURS * 3_600_000;

  async function load(): Promise<Catalog> {
    held = (await store.read()) ?? held;
    if (fresh(held)) return held!;
    if (await store.claim(clock(), RETRY_MINUTES * 60_000)) {
      try {
        const next = await fetchCatalog(fetchFn, clock());
        console.log(`USGS fetched: ${next.earthquakes.length} events; next no sooner than ${REFRESH_HOURS} hours from now`);
        await store.write(next);
        return (held = next);
      } catch (err) {
        console.warn(`USGS fetch failed, next try in ${RETRY_MINUTES} minutes: ${(err as Error).message}`);
        if (!held) throw err;
      }
    }
    // Someone else is fetching, or the last try failed. An old copy is still an answer.
    for (let i = 0; !held && i < 25; i++) {
      await new Promise((r) => setTimeout(r, waitMs));
      held = await store.read();
    }
    if (!held) throw new Error(`no copy of the earthquake catalog yet; it is tried again every ${RETRY_MINUTES} minutes`);
    checkAfter = clock().getTime() + 5 * 60_000;
    return held;
  }

  return async (): Promise<Catalog> => {
    if (held && (fresh(held) || clock().getTime() < checkAfter)) return held;
    return (pending ??= load().finally(() => { pending = null; }));
  };
}

let reader: (() => Promise<Catalog>) | null = null;
export function earthquakeCatalog(): Promise<Catalog> {
  const account = process.env.AzureWebJobsStorage__accountName;
  reader ??= catalogReader(account ? new BlobStore(account) : new FileStore());
  return reader();
}
