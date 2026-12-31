/**
 * Files on their way in from a chat. A file waits under its owner's name until the worker has read it, so
 * it is private from the moment it arrives. A failure stays listed for its owner for a week.
 */
import { randomUUID } from 'node:crypto';
import type { TableClient } from '@azure/data-tables';
import type { ContainerClient } from '@azure/storage-blob';
import { container } from './doc-store';
import { table } from './live';

export interface Waiting { id: string; name: string; source_url: string | null; state: 'waiting' | 'failed'; error: string | null; at: string }
const WEEK = 7 * 86_400_000;
const gone = (e: unknown) => { if ((e as { statusCode?: number }).statusCode !== 404) throw e; };

export class Imports {
  private ready: Promise<unknown> | null = null;
  constructor(private blobs: ContainerClient, private rows: TableClient) {}
  private path = (owner: string, id: string) => `waiting/${owner}/${id}`;
  private init() { return (this.ready ??= Promise.all([this.blobs.createIfNotExists(), this.rows.createTable()])); }

  async add(owner: string, f: { name: string; bytes: Buffer; source_url: string | null }): Promise<string> {
    await this.init();
    const id = randomUUID();
    await this.blobs.getBlockBlobClient(this.path(owner, id)).uploadData(f.bytes);
    await this.rows.createEntity({ partitionKey: owner, rowKey: id, name: f.name, source_url: f.source_url ?? '', state: 'waiting', error: '', at: new Date().toISOString() });
    return id;
  }
  /** Null when it was already dealt with. */
  async take(owner: string, id: string): Promise<{ name: string; bytes: Buffer; source_url: string | null } | null> {
    await this.init();
    try {
      const r = await this.rows.getEntity<{ name: string; source_url: string; state: string }>(owner, id);
      if (r.state !== 'waiting') return null;
      return { name: r.name, source_url: r.source_url || null, bytes: await this.blobs.getBlobClient(this.path(owner, id)).downloadToBuffer() };
    } catch (e) { gone(e); return null; }
  }
  private drop = (owner: string, id: string) => this.blobs.getBlobClient(this.path(owner, id)).delete({ deleteSnapshots: 'include' }).catch(gone);
  async done(owner: string, id: string) { await this.rows.deleteEntity(owner, id).catch(gone); await this.drop(owner, id); }
  async fail(owner: string, id: string, error: string) {
    await this.rows.updateEntity({ partitionKey: owner, rowKey: id, state: 'failed', error: error.slice(0, 300) }, 'Merge').catch(gone);
    await this.drop(owner, id);
  }
  async list(owner: string): Promise<Waiting[]> {
    await this.init();
    const out: Waiting[] = [];
    for await (const r of this.rows.listEntities<Omit<Waiting, 'id'>>({ queryOptions: { filter: `PartitionKey eq '${owner.replace(/'/g, "''")}'` } })) {
      if (r.state === 'failed' && Date.now() - Date.parse(r.at) > WEEK) { await this.done(owner, r.rowKey!); continue; }
      out.push({ id: r.rowKey!, name: r.name, source_url: r.source_url || null, state: r.state, error: r.error || null, at: r.at });
    }
    return out.sort((a, b) => a.at.localeCompare(b.at));
  }
}
let live: Imports | null = null;
export const liveImports = () => (live ??= new Imports(container('core'), table('coreimports')));
