import { randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { embed, hybridSearch } from '../lib/azure-ai';
import { curatedStore, getRecord, listInbox, listRecords, putInbox } from '../lib/doc-store';
import { fetchShared } from '../lib/sharepoint';
import { formationAt } from '../lib/figures';
import { InputError } from '../lib/usgs';
import { BASE, normaliseWellId } from '../lib/wells';
import { ACTION, READ, run, type ToolEnv } from './env';

// Documents: a customer brings files, asks for them to be imported, and then searches them with
// citations. Reads: list_documents, search_documents, get_document. Actions: import_documents
// (queues files for the ingest worker, src/functions/documents.ts) and publish_well_record
// (writes a curated record). Results stay small: Foundry gives the model a tool's whole result.

export const MAX_IMPORT = 10;

export function registerDocuments(server: McpServer, env: ToolEnv): void {
  server.registerTool('list_documents', {
    title: 'List documents',
    description: 'List documents: files waiting in the inbox, and imported documents with their well, form, pages, and how many facts the regulator\'s data verified. Read-only.',
    inputSchema: { well_id: z.string().describe('Only documents about this well (e.g. SWD-034).').optional() },
    annotations: READ,
  }, (a) => run(env, 'list_documents', async () => {
    const well = a.well_id ? normaliseWellId(a.well_id) : null;
    const [inbox, docs] = await Promise.all([listInbox(), listRecords()]);
    return {
      inbox: well ? [] : inbox.map((b) => ({ name: b.name, kb: Math.round(b.size / 1024) })),
      imported: docs.filter((d) => !well || d.well_id === well || (d.wells_mentioned ?? []).includes(well)).map((d) => ({
        doc_id: d.doc_id, source_name: d.source_name, source_url: d.source_url ?? null, well_id: d.well_id, wells_named: (d.wells_mentioned ?? []).length, form: d.form, pages: d.pages, passages: d.passages,
        facts: { verified: d.facts.filter((f) => f.status === 'verified').length, mismatch: d.facts.filter((f) => f.status === 'mismatch').length, unverified: d.facts.filter((f) => f.status === 'unverified').length },
      })),
    };
  }, 'failed'));

  server.registerTool('import_documents', {
    title: 'Import documents',
    description: `Import PDF files so they can be searched and cited: from SharePoint or OneDrive links the user gives (fetched as that user), or from the inbox by name. Each is read, identified (well and form), checked against the regulator's data and indexed. Queues up to ${MAX_IMPORT} files and returns at once; importing takes about a minute a document (watch list_documents).`,
    inputSchema: {
      links: z.string().describe('Comma-separated SharePoint or OneDrive for Business links to PDF files.').optional(),
      names: z.string().describe('Comma-separated inbox file names, or "all" for everything waiting.').optional(),
    },
    annotations: ACTION,
  }, (a) => run(env, 'import_documents', async () => {
    const links = String(a.links ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const want = String(a.names ?? '').trim();
    if (!links.length && !want) throw new InputError('give links (SharePoint or OneDrive) or names (from list_documents, or "all")');
    if (links.length > MAX_IMPORT) throw new InputError(`at most ${MAX_IMPORT} files per request`);
    const fetched: Array<{ name: string; web_url: string; kb: number }> = [];
    for (const link of links) {
      const f = await fetchShared(link, env.userToken);
      await putInbox(f.name, f.bytes, f.web_url);
      fetched.push({ name: f.name, web_url: f.web_url, kb: Math.round(f.size / 1024) });
    }
    const inbox = (await listInbox()).map((b) => b.name);
    const named = !want ? [] : want.toLowerCase() === 'all' ? inbox : want.split(',').map((s) => s.trim()).filter(Boolean);
    const missing = named.filter((n) => !inbox.includes(n));
    if (missing.length) throw new InputError(`not in the inbox: ${missing.join(', ')}`);
    const names = [...new Set([...fetched.map((f) => f.name), ...named])];
    if (!names.length) return { queued: [], note: 'the inbox is empty' };
    if (names.length > MAX_IMPORT) throw new InputError(`at most ${MAX_IMPORT} files per request`);
    env.enqueue(names.map((name) => ({ name, requested_at: new Date().toISOString() })));
    env.log(`IMPORT queued ${names.length}: ${names.join(', ')}${fetched.length ? ` (${fetched.length} from SharePoint)` : ''}${env.caller ? ` by ${env.caller}` : ''}`);
    return { queued: names, from_sharepoint: fetched, note: 'Importing in the background, about a minute a document. list_documents shows them as they finish.' };
  }, 'failed'));

  server.registerTool('search_documents', {
    title: 'Search documents',
    description: 'Search the imported documents (permits, test reports, well records, seismicity plans). Returns the best passages with citations: document, page and position. Quote and cite them; don\'t invent document content. Read-only.',
    inputSchema: {
      query: z.string().describe('What to look for, in plain words.'),
      well_id: z.string().describe('Only this well\'s documents (e.g. SWD-034).').optional(),
      form: z.string().describe('Only this form: W-14, H-5, well-record or seismicity.').optional(),
    },
    annotations: READ,
  }, (a) => run(env, 'search_documents', async () => {
        const query = String(a.query ?? '').trim();
    if (query.length < 3) throw new InputError('query is required');
    const well = a.well_id ? normaliseWellId(a.well_id) : undefined;
    const form = a.form ? String(a.form) : undefined;
    if (form && !['W-14', 'H-5', 'well-record', 'seismicity', 'unknown'].includes(form)) throw new InputError('form must be W-14, H-5, well-record or seismicity');
    const [vector] = await embed([query]);
    const hits = await hybridSearch(query, vector, { top: 6, well_id: well, form });
    // A long table filtered to one well: send its header and that well's rows, not the first 700 characters.
    const w = well ? BASE.find((b) => b.well_id === well) : undefined;
    const ids = w ? [w.rrc.api_no, w.rrc.uic_number.replace(/^0+/, '')] : [];
    const excerpt = (text: string) => {
      if (text.length <= 700) return text;
      const lines = text.split('\n');
      const rows = ids.length ? lines.filter((l) => ids.some((id) => l.includes(id))) : [];
      if (rows.length) return [lines[0], ...rows].join('\n').slice(0, 1200);
      return `${text.slice(0, 700)}…`;
    };
    return {
      query, results: hits.map((h) => ({
        cite: { doc_id: h.doc_id, source_name: h.source_name, page: h.page, box: JSON.parse(h.box) },
        well_id: h.well_id, wells: h.wells, form: h.form, section: h.section, text: excerpt(h.text),
      })),
    };
  }, 'failed'));

  server.registerTool('get_document', {
    title: 'Get a document',
    description: 'One imported document: its well, form and pages, every fact read from it (with where it was found and whether the regulator\'s data verified it), the formation tops its well logs show, and which formation the permitted injection interval starts in. Read-only.',
    inputSchema: { doc_id: z.string().describe('The doc_id from list_documents or search_documents.') },
    annotations: READ,
  }, (a) => run(env, 'get_document', async () => {
    const r = await getRecord(String(a.doc_id ?? ''));
    if (!r) throw new InputError('no such document');
    // Where the permitted interval starts, by this document's own log tops (when it has both).
    const top = r.facts.find((f) => f.name === 'injection_top_ft');
    const interval_top_in = top && r.tops?.length ? formationAt(r.tops, Number(top.value)) : null;
    return { ...r, sha256: undefined, facts: r.facts.map((f) => ({ ...f, quote: f.quote.slice(0, 160) })), interval_top_in };
  }, 'failed'));

  server.registerTool('publish_well_record', {
    title: 'Publish a well record',
    description: 'Publish a curated record for a well from its documents\' verified facts, into the operator\'s record store. Only verified facts are published unless include_unverified is true. An action: it may need approval.',
    inputSchema: {
      well_id: z.string().describe('The well, e.g. SWD-034.'),
      reason: z.string().describe('Why, in a sentence. Recorded with the record.'),
      include_unverified: z.boolean().describe('Also publish facts the regulator\'s data could not confirm. Default false.').optional(),
    },
    annotations: ACTION,
  }, (a) => run(env, 'publish_well_record', async () => {
        const well = normaliseWellId(a.well_id);
    const reason = String(a.reason ?? '').trim();
    if (reason.length < 5) throw new InputError('reason is required');
    const docs = (await listRecords()).filter((d) => d.well_id === well);
    if (!docs.length) throw new InputError(`no imported documents for ${well}`);
    const facts = docs.flatMap((d) => d.facts
      .filter((f) => f.status === 'verified' || (a.include_unverified === true && f.status === 'unverified'))
      .map((f) => ({ name: f.name, value: f.value, unit: f.unit, status: f.status, regulator: f.regulator, doc_id: d.doc_id, page: f.box.page })));
    if (!facts.length) throw new InputError(`no ${a.include_unverified ? '' : 'verified '}facts for ${well} yet`);
    const record = { record_id: randomUUID(), well_id: well, published_at: new Date().toISOString(), reason: reason.slice(0, 500), facts, sources: [...new Set(facts.map((f) => f.doc_id))] };
    await curatedStore().publish(record);
    env.log(`PUBLISHED ${record.record_id} ${well} ${facts.length} facts`);
    return { done: true, record_id: record.record_id, well_id: well, facts: facts.length, sources: record.sources };
  }, 'failed'));
}
