import { randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { nameKey } from '../core/component';
import type { DocRecord } from '../core/types';
import { curatedStore } from '../lib/doc-store';
import { accessOf, getPermit, listPermits } from '../lib/permits';
import { checkLink, fetchShared } from '../lib/sharepoint';
import { formationAt } from '../lib/figures';
import { InputError } from '../lib/usgs';
import { BASE, normaliseWellId } from '../lib/wells';
import { ACTION, importsOf, permitsOf, READ, run, type ToolEnv } from './env';
import { brief, libraryOf } from './library';

// Documents: a customer brings files, asks for them to be imported, and then searches them with
// citations. Reads: list_documents, search_documents, get_document. Actions: import_documents
// (queues files for the ingest worker, src/functions/documents.ts) and publish_well_record
// (writes a curated record). Results stay small: Foundry gives the model a tool's whole result.

export const MAX_IMPORT = 10;
/** A file can be searched before its figures have been looked at. Said, so nobody takes "no such section" for an answer too early. */
const figuresLeft = (d: DocRecord) => (d.later ? { figures: `still being looked at in the background: ${d.later.of - d.later.left} of ${d.later.of} done. Its text can be searched now; figures are found by their captions only` } : {});

export function registerDocuments(server: McpServer, env: ToolEnv): void {
  server.registerTool('list_documents', {
    title: 'List documents',
    description: 'List the documents this person can see: their own private ones and the company\'s shared ones, permits and subsurface files both, plus files still being read and any that failed. Read-only.',
    inputSchema: { well_id: z.string().describe('Only documents about this well, by the name the user gave. Leave it out to list everything.').optional() },
    annotations: READ,
  }, (a) => run(env, 'list_documents', async () => {
    const well = a.well_id?.trim() || null, swd = well && /^\s*(swd)?[\s-]*\d+\s*$/i.test(well) ? normaliseWellId(well) : null;
    const [mine, permits, files] = await Promise.all([env.who ? importsOf(env).list(env.who.id) : [], well && !swd ? [] : listPermits(permitsOf(env), env.who), swd ? [] : libraryOf(env).list()]);
    const found = files.filter((d) => !well || d.entities.some((e) => nameKey(e.name) === nameKey(well)));
    // Private ones first: they're what the person just added.
    const asks = new Map(await Promise.all((env.who ? found.filter((d) => d.access.scope === 'private').slice(0, 20) : []).map(async (d) => [d.doc_id, (await libraryOf(env).questions(d.doc_id, false)).length] as const)));
    found.sort((x, y) => x.access.scope.localeCompare(y.access.scope) || x.source_name.localeCompare(y.source_name));
    return {
      being_read: mine.filter((m) => m.state === 'waiting').map((m) => m.name),
      failed: mine.filter((m) => m.state === 'failed').map((m) => ({ name: m.name, why: m.error })),
      permits: permits.filter((d) => !swd || d.well_id === swd || (d.wells_mentioned ?? []).includes(swd)).map((d) => ({
        doc_id: d.doc_id, source_name: d.source_name, source_url: d.source_url ?? null, private_to_you: accessOf(d).scope === 'private', well_id: d.well_id, wells_named: (d.wells_mentioned ?? []).length, form: d.form, pages: d.pages, passages: d.passages,
        facts: { verified: d.facts.filter((f) => f.status === 'verified').length, mismatch: d.facts.filter((f) => f.status === 'mismatch').length, unverified: d.facts.filter((f) => f.status === 'unverified').length },
      })),
      subsurface: { count: found.length, files: found.slice(0, 60).map((d) => ({ doc_id: d.doc_id, source_name: d.source_name, type: d.type, wells: d.entities.map((e) => e.name), collection: d.collection, private_to_you: d.access.scope === 'private', items: d.evidence, ...(asks.get(d.doc_id) ? { open_questions: asks.get(d.doc_id) } : {}), ...figuresLeft(d), notes: d.notes.slice(0, 3) })) },
    };
  }, 'failed'));

  server.registerTool('import_documents', {
    title: 'Import documents',
    description: `Import PDF documents, LAS well logs and GOCAD surfaces (.ts) from SharePoint or OneDrive links the user gives, fetched as that user. Each is private to them until they share it (share_document). Up to ${MAX_IMPORT} at a time. Reading runs in the background: seconds for a log, about a minute for a PDF. A report\'s figures are then looked at one by one, about 5 a minute. list_documents shows progress.`,
    inputSchema: { links: z.string().describe('Comma-separated SharePoint or OneDrive for Business links to PDF, LAS or GOCAD surface (.ts) files.') },
    annotations: ACTION,
  }, (a) => run(env, 'import_documents', async () => {
    const links = String(a.links ?? '').split(',').map((s) => s.trim()).filter(Boolean).map(checkLink);
    if (!links.length) throw new InputError('give SharePoint or OneDrive links');
    if (links.length > MAX_IMPORT) throw new InputError(`at most ${MAX_IMPORT} files per request`);
    if (!env.who || !env.userToken) throw new InputError('importing needs a signed-in user, who will own the files');
    const queued: Array<{ name: string; kb: number }> = [], failed: Array<{ link: string; why: string }> = [];
    for (const link of links) {
      try {
        const f = await fetchShared(link, env.userToken);
        const id = await importsOf(env).add(env.who.id, { name: f.name, bytes: f.bytes, source_url: f.web_url });
        env.enqueue([{ import: id, owner: env.who.id }]);
        queued.push({ name: f.name, kb: Math.round(f.size / 1024) });
      } catch (err) { if (!(err instanceof InputError)) throw err; failed.push({ link, why: err.message }); }
    }
    env.log(`IMPORT queued ${queued.length}`);
    return { queued, failed, visible_to: 'only you, until you share it', note: 'Reading in the background. list_documents shows them as they finish, and whether a file leaves questions that the user could answer (file_questions).' };
  }, 'failed'));

  server.registerTool('search_documents', {
    title: 'Search permits and records',
    description: 'Search the imported Texas permits and records (permits, test reports, well records, seismicity plans). For well logs and other subsurface files, use search_subsurface. Returns the best passages with citations: document, page and position. Quote and cite them; don\'t invent document content. Read-only.',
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
    const hits = await permitsOf(env).search(env.who, query, { top: 6, well_id: well, form });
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
    const id = String(a.doc_id ?? '').trim();
    const r = await getPermit(permitsOf(env), env.who, id);
    if (!r) {
      const lib = libraryOf(env), d = await lib.get(id);
      if (!d) throw new InputError('no such document');
      const [said, items] = await Promise.all([lib.claims(id), lib.evidence(id)]);
      return {
        doc_id: d.doc_id, source_name: d.source_name, source_url: d.source_url, type: d.type, wells: d.entities.map((e) => e.name), collection: d.collection, private_to_you: d.access.scope === 'private', ...figuresLeft(d), notes: d.notes,
        stated: said.map((c) => ({ well: c.entity.name, property: c.property, value: c.value, unit: c.unit, as_written: c.raw, at: c.locator })),
        items: items.length, first_items: items.slice(0, 15).map(brief),
      };
    }
    // Where the permitted interval starts, by this document's own log tops (when it has both).
    const top = r.facts.find((f) => f.name === 'injection_top_ft');
    const interval_top_in = top && r.tops?.length ? formationAt(r.tops, Number(top.value)) : null;
    return { ...r, sha256: undefined, access: undefined, private_to_you: accessOf(r).scope === 'private', facts: r.facts.map((f) => ({ ...f, quote: f.quote.slice(0, 160) })), interval_top_in };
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
    // Published records are for the whole company, so a private document never feeds one.
    const docs = (await listPermits(permitsOf(env), env.who)).filter((d) => d.well_id === well && accessOf(d).scope === 'store');
    if (!docs.length) throw new InputError(`no shared documents for ${well}`);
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
