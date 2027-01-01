/**
 * Where documents and their records are kept (the Function's own storage account, managed identity).
 *
 * - Blob container `documents`: imported files, named by doc_id; `readings/<doc_id>.json`, the reader's
 *   raw output (so the extractor and the figure step can re-run without paying for another read);
 *   `figures/<doc_id>/index.json`, the document's figures (figures.ts), and their crops beside it.
 * - Table `documents`: one DocumentRecord per file (identification, facts and their checks).
 * - Table `wellrecords`: curated well records published from verified facts (append-only).
 *
 * The curated store sits behind CuratedStore so a data lake (a Fabric Lakehouse) can replace the
 * Table later without the tools changing. This iteration keeps it in Table storage on purpose.
 */

import { BlobServiceClient, ContainerClient } from '@azure/storage-blob';
import { TableClient } from '@azure/data-tables';
import { DefaultAzureCredential } from '@azure/identity';
import { changeRow, markRows } from '../core/store-azure';
import type { Erasing } from '../core/erase';
import type { AnalyzeResult, DocumentRecord, Fact } from './documents';
import type { FigureRecord } from './figures';

export const DOCUMENTS = 'documents';

export interface WellRecord {
  record_id: string;
  well_id: string;
  published_at: string;
  reason: string;
  facts: Array<Pick<Fact, 'name' | 'value' | 'unit' | 'status' | 'regulator'> & { doc_id: string; page: number }>;
  sources: string[]; // doc_ids
}

export interface CuratedStore {
  publish(r: WellRecord): Promise<void>;
  list(wellId?: string): Promise<WellRecord[]>;
}

const cred = () => new DefaultAzureCredential();
export function account(): string {
  const a = process.env.AzureWebJobsStorage__accountName ?? process.env.STORAGE_ACCOUNT;
  if (!a) throw new Error('no storage account (AzureWebJobsStorage__accountName)');
  return a;
}

let blobs: BlobServiceClient | null = null;
export function container(name: string): ContainerClient {
  blobs ??= new BlobServiceClient(`https://${account()}.blob.core.windows.net`, cred());
  return blobs.getContainerClient(name);
}

/** Keep the original as documents/<doc_id>.pdf. */
export async function fileDocument(name: string, docId: string, pdf: Buffer): Promise<void> {
  const docs = container(DOCUMENTS);
  await docs.createIfNotExists();
  await docs.getBlockBlobClient(`${docId}.pdf`).uploadData(pdf, { blobHTTPHeaders: { blobContentType: 'application/pdf' }, metadata: { source_name: encodeURIComponent(name) } });
}

// ---------- readings and figures ----------

async function putJson(path: string, value: unknown): Promise<void> {
  const docs = container(DOCUMENTS);
  await docs.createIfNotExists();
  const body = Buffer.from(JSON.stringify(value));
  await docs.getBlockBlobClient(path).uploadData(body, { blobHTTPHeaders: { blobContentType: 'application/json' } });
}
async function getJson<T>(path: string): Promise<T | null> {
  try { return JSON.parse((await container(DOCUMENTS).getBlobClient(path).downloadToBuffer()).toString('utf8')); } catch { return null; }
}

export const saveReading = (docId: string, r: AnalyzeResult) => putJson(`readings/${docId}.json`, r);
export const getReading = (docId: string) => getJson<AnalyzeResult>(`readings/${docId}.json`);
export const saveFigures = (docId: string, figs: FigureRecord[]) => putJson(`figures/${docId}/index.json`, figs);
export const getFigures = (docId: string) => getJson<FigureRecord[]>(`figures/${docId}/index.json`);

/** Store a figure's crop; returns its blob path. */
export async function saveFigureImage(docId: string, key: string, png: Buffer): Promise<string> {
  const path = `figures/${docId}/${key}.png`;
  await container(DOCUMENTS).getBlockBlobClient(path).uploadData(png, { blobHTTPHeaders: { blobContentType: 'image/png' } });
  return path;
}
export const getBlob = (path: string) => container(DOCUMENTS).getBlobClient(path).downloadToBuffer();

// ---------- document records ----------

let docTable: TableClient | null = null;
async function records(): Promise<TableClient> {
  if (!docTable) { docTable = new TableClient(`https://${account()}.table.core.windows.net`, 'documents', cred()); await docTable.createTable().catch(() => {}); }
  return docTable;
}

const columns = (r: DocumentRecord) => ({ well_id: r.well_id ?? '', form: r.form });
export async function saveRecord(r: DocumentRecord): Promise<void> {
  const t = await records();
  // One row per document; re-importing the same file replaces its row (same doc_id).
  await t.upsertEntity({ partitionKey: 'doc', rowKey: r.doc_id, ...columns(r), json: JSON.stringify(r) }, 'Replace');
}

/** Changes a record that is still there. Null when it was removed: saving it would bring it back. */
export const changeRecord = async (docId: string, change: (r: DocumentRecord) => DocumentRecord) => changeRow(await records(), docId, change, columns);

export async function getRecord(docId: string): Promise<DocumentRecord | null> {
  const t = await records();
  try { return JSON.parse((await t.getEntity<{ json: string }>('doc', docId)).json); } catch { return null; }
}

export async function listRecords(): Promise<DocumentRecord[]> {
  const t = await records();
  const out: DocumentRecord[] = [];
  for await (const e of t.listEntities<{ json: string }>({ queryOptions: { filter: "PartitionKey eq 'doc'" } })) out.push(JSON.parse(e.json));
  return out.sort((a, b) => (a.well_id ?? '~').localeCompare(b.well_id ?? '~') || a.form.localeCompare(b.form));
}

/** Permits being erased (core/erase.ts), in their own partition of the same table. */
export const erasing: Erasing = {
  set: async (id, at) => markRows(await records()).set('erasing', id, { by: '', at }), get: async (id) => (await markRows(await records()).get('erasing', id))?.at ?? null,
  clear: async (id) => markRows(await records()).clear('erasing', id), list: async () => markRows(await records()).list('erasing'),
};

/** Delete a record and everything made from its file. The record goes first. */
export async function removeRecord(docId: string): Promise<void> {
  if (!/^[0-9a-f]{16,20}$/.test(docId)) throw new Error('not a document id');
  await (await records()).deleteEntity('doc', docId).catch((e) => { if (e.statusCode !== 404) throw e; });
  const c = container(DOCUMENTS);
  for (const prefix of [`${docId}.pdf`, `readings/${docId}.json`, `figures/${docId}/`]) for await (const b of c.listBlobsFlat({ prefix })) await c.deleteBlob(b.name, { deleteSnapshots: 'include' });
}

// ---------- curated well records ----------

class TableCurated implements CuratedStore {
  private t: TableClient | null = null;
  private async table() {
    if (!this.t) { this.t = new TableClient(`https://${account()}.table.core.windows.net`, 'wellrecords', cred()); await this.t.createTable().catch(() => {}); }
    return this.t;
  }
  async publish(r: WellRecord) {
    // createEntity never overwrites: published records are append-only, like well actions.
    await (await this.table()).createEntity({ partitionKey: r.well_id, rowKey: `${r.published_at}_${r.record_id}`, json: JSON.stringify(r) });
  }
  async list(wellId?: string) {
    const out: WellRecord[] = [];
    const filter = wellId ? `PartitionKey eq '${wellId.replace(/'/g, "''")}'` : undefined;
    for await (const e of (await this.table()).listEntities<{ json: string }>(filter ? { queryOptions: { filter } } : {})) out.push(JSON.parse(e.json));
    return out;
  }
}

let curated: CuratedStore | null = null;
export function curatedStore(): CuratedStore { return (curated ??= new TableCurated()); }
