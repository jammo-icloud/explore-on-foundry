import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { MAX_FINDINGS, TableFindings, type Findings, type NewFinding } from '../core/findings';
import { Refused } from '../core/ingest';
import { table } from '../lib/live';
import { listPermits } from '../lib/permits';
import { backgroundOf } from '../lib/report-tiles';
import { saveToOneDrive } from '../lib/sharepoint';
import { getEarthquake, InputError } from '../lib/usgs';
import { getWell } from '../lib/wells';
import { actionStore } from '../lib/well-store';
import { buildReport } from '../report/build';
import { exploreUrl } from '../report/explore';
import { fileName, FORMATS, render, type Format } from '../report';
import { Sources } from '../report/sources';
import { ACTION, permitsOf, READ, run, type ToolEnv } from './env';
import { libraryOf } from './library';

// Findings and reports. Findings are saved as they're made; a report is built from them by our code, which
// opens every source again as the person asking. The model chooses what to say, never what a source says.

let live: Findings | null = null;
const findingsOf = (env: ToolEnv): Findings => env.findings ?? (live ??= new TableFindings(table('corefindings')));
const sizeOf = (n: number) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${(n / 1e6).toFixed(1)} MB`);
const signedIn = (env: ToolEnv) => { if (!env.who) throw new Refused('this needs a signed-in person'); return env.who; };
const orNull = async <T>(f: () => Promise<T> | T): Promise<T | null> => { try { return await f(); } catch (e) { if (e instanceof InputError) return null; throw e; } };

export const sourcesOf = (env: ToolEnv) => new Sources({
  who: env.who, library: libraryOf(env),
  permits: { list: () => listPermits(permitsOf(env), env.who), reading: (id) => permitsOf(env).reading(id), figures: (id) => permitsOf(env).figures(id) },
  earthquake: (id) => orNull(async () => { const r = await getEarthquake(id); return 'earthquake' in r ? r.earthquake ?? null : null; }),
  well: (id) => orNull(async () => getWell(id, env.core ? [] : await actionStore().list())),
});

const TOPIC = z.string().describe('What the work is about, a few words, e.g. "SWD-034 permit review". Use the same words each time: findings are kept by topic.');
const FINDINGS = z.array(z.object({
  statement: z.string().describe('One finding: one fact or conclusion, in one or two plain sentences, with its figures and units. Keep separate facts in separate findings, so each can be checked against its own source.'),
  sources: z.array(z.string()).describe('Where it comes from, each as the answer cited it: "<file name>, page <n>"; "<file name>, curve <name>"; "<file name>, header"; "earthquake <USGS event id>"; or "well SWD-nnn". Cite every earthquake a statement counts or describes, not only the largest. Leave empty only when there is no source: the report will say so.'),
  heading: z.string().describe('The report section it belongs in, e.g. "Permit limits".').optional(),
}));

/** Every source must be one we can open, so a wrong citation is put right now and not found in the report. */
async function checked(env: ToolEnv, raw: z.infer<typeof FINDINGS>): Promise<NewFinding[]> {
  const items = raw.map((f) => ({ text: f.statement.trim().replace(/\s+/g, ' ').slice(0, 1200), heading: (f.heading ?? '').trim().replace(/\s+/g, ' ').slice(0, 80), sources: [...new Set(f.sources.map((s) => s.trim()).filter(Boolean))] }));
  if (items.some((f) => f.text.length < 5)) throw new InputError('each finding needs a statement');
  if (items.some((f) => f.sources.length > 25 || f.sources.some((s) => s.length > 300))) throw new InputError('at most 25 sources a finding, each a short citation');
  const src = sourcesOf(env), bad: string[] = [];
  for (const s of new Set(items.flatMap((f) => f.sources))) { const r = await src.find(s); if ('gone' in r) bad.push(`"${s}": ${r.gone}`); }
  if (bad.length) throw new InputError(`nothing was saved. These sources can't be opened: ${bad.join(' | ')}. Use file names from list_documents or the advisor's citations, or leave the source out`);
  return items;
}
async function add(env: ToolEnv, topic: string, raw: z.infer<typeof FINDINGS>) {
  const who = signedIn(env), name = topic.trim();
  if (name.length < 3 || name.length > 120) throw new InputError('give the topic in a few words');
  const items = await checked(env, raw), before = await findingsOf(env).list(who.id, name);
  // Said again, word for word, it isn't a second finding.
  const fresh = items.filter((f) => !before.some((b) => b.text === f.text && b.sources.join('|') === f.sources.join('|')));
  if (before.length + fresh.length > MAX_FINDINGS) throw new InputError(`a topic holds at most ${MAX_FINDINGS} findings; it has ${before.length}`);
  await findingsOf(env).add(who.id, name, fresh);
  return { items, saved: fresh.length };
}

export function registerReports(server: McpServer, env: ToolEnv): void {
  server.registerTool('save_findings', {
    title: 'Save findings',
    description: 'Save what has been found, with its sources, so a report can be written later. Only this user can see them. Use it when the user asks to keep or note something. Every source is checked.',
    inputSchema: { topic: TOPIC, findings: FINDINGS }, annotations: ACTION,
  }, (a) => run(env, 'save_findings', async () => {
    if (!a.findings.length) throw new InputError('give at least one finding');
    const { saved } = await add(env, a.topic, a.findings);
    return { saved, already_there: a.findings.length - saved, topic: a.topic.trim(), visible_to: 'only you' };
  }, 'failed'));

  server.registerTool('list_findings', {
    title: 'List saved findings',
    description: 'The user\'s saved findings: every topic, or one topic\'s findings with their sources. Read-only.',
    inputSchema: { topic: z.string().describe('Only this topic.').optional() }, annotations: READ,
  }, (a) => run(env, 'list_findings', async () => {
    const all = await findingsOf(env).list(signedIn(env).id, a.topic?.trim() || undefined);
    if (a.topic?.trim()) return { topic: a.topic.trim(), findings: all.map((f) => ({ finding_id: f.id, statement: f.text, sources: f.sources, heading: f.heading || null, saved_at: f.at })) };
    const topics = new Map<string, { topic: string; findings: number; last_saved: string }>();
    for (const f of all) { const k = f.topic.toLowerCase(), t = topics.get(k); topics.set(k, { topic: t?.topic ?? f.topic, findings: (t?.findings ?? 0) + 1, last_saved: f.at }); }
    return { topics: [...topics.values()] };
  }, 'failed'));

  server.registerTool('delete_findings', {
    title: 'Delete saved findings',
    description: 'Delete the user\'s own saved findings: one, or all of a topic\'s. Reports already made are not changed. Use it only when the user asks.',
    inputSchema: { topic: z.string().describe('The topic, from list_findings. The user sees it when asked to confirm.'), finding_id: z.string().describe('Only this finding. Without it, all of the topic\'s are deleted.').optional() },
    annotations: { ...ACTION, destructiveHint: true },
  }, (a) => run(env, 'delete_findings', async () => {
    const who = signedIn(env), mine = (a.topic.trim() ? await findingsOf(env).list(who.id, a.topic) : []).filter((f) => !a.finding_id || f.id === a.finding_id);
    if (!mine.length) throw new InputError('no such finding; list_findings shows them');
    return { deleted: await findingsOf(env).drop(who.id, mine.map((f) => f.id)), topic: a.topic.trim() };
  }, 'failed'));

  server.registerTool('create_report', {
    title: 'Create a report',
    description: 'Write a report from the findings given here (they are saved too) or, when none are given, from those saved under the topic, and put it in a new folder in the user\'s own OneDrive as Word, PDF, HTML and Markdown with SVG figures (a zip). The server opens every source again, quotes it, draws figures from the cited data, and marks statements with no source or with numbers their source doesn\'t have. Use it when the user asks for a report. Get the facts from ask_advisor first.',
    inputSchema: {
      title: z.string().describe('The report\'s title.'), topic: TOPIC, findings: FINDINGS.describe('What the report says, in order. Leave out to use the findings already saved under the topic.').optional(),
      include_saved: z.boolean().describe('With findings given: also include those saved earlier under the topic. Default false, so an old or replaced finding doesn\'t slip in.').optional(),
      formats: z.string().describe('Comma-separated: word, pdf, html, markdown. All four unless the user asks for fewer.').optional(),
    },
    annotations: ACTION,
  }, (a) => run(env, 'create_report', async () => {
    const who = signedIn(env), title = a.title.trim().replace(/\s+/g, ' ').slice(0, 150);
    if (title.length < 3) throw new InputError('give the report a title');
    const want = [...new Set((a.formats ?? '').toLowerCase().split(/[,\s]+/).filter(Boolean))], formats = (want.length ? want : Object.keys(FORMATS)) as Format[];
    if (formats.some((f) => !(f in FORMATS))) throw new InputError('formats are word, pdf, html and markdown');
    const keep = env.save ?? (env.userToken ? (folder: string, files: Parameters<typeof saveToOneDrive>[3]) => saveToOneDrive(env.userToken!, 'Explore reports', folder, files) : null);
    if (!keep) throw new InputError('saving to OneDrive needs a signed-in user (Copilot sends one; this caller sent none)');
    const given = a.findings?.length ? (await add(env, a.topic, a.findings)).items : null;
    const kept = await findingsOf(env).list(who.id, a.topic), saved: NewFinding[] = given && !a.include_saved ? given : kept;
    const left = kept.length - new Set(saved.map((f) => f.text)).size;
    if (!saved.length) throw new InputError('nothing is saved under that topic. Give the findings, or see list_findings for the topics');
    const now = new Date(), report = await buildReport(title, saved, sourcesOf(env), now, { background: backgroundOf(), live: formats.includes('html'), explore: exploreUrl() }), files = render(report, formats);
    const at = await keep(`${fileName(title)} ${now.toISOString().slice(0, 10)}`, files);
    env.log(`REPORT ${report.sections.length} sections, ${report.sources.length} sources, ${report.figures.length} figures, ${files.map((f) => `${f.name.split('.').pop()} ${f.bytes.length}`).join(', ')}`);
    return {
      done: true, folder: at.folder, files: at.files.map((f, i) => ({ ...f, size: sizeOf(files[i].bytes.length) })), findings: saved.length, ...(left ? { not_used: `${left} earlier ${left === 1 ? 'finding' : 'findings'} saved under this topic ${left === 1 ? 'was' : 'were'} not used, because this request gave its own. The user can ask to include them.` } : {}), sources: report.sources.length, figures: report.figures.map((f) => f.title),
      tell_the_user: report.notices.length ? report.notices : ['Every statement has a source, and every number is in its cited text.'],
      private_files_quoted: [...new Set(report.sources.filter((s) => s.private).map((s) => s.name))], visible_to: 'only you, until you share the folder',
    };
  }, 'failed'));
}
