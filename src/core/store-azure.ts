/**
 * The core's store in the company's own storage account: Blob storage for files, readings and what each
 * file said; Tables for document records, approved rules and the audit log. No database.
 *
 *   core/<doc_id>/original, reading/<reader>.json, picture/<figure>.png, learned/<reader>/<step>.json, parts.json     tables: coredocs, corerules, coreevents, coremarks
 */
import { randomUUID } from 'node:crypto';
import type { ContainerClient } from '@azure/storage-blob';
import type { TableClient } from '@azure/data-tables';
import type { ApprovedRule, Rule } from './profile';
import type { CoreStore, Event, Mark, MarkKind, Parts } from './store';
import type { DocRecord } from './types';

const status = (e: unknown) => (e as { statusCode?: number }).statusCode;
const safe = (s: string) => s.replace(/[^\w.-]+/g, '_');
const ruleKey = (v: number) => String(v).padStart(8, '0');

/** Changes a document's row if it is still there, trying again when someone else got in between. Null when it was removed. `columns`: what else the row holds. */
export async function changeRow<T>(t: TableClient, id: string, change: (v: T) => T, columns: (v: T) => object = () => ({})): Promise<T | null> {
  for (let i = 0; ; i++) try {
    const e = await t.getEntity<{ json: string }>('doc', id), v = change(JSON.parse(e.json));
    await t.updateEntity({ partitionKey: 'doc', rowKey: id, ...columns(v), json: JSON.stringify(v) }, 'Replace', { etag: e.etag }); return v;
  } catch (e) { if (status(e) === 404) return null; if (status(e) !== 412 || i > 8) throw e; }
}

/** Marks on documents, in any table: one partition for each kind. */
export const markRows = (t: TableClient) => ({
  async set(kind: MarkKind, id: string, m: Mark) { await t.upsertEntity({ partitionKey: kind, rowKey: id, by: m.by, at: m.at }, 'Replace'); },
  async get(kind: MarkKind, id: string): Promise<Mark | null> { try { const e = await t.getEntity<Mark>(kind, id); return { by: e.by, at: e.at }; } catch (e) { if (status(e) === 404) return null; throw e; } },
  async clear(kind: MarkKind, id: string) { try { await t.deleteEntity(kind, id); } catch (e) { if (status(e) !== 404) throw e; } },
  async list(kind: MarkKind) {
    const out: Array<{ id: string } & Mark> = [];
    for await (const e of t.listEntities<Mark>({ queryOptions: { filter: `PartitionKey eq '${kind}'` } })) out.push({ id: e.rowKey!, by: e.by, at: e.at });
    return out;
  },
});

export class AzureStore implements CoreStore {
  private ready: Promise<unknown> | null = null;
  private tables = new Map<string, TableClient>();
  constructor(private blobs: ContainerClient, private table: (name: string) => TableClient) {}

  private async t(name: 'coredocs' | 'corerules' | 'coreevents' | 'coremarks') {
    let c = this.tables.get(name);
    if (!c) { c = this.table(name); await c.createTable(); this.tables.set(name, c); } // no error when it is already there
    return c;
  }
  private async put(path: string, body: Buffer, once: boolean) {
    await (this.ready ??= this.blobs.createIfNotExists());
    try { await this.blobs.getBlockBlobClient(path).uploadData(body, once ? { conditions: { ifNoneMatch: '*' } } : {}); }
    catch (e) { if (!once || ![409, 412].includes(status(e)!)) throw e; }
  }
  private async read(path: string): Promise<Buffer | null> {
    try { return await this.blobs.getBlobClient(path).downloadToBuffer(); } catch (e) { if (status(e) === 404) return null; throw e; }
  }
  private async json<T>(path: string): Promise<T | null> { const b = await this.read(path); return b && JSON.parse(b.toString('utf8')); }

  putOriginal(id: string, bytes: Buffer) { return this.put(`core/${id}/original`, bytes, true); }
  getOriginal(id: string) { return this.read(`core/${id}/original`); }
  putPicture(id: string, name: string, b: Buffer) { return this.put(`core/${id}/picture/${safe(name)}.png`, b, false); }
  getPicture(id: string, name: string) { return this.read(`core/${id}/picture/${safe(name)}.png`); }
  putReading(id: string, reader: string, r: unknown) { return this.put(`core/${id}/reading/${safe(reader)}.json`, Buffer.from(JSON.stringify(r)), true); }
  getReading(id: string, reader: string) { return this.json(`core/${id}/reading/${safe(reader)}.json`); }
  /** The step's own name is inside: as a path it may have lost a character. */
  putLearned(id: string, reader: string, step: string, value: unknown) { return this.put(`core/${id}/learned/${safe(reader)}/${safe(step)}.json`, Buffer.from(JSON.stringify({ step, value })), false); }
  async getLearned(id: string, reader: string) {
    await (this.ready ??= this.blobs.createIfNotExists());
    const names: string[] = [], out: Record<string, unknown> = {}; for await (const b of this.blobs.listBlobsFlat({ prefix: `core/${id}/learned/${safe(reader)}/` })) names.push(b.name);
    for (let i = 0; i < names.length; i += 10) for (const s of await Promise.all(names.slice(i, i + 10).map((n) => this.json<{ step: string; value: unknown }>(n)))) if (s) out[s.step] = s.value;
    return out;
  }
  putParts(id: string, p: Parts) { return this.put(`core/${id}/parts.json`, Buffer.from(JSON.stringify(p)), false); }
  getParts(id: string) { return this.json<Parts>(`core/${id}/parts.json`); }

  async putDoc(d: DocRecord) { await (await this.t('coredocs')).upsertEntity({ partitionKey: 'doc', rowKey: d.doc_id, json: JSON.stringify(d) }, 'Replace'); }
  async getDoc(id: string) {
    try { return JSON.parse((await (await this.t('coredocs')).getEntity<{ json: string }>('doc', id)).json) as DocRecord; } catch (e) { if (status(e) === 404) return null; throw e; }
  }
  async changeDoc(id: string, change: (d: DocRecord) => DocRecord): Promise<DocRecord | null> {
    return changeRow(await this.t('coredocs'), id, change);
  }
  async listDocs() {
    const out: DocRecord[] = [];
    for await (const e of (await this.t('coredocs')).listEntities<{ json: string }>({ queryOptions: { filter: "PartitionKey eq 'doc'" } })) out.push(JSON.parse(e.json));
    return out;
  }
  /** The record goes first, so nothing can be returned from a file that is half deleted. */
  async remove(id: string) {
    if (!/^[0-9a-f]{20}$/.test(id)) throw new Error('not a document id');
    try { await (await this.t('coredocs')).deleteEntity('doc', id); } catch (e) { if (status(e) !== 404) throw e; }
    for await (const b of this.blobs.listBlobsFlat({ prefix: `core/${id}/` })) await this.blobs.deleteBlob(b.name, { deleteSnapshots: 'include' });
  }

  async rules() {
    const out: ApprovedRule[] = [];
    for await (const e of (await this.t('corerules')).listEntities<{ json: string }>({ queryOptions: { filter: "PartitionKey eq 'rule'" } })) out.push(JSON.parse(e.json));
    return out.sort((a, b) => a.version - b.version);
  }
  async addRule(expected: number, rule: Rule, by: string, reason: string) {
    const r: ApprovedRule = { version: expected + 1, rule, by, at: new Date().toISOString(), reason };
    // createEntity never overwrites, so of two approvals made at once only one gets this version.
    try { await (await this.t('corerules')).createEntity({ partitionKey: 'rule', rowKey: ruleKey(r.version), json: JSON.stringify(r) }); }
    catch (e) { if (status(e) === 409) throw new Error('the profile changed while you were deciding; look again'); throw e; }
    return r;
  }
  async undoRule(version: number, by: string) {
    const t = await this.t('corerules');
    let e;
    try { e = await t.getEntity<{ json: string }>('rule', ruleKey(version)); } catch (err) { if (status(err) === 404) throw new Error('no such rule'); throw err; }
    const r = JSON.parse(e.json) as ApprovedRule;
    if (r.undone) return;
    r.undone = { by, at: new Date().toISOString() };
    await t.updateEntity({ partitionKey: 'rule', rowKey: ruleKey(version), json: JSON.stringify(r) }, 'Replace', { etag: e.etag });
  }
  async log(e: Event) { await (await this.t('coreevents')).createEntity({ partitionKey: e.at.slice(0, 7), rowKey: `${e.at}_${randomUUID()}`, json: JSON.stringify(e) }); }

  private marks = async () => markRows(await this.t('coremarks'));
  async mark(kind: MarkKind, id: string, m: Mark) { await (await this.marks()).set(kind, id, m); }
  async marked(kind: MarkKind, id: string) { return (await this.marks()).get(kind, id); }
  async unmark(kind: MarkKind, id: string) { await (await this.marks()).clear(kind, id); }
  async allMarked(kind: MarkKind) { return (await this.marks()).list(kind); }
}
