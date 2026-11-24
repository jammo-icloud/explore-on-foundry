import { randomUUID } from 'node:crypto';
import { app, arg, InvocationContext, output } from '@azure/functions';
import { embed, hybridSearch } from '../lib/azure-ai';
import { curatedStore, getRecord, listInbox, listRecords } from '../lib/doc-store';
import { formationAt } from '../lib/figures';
import { describeFigures, importDocument } from '../lib/ingest';
import { InputError } from '../lib/usgs';
import { BASE, normaliseWellId } from '../lib/wells';

// Documents: a customer drops files into the inbox (scripts/import.mjs), asks for them to be
// imported, and then searches them with citations. Reads: list_documents, search_documents,
// get_document. Actions: import_documents (queues files; a gateway may rate-limit it) and
// publish_well_record (writes a curated record; a gateway may hold it for approval).
//
// Results stay small: Foundry gives the model a tool's whole result.

const QUEUE = 'ingest';
const queueOut = output.storageQueue({ queueName: QUEUE, connection: 'AzureWebJobsStorage' });
const MAX_IMPORT = 10;
const args = (c: InvocationContext) => (c.triggerMetadata?.mcptoolargs as Record<string, unknown>) ?? {};
const reply = async (c: InvocationContext, tool: string, fn: () => Promise<unknown>) => {
  try { return JSON.stringify(await fn()); } catch (err) {
    if (err instanceof InputError) return JSON.stringify({ error: 'invalid_input', message: err.message });
    c.error(`${tool} failed`, err);
    return JSON.stringify({ error: 'failed', message: (err as Error).message });
  }
};

app.mcpTool('listDocuments', {
  toolName: 'list_documents',
  description: 'List documents: files waiting in the inbox, and imported documents with their well, form, pages, and how many facts the regulator\'s data verified. Read-only.',
  toolProperties: { well_id: arg.string().describe('Only documents about this well (e.g. SWD-034).').optional() },
  handler: (_: unknown, c: InvocationContext) => reply(c, 'list_documents', async () => {
    const well = args(c).well_id ? normaliseWellId(args(c).well_id) : null;
    const [inbox, docs] = await Promise.all([listInbox(), listRecords()]);
    return {
      inbox: well ? [] : inbox.map((b) => ({ name: b.name, kb: Math.round(b.size / 1024) })),
      imported: docs.filter((d) => !well || d.well_id === well || (d.wells_mentioned ?? []).includes(well)).map((d) => ({
        doc_id: d.doc_id, source_name: d.source_name, well_id: d.well_id, wells_named: (d.wells_mentioned ?? []).length, form: d.form, pages: d.pages, passages: d.passages,
        facts: { verified: d.facts.filter((f) => f.status === 'verified').length, mismatch: d.facts.filter((f) => f.status === 'mismatch').length, unverified: d.facts.filter((f) => f.status === 'unverified').length },
      })),
    };
  }),
});

app.mcpTool('importDocuments', {
  toolName: 'import_documents',
  description: `Import files from the inbox: each is read, identified (well and form), checked against the regulator's data and indexed for search. Queues up to ${MAX_IMPORT} files and returns at once; importing takes about a minute a document (watch list_documents).`,
  toolProperties: { names: arg.string().describe('Comma-separated inbox file names, or "all" for everything waiting (up to 10).') },
  extraOutputs: [queueOut],
  handler: (_: unknown, c: InvocationContext) => reply(c, 'import_documents', async () => {
    const want = String(args(c).names ?? '').trim();
    if (!want) throw new InputError('names is required: file names from list_documents, or "all"');
    const inbox = (await listInbox()).map((b) => b.name);
    const names = want.toLowerCase() === 'all' ? inbox : want.split(',').map((s) => s.trim()).filter(Boolean);
    const missing = names.filter((n) => !inbox.includes(n));
    if (missing.length) throw new InputError(`not in the inbox: ${missing.join(', ')}`);
    if (!names.length) return { queued: [], note: 'the inbox is empty' };
    if (names.length > MAX_IMPORT) throw new InputError(`at most ${MAX_IMPORT} files per request`);
    c.extraOutputs.set(queueOut, names.map((name) => ({ name, requested_at: new Date().toISOString() })));
    c.log(`IMPORT queued ${names.length}: ${names.join(', ')}`);
    return { queued: names, note: 'Importing in the background, about a minute a document. list_documents shows them as they finish.' };
  }),
});

// The worker: one message, one step. Retries come from the queue (5 tries, then poison queue).
// - { name }: import an inbox file; if it has figures, queue its describe step.
// - { describe: doc_id, force? }: describe the document's figures (one vision call each). Re-run it
//   by putting the message on the queue yourself: it works from the saved reading.
app.storageQueue('ingestWorker', {
  queueName: QUEUE,
  connection: 'AzureWebJobsStorage',
  extraOutputs: [queueOut],
  handler: async (msg: unknown, c: InvocationContext) => {
    const m = (msg ?? {}) as { name?: string; describe?: string; force?: boolean };
    if (m.describe) {
      const r = await describeFigures(String(m.describe), { force: m.force === true }, (t) => c.log(t));
      c.log(`DESCRIBED ${m.describe} ${r.described} figures, ${r.skipped} skipped, ${r.tokens} tokens`);
      return;
    }
    const name = String(m.name ?? '');
    if (!name) { c.warn('ingest message without a name', JSON.stringify(msg)); return; }
    const rec = await importDocument(name, (t) => c.log(t));
    c.log(`INGESTED ${rec.doc_id} ${rec.form} ${rec.well_id ?? '-'} facts ${rec.facts.map((f) => `${f.name}:${f.status}`).join(',')} figures ${rec.figures ?? 0}`);
    if (rec.figures) c.extraOutputs.set(queueOut, [{ describe: rec.doc_id, requested_at: new Date().toISOString() }]);
  },
});

app.mcpTool('searchDocuments', {
  toolName: 'search_documents',
  description: 'Search the imported documents (permits, test reports, well records, seismicity plans). Returns the best passages with citations: document, page and position. Quote and cite them; don\'t invent document content. Read-only.',
  toolProperties: {
    query: arg.string().describe('What to look for, in plain words.'),
    well_id: arg.string().describe('Only this well\'s documents (e.g. SWD-034).').optional(),
    form: arg.string().describe('Only this form: W-14, H-5, well-record or seismicity.').optional(),
  },
  handler: (_: unknown, c: InvocationContext) => reply(c, 'search_documents', async () => {
    const a = args(c);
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
  }),
});

app.mcpTool('getDocument', {
  toolName: 'get_document',
  description: 'One imported document: its well, form and pages, every fact read from it (with where it was found and whether the regulator\'s data verified it), the formation tops its well logs show, and which formation the permitted injection interval starts in. Read-only.',
  toolProperties: { doc_id: arg.string().describe('The doc_id from list_documents or search_documents.') },
  handler: (_: unknown, c: InvocationContext) => reply(c, 'get_document', async () => {
    const r = await getRecord(String(args(c).doc_id ?? ''));
    if (!r) throw new InputError('no such document');
    // Where the permitted interval starts, by this document's own log tops (when it has both).
    const top = r.facts.find((f) => f.name === 'injection_top_ft');
    const interval_top_in = top && r.tops?.length ? formationAt(r.tops, Number(top.value)) : null;
    return { ...r, sha256: undefined, facts: r.facts.map((f) => ({ ...f, quote: f.quote.slice(0, 160) })), interval_top_in };
  }),
});

app.mcpTool('publishWellRecord', {
  toolName: 'publish_well_record',
  description: 'Publish a curated record for a well from its documents\' verified facts, into the operator\'s record store. Only verified facts are published unless include_unverified is true. An action: it may need approval.',
  toolProperties: {
    well_id: arg.string().describe('The well, e.g. SWD-034.'),
    reason: arg.string().describe('Why, in a sentence. Recorded with the record.'),
    include_unverified: arg.boolean().describe('Also publish facts the regulator\'s data could not confirm. Default false.').optional(),
  },
  handler: (_: unknown, c: InvocationContext) => reply(c, 'publish_well_record', async () => {
    const a = args(c);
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
    c.log(`PUBLISHED ${record.record_id} ${well} ${facts.length} facts`);
    return { done: true, record_id: record.record_id, well_id: well, facts: facts.length, sources: record.sources };
  }),
});
