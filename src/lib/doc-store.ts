/**
 * Where documents and their records are kept (the Function's own storage account, managed identity).
 *
 * - Blob container `inbox`: files a customer has dropped in and not yet imported (scripts/import.mjs).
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
import type { AnalyzeResult, DocumentRecord, Fact } from './documents';
import type { FigureRecord } from './figures';

export const INBOX = 'inbox';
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
function account(): string {
  const a = process.env.AzureWebJobsStorage__accountName ?? process.env.STORAGE_ACCOUNT;
  if (!a) throw new Error('no storage account (AzureWebJobsStorage__accountName)');
  return a;
}

let blobs: BlobServiceClient | null = null;
export function container(name: string): ContainerClient {
  blobs ??= new BlobServiceClient(`https://${account()}.blob.core.windows.net`, cred());
  return blobs.getContainerClient(name);
}

export async function listInbox(): Promise<Array<{ name: string; size: number; uploaded: string }>> {
  const c = container(INBOX);
  await c.createIfNotExists();
  const out = [];
  for await (const b of c.listBlobsFlat()) out.push({ name: b.name, size: b.properties.contentLength ?? 0, uploaded: b.properties.lastModified?.toISOString() ?? '' });
  return out;
}

export async function readInbox(name: string): Promise<Buffer> {
  return container(INBOX).getBlobClient(name).downloadToBuffer();
}

/** Put a file in the inbox (an import from SharePoint), remembering where it came from. */
export async function putInbox(name: string, bytes: Buffer, sourceUrl: string): Promise<void> {
  const c = container(INBOX);
  await c.createIfNotExists();
  await c.getBlockBlobClient(name).uploadData(bytes, { blobHTTPHeaders: { blobContentType: 'application/pdf' }, metadata: { sourceurl: encodeURIComponent(sourceUrl) } });
}

/** Where an inbox file came from (a SharePoint link), when it was imported from one. */
export async function inboxSource(name: string): Promise<string | null> {
  const m = (await container(INBOX).getBlobClient(name).getProperties()).metadata ?? {};
  return m.sourceurl ? decodeURIComponent(m.sourceurl) : null;
}

/** Move an imported file from the inbox to documents/<doc_id>.pdf, keeping its original name as metadata. */
export async function fileDocument(name: string, docId: string, pdf: Buffer): Promise<void> {
  const docs = container(DOCUMENTS);
  await docs.createIfNotExists();
  await docs.getBlockBlobClient(`${docId}.pdf`).uploadData(pdf, { blobHTTPHeaders: { blobContentType: 'application/pdf' }, metadata: { source_name: encodeURIComponent(name) } });
  await container(INBOX).deleteBlob(name, { deleteSnapshots: 'include' }).catch(() => {});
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

export async function saveRecord(r: DocumentRecord): Promise<void> {
  const t = await records();
  // One row per document; re-importing the same file replaces its row (same doc_id).
  await t.upsertEntity({ partitionKey: 'doc', rowKey: r.doc_id, well_id: r.well_id ?? '', form: r.form, json: JSON.stringify(r) }, 'Replace');
}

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
