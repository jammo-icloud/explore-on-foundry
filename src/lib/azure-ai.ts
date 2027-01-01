/**
 * Thin REST clients for the three Azure AI services the document pipeline uses. Entra tokens
 * only (managed identity in the Function, your az sign-in locally); no keys anywhere.
 *
 * - Document Intelligence, prebuilt-layout: reads a PDF into pages, lines, paragraphs (with roles)
 *   and tables, each with boxes in inches.
 *   With output=figures it also finds figures; their crops are fetched from the analyze result.
 * - Embeddings: a text-embedding-3-small deployment on the Foundry account (Azure OpenAI API).
 * - Vision: the demo's chat deployment (gpt-5.4-mini) describes one figure per call (figures.ts).
 * - AI Search: one hybrid index (keyword plus vector; the service fuses them with RRF).
 *
 * Settings (infra/main.bicep sets them on the Function; scripts read .deploy/outputs.json):
 *   DOCINTEL_ENDPOINT, AOAI_ENDPOINT, EMBED_DEPLOYMENT, CHAT_DEPLOYMENT, SEARCH_ENDPOINT, SEARCH_INDEX
 */

import { DefaultAzureCredential } from '@azure/identity';
import { searchFilter } from '../core/access';
import { evidenceIndex } from '../core/index-azure';
import { Lasting } from '../core/later';
import type { Access, Principal } from '../core/types';
import type { AnalyzeResult, Passage } from './documents';

export const LAYOUT_API = '2024-11-30';
export const SEARCH_API = '2024-07-01';
export const EMBED_DIMS = 1536;

let credential: DefaultAzureCredential | null = null;
async function token(scope: string): Promise<string> {
  credential ??= new DefaultAzureCredential();
  return (await credential.getToken(scope))!.token;
}
const COG = 'https://cognitiveservices.azure.com/.default';
const SEARCH = 'https://search.azure.com/.default';

function env(name: string, e = process.env): string {
  const v = e[name];
  if (!v) throw new Error(`${name} is not set`);
  return v.replace(/\/$/, '');
}

async function ok(res: Response, what: string) {
  // Refused for what was sent: the same again would be refused again. A 404 isn't one of these; it's usually a wrong setting.
  if (!res.ok) throw new ([400, 413, 415, 422].includes(res.status) ? Lasting : Error)(`${what}: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
  return res;
}

// ---------- Document Intelligence ----------

/** A reading, and the id Document Intelligence keeps it under (for 24 hours) to serve figure crops. */
export interface Reading { result: AnalyzeResult; resultId: string }

/** Read a PDF with prebuilt-layout, figures included. Polls until done (a few seconds a page). */
export async function analyzeLayout(pdf: Buffer, e = process.env): Promise<Reading> {
  const url = `${env('DOCINTEL_ENDPOINT', e)}/documentintelligence/documentModels/prebuilt-layout:analyze?api-version=${LAYOUT_API}&output=figures`;
  const res = await ok(await fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${await token(COG)}`, 'content-type': 'application/pdf' }, // as it is: as text in JSON, a 110 MB file took twice the memory
    body: new Uint8Array(pdf.buffer as ArrayBuffer, pdf.byteOffset, pdf.length),
  }), 'Document Intelligence analyze');
  const op = res.headers.get('operation-location');
  if (!op) throw new Error('Document Intelligence returned no operation-location');
  const resultId = /analyzeResults\/([^/?]+)/.exec(op)?.[1] ?? '';
  for (let i = 0; i < 300; i++) {
    await new Promise((r) => setTimeout(r, i < 5 ? 1000 : 2000));
    const poll = await ok(await fetch(op, { headers: { authorization: `Bearer ${await token(COG)}` } }), 'Document Intelligence poll');
    const body = (await poll.json()) as { status: string; analyzeResult?: AnalyzeResult; error?: { message: string } };
    if (body.status === 'succeeded') return { result: body.analyzeResult!, resultId };
    if (body.status === 'failed') throw new Error(`Document Intelligence failed: ${body.error?.message ?? 'unknown'}`);
  }
  throw new Error('Document Intelligence did not finish in 10 minutes');
}

/** One figure's crop as PNG, from a reading made in the last 24 hours. */
export async function figureImage(resultId: string, figureId: string, e = process.env): Promise<Buffer> {
  const url = `${env('DOCINTEL_ENDPOINT', e)}/documentintelligence/documentModels/prebuilt-layout/analyzeResults/${encodeURIComponent(resultId)}/figures/${encodeURIComponent(figureId)}?api-version=${LAYOUT_API}`;
  const res = await ok(await fetch(url, { headers: { authorization: `Bearer ${await token(COG)}` } }), `figure ${figureId}`);
  return Buffer.from(await res.arrayBuffer());
}

/** A word and its middle: pixels in a picture, inches on a page. */
export interface PlacedWord { text: string; x: number; y: number; page: number }
/** The words in a picture. Or, with `pages`, those on some pages of a PDF read at high resolution (charged as an extra). For print too small for the whole file's reading. */
export async function readWords(file: Buffer, pages?: number[], e = process.env): Promise<PlacedWord[]> {
  const auth = async () => ({ authorization: `Bearer ${await token(COG)}` }), res = await ok(await fetch(`${env('DOCINTEL_ENDPOINT', e)}/documentintelligence/documentModels/prebuilt-read:analyze?api-version=${LAYOUT_API}${pages ? `&pages=${pages.join(',')}&features=ocrHighResolution` : ''}`, {
    method: 'POST', headers: { ...await auth(), 'content-type': 'application/octet-stream' }, body: new Uint8Array(file.buffer as ArrayBuffer, file.byteOffset, file.length),
  }), 'Document Intelligence read'), op = res.headers.get('operation-location')!;
  for (let i = 0; i < 90; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    const body = (await (await ok(await fetch(op, { headers: await auth() }), 'Document Intelligence poll')).json()) as { status: string; analyzeResult?: WordPages };
    if (body.status === 'failed') throw new Lasting('Document Intelligence could not read the picture');
    if (body.status === 'succeeded') return wordsOf(body.analyzeResult!);
  }
  throw new Error('Document Intelligence did not finish reading the picture');
}
type WordPages = { pages: Array<{ pageNumber: number; words?: Array<{ content: string; polygon: number[] }> }> };
export const wordsOf = (r: WordPages): PlacedWord[] => r.pages.flatMap((p) => (p.words ?? []).map((w) => ({ text: w.content, x: (w.polygon[0] + w.polygon[4]) / 2, y: (w.polygon[1] + w.polygon[5]) / 2, page: p.pageNumber })));

// ---------- vision ----------

/**
 * One chat call that answers with a JSON object (the figure description, figures.ts). The deployment
 * is capped at 20K tokens a minute on purpose, so a 429 waits and tries again.
 */
export async function chatJson(messages: unknown[], e = process.env): Promise<{ text: string; model: string; tokens: number }> {
  const deployment = env('CHAT_DEPLOYMENT', e);
  const url = `${env('AOAI_ENDPOINT', e)}/openai/deployments/${deployment}/chat/completions?api-version=2024-10-21`;
  let res: Response | null = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    res = await fetch(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${await token(COG)}`, 'content-type': 'application/json' },
      body: JSON.stringify({ messages, response_format: { type: 'json_object' }, max_completion_tokens: 1500 }),
    });
    if (res.status !== 429) break;
    await new Promise((r) => setTimeout(r, Number(res!.headers.get('retry-after') ?? 10) * 1000));
  }
  const body = (await (await ok(res!, 'chat')).json()) as { model?: string; choices: Array<{ message: { content: string | null } }>; usage?: { total_tokens: number } };
  return { text: body.choices[0]?.message.content ?? '', model: body.model ?? deployment, tokens: body.usage?.total_tokens ?? 0 };
}

// ---------- embeddings ----------

export async function embed(texts: string[], e = process.env): Promise<number[][]> {
  const url = `${env('AOAI_ENDPOINT', e)}/openai/deployments/${env('EMBED_DEPLOYMENT', e)}/embeddings?api-version=2024-10-21`;
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += 16) {
    let res: Response | null = null;
    for (let attempt = 0; attempt < 6; attempt++) {
      res = await fetch(url, {
        method: 'POST',
        headers: { authorization: `Bearer ${await token(COG)}`, 'content-type': 'application/json' },
        body: JSON.stringify({ input: texts.slice(i, i + 16) }),
      });
      if (res.status !== 429) break;
      await new Promise((r) => setTimeout(r, Number(res!.headers.get('retry-after') ?? 5) * 1000));
    }
    const body = (await (await ok(res!, 'embeddings')).json()) as { data: Array<{ index: number; embedding: number[] }> };
    for (const d of body.data.sort((a, b) => a.index - b.index)) out.push(d.embedding);
  }
  return out;
}

// ---------- AI Search ----------

export function indexDefinition(name: string) {
  return {
    name,
    fields: [
      { name: 'id', type: 'Edm.String', key: true, filterable: true },
      { name: 'doc_id', type: 'Edm.String', filterable: true },
      { name: 'well_id', type: 'Edm.String', filterable: true, facetable: true },
      { name: 'wells', type: 'Collection(Edm.String)', filterable: true, facetable: true },
      { name: 'form', type: 'Edm.String', filterable: true, facetable: true },
      { name: 'source_name', type: 'Edm.String', filterable: true },
      { name: 'page', type: 'Edm.Int32', filterable: true, sortable: true },
      { name: 'n', type: 'Edm.Int32' },
      { name: 'kind', type: 'Edm.String', filterable: true },
      { name: 'section', type: 'Edm.String', searchable: true, analyzer: 'en.microsoft' },
      { name: 'text', type: 'Edm.String', searchable: true, analyzer: 'en.microsoft' },
      { name: 'box', type: 'Edm.String', searchable: false },
      { name: 'scope', type: 'Edm.String', filterable: true },
      { name: 'owner', type: 'Edm.String', filterable: true },
      { name: 'groups', type: 'Collection(Edm.String)', filterable: true },
      { name: 'embedding', type: 'Collection(Edm.Single)', searchable: true, retrievable: false, dimensions: EMBED_DIMS, vectorSearchProfile: 'hnsw' },
    ],
    vectorSearch: {
      algorithms: [{ name: 'hnsw-alg', kind: 'hnsw' }],
      profiles: [{ name: 'hnsw', algorithm: 'hnsw-alg' }],
    },
  };
}

export async function search(method: string, path: string, body: unknown, e = process.env, allow404 = false) {
  const res = await fetch(`${env('SEARCH_ENDPOINT', e)}${path}${path.includes('?') ? '&' : '?'}api-version=${SEARCH_API}`, {
    method, headers: { authorization: `Bearer ${await token(SEARCH)}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (allow404 && res.status === 404) return null;
  await ok(res, `AI Search ${method} ${path}`);
  return res.status === 204 ? null : res.json();
}

export async function ensureIndex(e = process.env) {
  const name = env('SEARCH_INDEX', e);
  await search('PUT', `/indexes/${name}`, indexDefinition(name), e);
  await search('PUT', '/indexes/evidence', evidenceIndex('evidence', EMBED_DIMS), e); // the core's (core/index-azure.ts)
}

export async function upsertPassages(passages: Passage[], vectors: number[][], access: Access, e = process.env) {
  const name = env('SEARCH_INDEX', e);
  for (let i = 0; i < passages.length; i += 500) {
    const value = passages.slice(i, i + 500).map((p, j) => ({
      '@search.action': 'mergeOrUpload',
      id: p.id, doc_id: p.doc_id, well_id: p.well_id, wells: p.wells, form: p.form, source_name: p.source_name, page: p.page, n: p.n,
      kind: p.kind, section: p.section, text: p.text, box: JSON.stringify(p.box), scope: access.scope, owner: access.owner, groups: access.groups, embedding: vectors[i + j],
    }));
    await search('POST', `/indexes/${name}/docs/index`, { value }, e);
  }
}

export async function deleteDocumentPassages(docId: string, e = process.env) {
  const name = env('SEARCH_INDEX', e);
  for (;;) {
    const found = (await search('POST', `/indexes/${name}/docs/search`, { search: '*', filter: `doc_id eq '${docId.replace(/'/g, "''")}'`, select: 'id', top: 1000 }, e)) as { value: Array<{ id: string }> };
    if (found.value.length) await search('POST', `/indexes/${name}/docs/index`, { value: found.value.map((v) => ({ '@search.action': 'delete', id: v.id })) }, e);
    if (found.value.length < 1000) return;
  }
}

/** Passages by their own ids. One that isn't there is no error. */
export async function deletePassages(ids: string[], e = process.env) {
  for (let i = 0; i < ids.length; i += 500) await search('POST', `/indexes/${env('SEARCH_INDEX', e)}/docs/index`, { value: ids.slice(i, i + 500).map((id) => ({ '@search.action': 'delete', id })) }, e);
}

export interface Hit { id: string; doc_id: string; well_id: string | null; wells: string[]; form: string; source_name: string; page: number; section: string; text: string; box: string; score: number }

/** What a search asks for. The access rule is part of it, so what a person may not see never comes back. */
export function hybridQuery(who: Principal | null, query: string, vector: number[], opts: { top?: number; well_id?: string; form?: string } = {}) {
  // A well's documents: the ones about it, and passages elsewhere that name it (a seismicity plan's tables).
  const filters = [searchFilter(who), opts.well_id && `(well_id eq '${opts.well_id}' or wells/any(w: w eq '${opts.well_id}'))`, opts.form && `form eq '${opts.form}'`].filter(Boolean);
  return {
    search: query, top: opts.top ?? 8, queryType: 'simple', searchFields: 'text,section',
    select: 'id,doc_id,well_id,wells,form,source_name,page,section,text,box',
    vectorQueries: [{ kind: 'vector', vector, fields: 'embedding', k: 50 }],
    filter: filters.join(' and '),
  };
}
/** Hybrid search: keyword and vector in one request; AI Search fuses them with RRF. */
export async function hybridSearch(who: Principal | null, query: string, vector: number[], opts: { top?: number; well_id?: string; form?: string } = {}, e = process.env): Promise<Hit[]> {
  const body = await search('POST', `/indexes/${env('SEARCH_INDEX', e)}/docs/search`, hybridQuery(who, query, vector, opts), e) as { value: Array<Hit & { '@search.score': number }> };
  return body.value.map((v) => ({ ...v, score: v['@search.score'] }));
}
