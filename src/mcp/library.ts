import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { entityId, nameKey } from '../core/component';
import { toWgs84 } from '../core/geo';
import { Refused, type Core } from '../core/ingest';
import { Library } from '../core/library';
import type { Rule } from '../core/profile';
import type { Principal, Resolved } from '../core/types';
import { liveCore } from '../lib/live';
import { forgetPermit, getPermit, removePermit, sharePermit } from '../lib/permits';
import { collectionName, loadStatus, needSteward, startLoad, stopLoad } from '../lib/store-load';
import { InputError } from '../lib/usgs';
import { ACTION, permitsOf, READ, run, type ToolEnv } from './env';

// The ingestion core as tools. Everything goes through a Library made for the person asking, so what they
// may see is decided there and never by a model.

export const coreOf = (env: ToolEnv): Core => env.core ?? liveCore();
export const libraryOf = (env: ToolEnv) => new Library(coreOf(env), env.who);
const signedIn = (env: ToolEnv): Principal => { if (!env.who) throw new Refused('this needs a signed-in person'); return env.who; };

// Copilot's confirmation shows the arguments, and an id alone tells a person nothing. So the name is asked
// for, shown first, and must be the file's own: what was confirmed is what happens.
const FILE_NAME = z.string().describe('The file\'s source_name from list_documents, exactly. The user sees it when asked to confirm.');
const sameName = (a: string, b: string) => a.normalize('NFC').trim().toLowerCase() === b.normalize('NFC').trim().toLowerCase();
async function checkName(env: ToolEnv, id: string, name: string): Promise<void> {
  const d = (await getPermit(permitsOf(env), env.who, id)) ?? await libraryOf(env).get(id);
  // A file they can't see gets the tool's own refusal, which doesn't say that it exists.
  if (d && !sameName(d.source_name, name)) throw new InputError(`that doc_id is "${d.source_name}", not "${name}". Check with the user which file they mean`);
}

/** What the model needs from an item, with what could not be established said plainly. */
export const brief = (r: Resolved) => ({
  cite: { doc_id: r.doc_id, source_name: r.source_name, at: r.locator }, type: r.type, wells: r.entities.filter((e) => e.type === 'well').map((e) => e.name),
  ...(r.entities.some((e) => e.type !== 'well') ? { also_names: r.entities.filter((e) => e.type !== 'well').slice(0, 12).map((e) => e.name) } : {}),
  ...(r.figure ? { evidence_id: r.id, figure: { label: r.figure.label, kind: r.figure.kind ?? 'not described', doubts: r.figure.doubts, ...(r.figure.section ? { section_of: r.figure.section.line.name } : {}) } } : {}), private_to_you: r.access.scope === 'private',
  section: r.section, text: r.text.length > 700 ? `${r.text.slice(0, 700)}…` : r.text,
  place: r.spatial && { latitude: r.spatial.wgs84[1], longitude: r.spatial.wgs84[0], source_crs: r.spatial.crs, status: r.spatial.status, ...(r.spatial.length_km !== undefined ? { ends: r.spatial.shape.type === 'LineString' ? r.spatial.shape.coordinates : undefined, length_km: r.spatial.length_km, shots: r.spatial.shots, within_km: r.spatial.within_km } : {}) },
  depth: r.vertical, time: r.temporal, measured: r.measured, not_established: r.gaps.map((g) => `${g.interface}: ${g.reason}`),
});

/** A steward's decision on one proposal from review_data, as the rule it makes. */
export function ruleFor(proposal: string, value: string): Rule {
  const cut = proposal.indexOf(':'), kind = proposal.slice(0, cut), subject = proposal.slice(cut + 1).trim(), v = value.trim();
  if (!subject || !v) throw new InputError('give the proposal_id from review_data, and a value');
  if (kind === 'curve-alias') return { kind, mnemonic: subject.toUpperCase(), family: v };
  if (kind === 'coordinate-system') {
    if (!toWgs84(0, 0, v)) throw new InputError(`${v} can't be placed on a map: use WGS84, GDA2020, GDA94 or NAD83`);
    return { kind, collection: subject, crs: v };
  }
  throw new InputError('not a proposal from review_data');
}

export function registerLibrary(server: McpServer, env: ToolEnv): void {
  server.registerTool('search_subsurface', {
    title: 'Search subsurface documents',
    description: 'Search the company\'s subsurface files: well logs, curve by curve, and reports with their figures (seismic sections, maps, charts). What a figure shows is described by AI and marked so: cite the figure, not the description as the author\'s words. To show seismic sections on a map, pass their evidence_id to show_map. Returns the best matches with where each was found, its place, depth reference, time and meaning, and what could not be established. Never fill in what is listed as not established. Read-only.',
    inputSchema: {
      query: z.string().describe('What to look for, in plain words, e.g. "gamma ray in the Thylacine wells".'),
      well: z.string().describe('Only this well, by name, e.g. "Casino 4".').optional(),
      line: z.string().describe('Only this survey line, by name, e.g. "GA-302-10". Not together with well. Search ranks by wording, not by depth or size: for sections across the deepest or thickest part, first search for where that is and which lines cross it, then search once per line.').optional(),
    },
    annotations: READ,
  }, (a) => run(env, 'search_subsurface', async () => {
    const query = a.query.trim();
    if (query.length < 3) throw new InputError('query is required');
    if (a.well && a.line) throw new InputError('give a well or a line, not both');
    const lib = libraryOf(env), hits = await lib.search(query, { top: 8, entity: a.well ? entityId({ type: 'well', key: nameKey(a.well), name: a.well }) : a.line ? entityId({ type: 'survey-line', key: nameKey(a.line), name: a.line }) : undefined });
    const looking = (await lib.list()).filter((d) => d.later).map((d) => d.source_name);
    return { query, results: hits.map(brief), ...(looking.length ? { figures_not_all_looked_at_yet: looking.slice(0, 10) } : {}) };
  }, 'failed'));

  server.registerTool('subsurface_wells', {
    title: 'List subsurface wells',
    description: 'Every well named in the subsurface files: those with an established location (WGS 84) and how it was established, and those without, each with the reason. Read-only.',
    inputSchema: {}, annotations: READ,
  }, () => run(env, 'subsurface_wells', async () => {
    const all = await libraryOf(env).places(), isWell = (x: { entity: string }) => x.entity.startsWith('well:'), p = { placed: all.placed.filter(isWell), unplaced: all.unplaced.filter(isWell) };
    return {
      placed: p.placed.length, unplaced: p.unplaced.length,
      wells: p.placed.slice(0, 100).map((w) => ({ name: w.name, latitude: w.wgs84[1], longitude: w.wgs84[0], source_crs: w.crs, status: w.status, basis: w.basis, doc_id: w.source.doc_id })),
      without_location: p.unplaced.slice(0, 100).map((w) => ({ name: w.name, reason: w.reason })),
    };
  }, 'failed'));

  server.registerTool('share_document', {
    title: 'Share a document with the company',
    description: 'Place one of the user\'s own private documents in the company\'s store, where colleagues can find it. Use it only when the user asks to share. Say who will see it first.',
    inputSchema: { file_name: FILE_NAME, doc_id: z.string().describe('The doc_id from list_documents.'), collection: z.string().describe('The collection it joins, e.g. "Otway". Needed for well logs and reports, not for Texas permits.').optional() },
    annotations: ACTION,
  }, (a) => run(env, 'share_document', async () => {
    const who = signedIn(env), core = coreOf(env);
    await checkName(env, a.doc_id, a.file_name);
    const permit = await sharePermit(core, permitsOf(env), who, a.doc_id, env.log);
    if (permit?.figures) env.enqueue([{ describe: permit.doc_id }]);
    const doc = permit ?? await libraryOf(env).share(a.doc_id, { collection: collectionName(a.collection) });
    env.log(`SHARED ${a.doc_id} as ${doc.doc_id}`);
    return { done: true, doc_id: doc.doc_id, source_name: doc.source_name, visible_to: 'everyone in the company who can use Explore' };
  }, 'failed'));

  server.registerTool('delete_document', {
    title: 'Delete a private document',
    description: 'Permanently delete one of the user\'s own private documents from Explore: the copy, and everything read from it. The original in SharePoint is untouched. For a shared document, use remove_shared_document.',
    inputSchema: { file_name: FILE_NAME, doc_id: z.string().describe('The doc_id from list_documents.') },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
  }, (a) => run(env, 'delete_document', async () => {
    const who = signedIn(env);
    await checkName(env, a.doc_id, a.file_name);
    if (!await forgetPermit(permitsOf(env), who, a.doc_id)) await libraryOf(env).forget(a.doc_id);
    env.log(`DELETED ${a.doc_id}`);
    return { done: true, doc_id: a.doc_id };
  }, 'failed'));

  server.registerTool('remove_shared_document', {
    title: 'Remove a shared document',
    description: 'Take a shared document out of the company\'s store, for everyone: the copy, and everything read from it. Only a data steward, or the person who shared it, can. Use it only when the user asks, for one document they named, with the reason they gave. The original outside Explore is untouched.',
    inputSchema: {
      file_name: FILE_NAME,
      doc_id: z.string().describe('The doc_id from list_documents.'),
      reason: z.string().describe('Why, in the user\'s words. Kept in the company\'s log.'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
  }, (a) => run(env, 'remove_shared_document', async () => {
    const who = signedIn(env), core = coreOf(env), reason = a.reason.trim().slice(0, 500);
    if (reason.length < 5) throw new InputError('reason is required');
    await checkName(env, a.doc_id, a.file_name);
    const permit = await removePermit(core, permitsOf(env), who, a.doc_id, reason);
    const { doc, as } = permit ?? await libraryOf(env).remove(a.doc_id, reason);
    env.log(`REMOVED ${a.doc_id} by the ${as}`);
    return {
      done: true, doc_id: a.doc_id, source_name: doc.source_name, removed_as: as, no_longer_visible_to: 'anyone in the company',
      note: `${as === 'data steward' ? 'Later loads will skip this file, and only a data steward can share it again.' : 'It can be imported and shared again.'}${permit ? ' Well records already published from it are not changed.' : ''}`,
    };
  }, 'failed'));

  server.registerTool('review_data', {
    title: 'Review data questions',
    description: 'For the data steward: questions about the company\'s store that need a person\'s decision (an unstated coordinate system, a curve name nobody has explained), sources that contradict each other, and rules already approved. Read-only.',
    inputSchema: {}, annotations: READ,
  }, () => run(env, 'review_data', async () => {
    const core = coreOf(env), r = await libraryOf(env).review(), rules = await core.store.rules();
    return {
      questions: r.proposals.length, showing: Math.min(r.proposals.length, 15),
      proposals: r.proposals.slice(0, 15).map((p) => ({ proposal_id: p.id, question: p.question, suggested: p.rule?.kind === 'curve-alias' ? p.rule.family : null, hints: p.hints.slice(0, 3), examples: p.examples.slice(0, 3) })),
      curve_families: Object.fromEntries(Object.entries(core.profile.curves).map(([k, c]) => [k, c.label])),
      conflicts: r.conflicts.slice(0, 20).map((c) => ({ summary: c.summary, claims: c.claims.slice(0, 6) })),
      approved: rules.filter((x) => !x.undone).map((x) => ({ version: x.version, rule: x.rule, at: x.at, reason: x.reason })),
    };
  }, 'failed'));

  server.registerTool('approve_rule', {
    title: 'Approve a data rule',
    description: 'For the data steward: answer one question from review_data. It changes how the whole company\'s files are understood, at once, and can be undone. Call it only with the value and reason the user gave; never choose for them.',
    inputSchema: {
      proposal_id: z.string().describe('The proposal_id from review_data.'),
      value: z.string().describe('The answer: a coordinate system (e.g. GDA94), or a curve family from curve_families (e.g. gamma_ray).'),
      reason: z.string().describe('Why, in the user\'s words. Kept with the rule.'),
    },
    annotations: ACTION,
  }, (a) => run(env, 'approve_rule', async () => {
    if (a.reason.trim().length < 5) throw new InputError('reason is required');
    const r = await libraryOf(env).approve(ruleFor(a.proposal_id, a.value), a.reason.trim().slice(0, 500));
    env.log(`APPROVED rule ${r.version}`);
    return { done: true, version: r.version, rule: r.rule };
  }, 'failed'));

  server.registerTool('undo_rule', {
    title: 'Undo a data rule',
    description: 'For the data steward: take back an approved rule. Takes effect at once; the history is kept.',
    inputSchema: { version: z.number().int().describe('The version from review_data\'s approved list.') },
    annotations: ACTION,
  }, (a) => run(env, 'undo_rule', async () => { await libraryOf(env).undo(a.version); return { done: true, version: a.version }; }, 'failed'));

  server.registerTool('load_status', {
    title: 'Check a store load',
    description: 'For the data steward: what is waiting in one collection of the company\'s store, and how its last load went. Use it before load_store to tell the user how many files, of what kinds and size, would be loaded. Read-only.',
    inputSchema: { collection: z.string().describe('The collection, e.g. "Otway".') },
    annotations: READ,
  }, (a) => run(env, 'load_status', async () => { needSteward(coreOf(env), env.who); return loadStatus(coreOf(env), collectionName(a.collection)); }, 'failed'));

  server.registerTool('load_store', {
    title: 'Load a store collection',
    description: 'For the data steward: start or stop loading every file in one collection of the company\'s store. What is loaded is visible to the whole company. Runs in the background; a stopped load carries on when started again.',
    inputSchema: { collection: z.string().describe('The collection, e.g. "Otway".'), action: z.enum(['start', 'stop']) },
    annotations: ACTION,
  }, (a) => run(env, 'load_store', async () => {
    const core = coreOf(env), who = needSteward(core, env.who), collection = collectionName(a.collection);
    if (a.action === 'stop') { await stopLoad(core, collection, who); return { done: true, note: 'It stops after the files it is on now, five at most.' }; }
    const s = await startLoad(core, collection, who);
    env.enqueue([{ load: collection }]);
    env.log(`LOAD ${collection} ${s.files} files`);
    return { started: true, ...s, note: 'Loading in the background, then looking at the figures of reports, which takes longer. load_status shows progress.' };
  }, 'failed'));
}
