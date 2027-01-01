import { calculate, CalcError } from '../core/calc';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { entityId, nameKey } from '../core/component';
import { gridOf, toWgs84 } from '../core/geo';
import { Refused, type Core } from '../core/ingest';
import { Library } from '../core/library';
import type { Question } from '../core/questions';
import type { Rule } from '../core/profile';
import type { Principal, Resolved, Vertical } from '../core/types';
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

/** A passage is at most 1,400 characters (lib/documents.ts). Cutting them at 700, as this once did, hid half of what was found. */
const MOST = 1500;
/** In words: given the height and the level apart, the agent wrote "below LAT" for depths that start 25 m above it. */
const from = (m: Vertical['measured_from']) => m && (m.elevation === 0 ? m.datum : `a point ${Math.abs(m.elevation)} ${m.unit} ${m.elevation > 0 ? 'above' : 'below'} ${m.datum}`);
/** What the model needs from an item, with what could not be established said plainly. */
export const brief = (r: Resolved) => ({
  cite: { doc_id: r.doc_id, source_name: r.source_name, at: r.locator }, type: r.type, wells: r.entities.filter((e) => e.type === 'well').map((e) => e.name),
  ...(r.entities.some((e) => e.type !== 'well') ? { also_names: r.entities.filter((e) => e.type !== 'well').slice(0, 12).map((e) => e.name) } : {}),
  ...(r.figure ? { evidence_id: r.id, figure: { label: r.figure.label, kind: r.figure.kind ?? 'not described', doubts: r.figure.doubts, ...(r.figure.section ? { section_of: r.figure.section.line.name } : {}) } } : {}), private_to_you: r.access.scope === 'private',
  section: r.section, text: r.text.length > MOST ? `${r.text.slice(0, MOST)}…` : r.text,
  place: r.spatial && { latitude: r.spatial.wgs84[1], longitude: r.spatial.wgs84[0], source_crs: r.spatial.crs, status: r.spatial.status, ...(r.spatial.status === 'inferred' ? { basis: r.spatial.basis } : {}), ...(r.spatial.length_km !== undefined ? { ends: r.spatial.shape.type === 'LineString' ? r.spatial.shape.coordinates : undefined, length_km: r.spatial.length_km, shots: r.spatial.shots, within_km: r.spatial.within_km } : {}) },
  depth: r.vertical && { ...r.vertical, measured_from: from(r.vertical.measured_from) }, time: r.temporal, measured: r.measured, not_established: r.gaps.map((g) => `${g.interface}: ${g.reason}`),
});

/** At most three questions at a time, and how many wait behind them. */
const asking = (all: Question[]) => ({ questions: all.slice(0, 3).map((q) => ({ question_id: q.id, question: q.question, an_answer_unlocks: q.unlocks, ...(q.choices.length ? { choices: q.choices } : {}), ...(q.suggested ? { suggested: q.suggested } : {}), ...(q.hints.length ? { what_the_files_say: q.hints } : {}) })), ...(all.length > 3 ? { more_after_these: all.length - 3 } : {}) });

/** A steward's decision on one proposal from review_data, as the rule it makes. */
export function ruleFor(proposal: string, value: string): Rule {
  const cut = proposal.indexOf(':'), kind = proposal.slice(0, cut), subject = proposal.slice(cut + 1).trim(), v = value.trim();
  if (!subject || !v) throw new InputError('give the proposal_id from review_data, and a value');
  if (kind === 'curve-alias') return { kind, mnemonic: subject.toUpperCase(), family: v };
  if (kind === 'coordinate-system') {
    if (!toWgs84(0, 0, v)) throw new InputError(`${v} can't be placed on a map: use WGS84, GDA2020, GDA94 or NAD83`);
    return { kind, collection: subject, crs: v };
  }
  if (kind === 'grid-system') {
    if (!gridOf(v)) throw new InputError(`${v} doesn't name a datum and a UTM zone that can be converted, such as GDA94 UTM54S`);
    return { kind, collection: subject, crs: v.toUpperCase() };
  }
  if (kind === 'depth-origin') {
    if (!/^(yes|(mean )?sea[ -]?level)$/i.test(v)) throw new InputError('only depths from sea level can be placed yet. If they are measured from something else, leave the question open');
    return { kind, collection: subject, from: 'sea level' };
  }
  throw new InputError('not a proposal from review_data');
}

export function registerLibrary(server: McpServer, env: ToolEnv): void {
  server.registerTool('search_subsurface', {
    title: 'Search subsurface documents',
    description: 'Search the company\'s subsurface files: well logs, curve by curve, and reports with their figures (seismic sections, maps, charts). What a figure shows is described by AI and marked so: cite the figure, not the description as the author\'s words. To show seismic sections on a map, pass their evidence_id to show_map. Returns the best matches with where each was found, its place, depth reference, time and meaning, and what could not be established. Never fill in what is listed as not established. Read-only.',
    inputSchema: {
      query: z.string().describe('What to look for, in plain words, e.g. "gamma ray in the Thylacine wells".').optional(),
      queries: z.array(z.string()).max(4).describe('Instead of query: two to four different wordings or aspects of it, e.g. ["total sediment thickness map", "isopach metres", "maximum thickness depocentre"]. Finds more than one wording does.').optional(),
      file: z.string().describe('Only this file, by its source_name or part of it. Use it to check a file that had no match.').optional(),
      well: z.string().describe('Only this well, by a name from the question or a result. Leave it out otherwise.').optional(),
      line: z.string().describe('Only this survey line, by name, e.g. "GA-302-10". Not together with well. Search ranks by wording, not by depth or size: for sections across the deepest or thickest part, first search for where that is and which lines cross it, then search once per line.').optional(),
    },
    annotations: READ,
  }, (a) => run(env, 'search_subsurface', async () => {
    const asked = [...new Set([a.query ?? '', ...(a.queries ?? [])].map((s) => s.trim()).filter((s) => s.length >= 3))].slice(0, 4);
    if (!asked.length) throw new InputError('query or queries is required');
    if (a.well && a.line) throw new InputError('give a well or a line, not both');
    const lib = libraryOf(env), all = await lib.list(), name = a.file?.trim().toLowerCase(), files = name ? all.filter((d) => d.doc_id === a.file!.trim() || d.source_name.toLowerCase().includes(name)) : all;
    if (name && !files.length) throw new InputError(`no file called "${a.file}". See list_documents`);
    const opts = { top: 8, docs: name ? files.slice(0, 50).map((d) => d.doc_id) : undefined, entity: a.well ? entityId({ type: 'well', key: nameKey(a.well), name: a.well }) : a.line ? entityId({ type: 'survey-line', key: nameKey(a.line), name: a.line }) : undefined };
    // Each wording is searched by itself. What several of them find comes first.
    const score = new Map<string, { r: Resolved; s: number }>();
    for (const hits of await Promise.all(asked.map((q) => lib.search(q, opts)))) hits.forEach((r, i) => { const had = score.get(r.id); if (had) had.s += 1 / (10 + i); else score.set(r.id, { r, s: 1 / (10 + i) }); });
    const results = [...score.values()].sort((x, y) => y.s - x.s).slice(0, asked.length > 1 ? 14 : 8).map((x) => x.r), got = new Set(results.map((r) => r.doc_id)), none = files.filter((d) => !got.has(d.doc_id)).map((d) => d.source_name).sort(), looking = all.filter((d) => d.later).map((d) => d.source_name);
    return {
      searched: asked, results: results.map(brief),
      // So that "no source says" is never concluded from files nobody looked in.
      files_with_no_match_here: none.slice(0, 15), ...(none.length > 15 ? { and_more_files: none.length - 15 } : {}), ...(looking.length ? { figures_not_all_looked_at_yet: looking.slice(0, 10) } : {}),
    };
  }, 'failed'));

  server.registerTool('read_pages', {
    title: 'Read pages of a file',
    description: 'The full text of up to four pages of one of the company\'s subsurface reports, in order, with its tables and figure captions. Use it after a search, to read around a passage, check a number or definition, or look where a search found nothing. Read-only.',
    inputSchema: { file: z.string().describe('The file, by source_name or doc_id from a search result.'), from_page: z.number().int().min(1).describe('First page, as in a result\'s "at".'), to_page: z.number().int().min(1).describe('Last page, at most three after the first. Default: the same page.').optional() },
    annotations: READ,
  }, (a) => run(env, 'read_pages', async () => {
    const lib = libraryOf(env), want = a.file.trim(), docs = await lib.list(), exact = docs.filter((d) => d.doc_id === want || sameName(d.source_name, want)), found = exact.length ? exact : docs.filter((d) => d.source_name.toLowerCase().includes(want.toLowerCase()));
    if (found.length !== 1) throw new InputError(found.length ? `"${want}" could be ${found.slice(0, 5).map((d) => d.source_name).join(', ')}` : `no file called "${want}". See list_documents`);
    const to = a.to_page ?? a.from_page; if (to < a.from_page || to > a.from_page + 3) throw new InputError('at most four pages at a time, first to last');
    const page = (r: Resolved) => ('page' in r.locator ? r.locator.page : 0), items = (await lib.evidence(found[0].doc_id)).filter((r) => page(r)), last = Math.max(0, ...items.map(page));
    if (!last) throw new InputError('this file has no pages; search it instead');
    if (a.from_page > last) throw new InputError(`the last page with text is ${last}`);
    return { source_name: found[0].source_name, last_page: last, private_to_you: found[0].access.scope === 'private', pages: Array.from({ length: Math.min(to, last) - a.from_page + 1 }, (_, i) => a.from_page + i).map((n) => ({ page: n, text: items.filter((r) => page(r) === n).map((r) => (r.figure ? `[${r.figure.label || 'Figure'}] ${r.text}` : r.text)) })) };
  }, 'failed'));

  server.registerTool('calculate', {
    title: 'Calculate',
    description: 'Exact arithmetic. Use it for every sum, conversion, ratio or comparison in an answer. Steps run in order and can use names set before: ["t = 1.5", "250*t^2 + 869*t"]. It can solve too: "solve 250*t^2 + 869*t = 2000 for t from 0 to 6". It knows + - * / ^, brackets, sqrt, exp, ln, log10, sin, cos, tan (degrees), abs, min, max, mean and pi. No units. Read-only.',
    inputSchema: { steps: z.array(z.string().max(300)).min(1).max(20) },
    annotations: READ,
  }, (a) => run(env, 'calculate', async () => { try { return { results: calculate(a.steps) }; } catch (e) { throw e instanceof CalcError ? new InputError(e.message) : e; } }));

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

  server.registerTool('file_questions', {
    title: 'Questions about my file',
    description: 'What one of the user\'s own private files leaves out that they could settle: its coordinate system, what its depths are measured from, what a curve means. Each question says what an answer unlocks, and what other files say. Call it once a file they imported has been read, or when something from it could not be placed or explained. Ask the user; never answer for them. Read-only.',
    inputSchema: { doc_id: z.string().describe('The doc_id from list_documents.') },
    annotations: READ,
  }, (a) => run(env, 'file_questions', async () => { signedIn(env); const lib = libraryOf(env), doc = await lib.get(a.doc_id), all = await lib.questions(a.doc_id); return { file_name: doc!.source_name, ...asking(all), already_answered: (doc!.answers ?? []).map((x) => ({ question_id: x.question, answer: x.value, on: x.at.slice(0, 10) })) }; }, 'failed'));

  server.registerTool('answer_question', {
    title: 'Answer a question about my file',
    description: 'Record the user\'s own answer to a question from file_questions, and use it at once for their private copy. It is tried first: if it doesn\'t fit what else is known, it is not kept and the reason is returned. Call it only with what the user said, never with your own guess or an unconfirmed suggestion. "I don\'t know" is a good answer: it leaves the question open, and takes back an earlier answer.',
    inputSchema: {
      file_name: FILE_NAME, doc_id: z.string().describe('The doc_id from list_documents.'), question_id: z.string().describe('The id from file_questions.'),
      answer: z.string().max(200).describe('The user\'s answer, e.g. "sea level", "GDA94", "GDA94 UTM54S", "gamma_ray" or "I don\'t know".'),
      keep_despite_doubt: z.boolean().describe('True only when the user was told why the answer doesn\'t seem to fit, and said to keep it.').optional(),
    },
    annotations: ACTION,
  }, (a) => run(env, 'answer_question', async () => {
    signedIn(env); await checkName(env, a.doc_id, a.file_name);
    const lib = libraryOf(env), r = await lib.answer(a.doc_id, a.question_id.trim(), a.answer, a.keep_despite_doubt === true);
    env.log(`ANSWERED ${a.doc_id} ${a.question_id.slice(0, 40)} ${r.kept ? 'kept' : r.doubt ? 'doubted' : 'left open'}`);
    return {
      kept: r.kept?.value ?? null, ...(r.doubt ? { does_not_fit: r.doubt, ...(r.kept ? {} : { next: 'It was not kept. Tell the user why it doesn\'t fit, and ask if they want to change it or keep it anyway.' }) } : {}),
      ...(r.placed.length ? { it_puts: r.placed.slice(0, 5) } : {}), ...(r.kept ? { newly_established: r.now, applies_to: 'this file only, for the user only. If they share it, a data steward decides whether it becomes a rule' } : {}),
      ...asking(await lib.questions(a.doc_id, false)),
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
    const answered = (await libraryOf(env).get(a.doc_id))?.answers?.length;
    const permit = await sharePermit(core, permitsOf(env), who, a.doc_id, env.log);
    if (permit?.figures) env.enqueue([{ describe: permit.doc_id }]);
    const doc = permit ?? await libraryOf(env).share(a.doc_id, { collection: collectionName(a.collection) });
    env.log(`SHARED ${a.doc_id} as ${doc.doc_id}`);
    return { done: true, doc_id: doc.doc_id, source_name: doc.source_name, visible_to: 'everyone in the company who can use Explore', ...(answered ? { note: 'The user\'s answers about this file went along as evidence. They don\'t count for the shared copy until a data steward approves them, so what depended on them may be off the map until then.' } : {}) };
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
    description: 'For the data steward: questions about the company\'s store that need a person\'s decision (an unstated coordinate system or grid, what depths are measured from, a curve name nobody has explained), sources that contradict each other, and rules already approved. Read-only.',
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
      value: z.string().describe('The answer: a coordinate system (e.g. GDA94), a grid (e.g. GDA94 UTM54S), sea level, or a curve family from curve_families (e.g. gamma_ray).'),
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
