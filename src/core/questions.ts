/**
 * Ingestion that asks. When a file leaves out something its place, depth or curves depend on, the person who brought
 * it is asked, and the answer is used at once. An answer is kept on the file's record with who gave it and when. It
 * counts only for that person's private copy: once the file is shared it is evidence for the data steward, who can
 * make it a rule (review.ts). Nothing here answers a question. A person does.
 */
import { entityId } from './component';
import { gridOf, normalCrs, toWgs84 } from './geo';
import type { Rulebook } from './profile';
import type { Parts } from './store';
import type { Answer, DocRecord, Evidence } from './types';

export interface Question { id: string; question: string; unlocks: string; choices: string[]; suggested: string | null; hints: string[] }

/** A grid named by its zone only, e.g. "UTM57S". The file left its datum out, so an answer may complete it. Any other system a file states stands. */
export const lacksDatum = (crs: string) => /^UTM/.test(normalCrs(crs));
export const DATUMS = ['GDA94', 'GDA2020', 'WGS84', 'NAD83'];

/** The owner's answer about their private file. */
export const answerTo = (doc: DocRecord | undefined, question: string): Answer | null => (doc?.access.scope === 'private' ? doc.answers?.find((a) => a.question === question) ?? null : null);
export const basisOf = (a: Answer) => `stated by the person who imported the file, on ${a.at.slice(0, 10)}, not by the file`;
export const curveQuestion = (mnemonic: string) => `curve:${mnemonic.toUpperCase()}`;

/** Evidence with depths whose starting point neither the file, a rule nor an answer gives. */
export function noOrigin(e: Evidence, doc: DocRecord, rules: Rulebook): boolean {
  if (e.surface) return e.surface.axis === 'depth' && !rules.profile.surface_depths_from && !rules.depthsFor(doc.collection);
  return e.figure?.section?.axis === 'depth' && !rules.profile.documents.find((d) => d.type === doc.type)?.section_depths_from && !rules.depthsFor(doc.collection);
}
/** The family a curve's own description names, word for word. */
export const familyNamed = (rules: Rulebook, said: string[]) => Object.entries(rules.profile.curves).find(([, c]) => said.some((d) => d.toLowerCase() === c.label.toLowerCase()))?.[0] ?? null;

/** The one family whose name's words are all in a curve's description, e.g. "CDR API Gamma Ray Average". The more exact name wins; a tie suggests nothing. */
export function familyLike(rules: Rulebook, said: string): string | null {
  const words = (s: string) => s.toLowerCase().match(/[a-z]+/g) ?? [], has = new Set(words(said));
  const fit = Object.entries(rules.profile.curves).map(([k, c]) => ({ k, w: words(c.label) })).filter(({ w }) => w.length && w.every((x) => has.has(x))).sort((a, b) => b.w.length - a.w.length);
  return fit.length && fit[0].w.length > (fit[1]?.w.length ?? 0) ? fit[0].k : null;
}

/** What places in this file lack a system, by how their numbers are given. */
export function unplaced({ claims }: Parts): { degrees: Map<string, string>; grid: Map<string, string>; said: string[] } {
  const own = new Map(claims.filter((c) => c.property === 'crs').map((c) => [entityId(c.entity), String(c.value)])), out = { degrees: new Map<string, string>(), grid: new Map<string, string>(), said: [...new Set([...own.values()].filter(lacksDatum))] };
  for (const c of claims) {
    const id = entityId(c.entity), crs = own.get(id);
    if (!/^((start_)?latitude|northing|west)$/.test(c.property) || (crs && !lacksDatum(crs))) continue;
    (c.unit === 'm' ? out.grid : out.degrees).set(id, c.entity.name);
  }
  for (const id of out.degrees.keys()) out.grid.delete(id); // degrees are used when a file gives both
  return out;
}

const some = (names: string[]) => `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}`;
const things = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** Everything a private file leaves open that a person could settle, what unlocks most first. */
export function questionsFor(doc: DocRecord, parts: Parts, rules: Rulebook): Question[] {
  const out: Question[] = [], open = (q: string) => !answerTo(doc, q), { degrees, grid, said } = unplaced(parts);
  const deep = parts.evidence.filter((e) => noOrigin(e, doc, rules));
  if (degrees.size && open('coordinate-system') && !rules.crsFor(doc.collection)) out.push({
    id: 'coordinate-system', question: `Which coordinate system (datum) are the latitudes and longitudes in ${doc.source_name} in? The file doesn't say.`,
    unlocks: `${some([...degrees.values()])} can go on a map`, choices: DATUMS, suggested: null, hints: [],
  });
  if (grid.size && open('grid-system') && !rules.gridFor(doc.collection)) out.push({
    id: 'grid-system', question: `Which grid are the eastings and northings in ${doc.source_name} on? ${said.length ? `The file says ${said.join(', ')}, without a datum.` : 'The file doesn\'t say.'}`,
    unlocks: `${some([...grid.values()])} can go on a map`, choices: said.length === 1 ? DATUMS.map((d) => `${d} ${said[0]}`) : ['a datum and a UTM zone, e.g. GDA94 UTM54S'], suggested: null, hints: [],
  });
  if (deep.length && open('depth-origin')) out.push({
    id: 'depth-origin', question: `What are the depths in ${doc.source_name} measured from? The file doesn't say.`,
    unlocks: `${some(deep.map((e) => e.section))} can be drawn underground, if it is sea level`, choices: ['sea level', 'the seafloor', 'ground level'], suggested: null, hints: [],
  });
  const curves = parts.evidence.filter((e) => e.measure && !rules.curve(e.measure.mnemonic) && open(curveQuestion(e.measure.mnemonic))).sort((a, b) => b.measure!.count - a.measure!.count), seen = new Set<string>();
  for (const e of curves) {
    const m = e.measure!, id = curveQuestion(m.mnemonic); if (seen.has(id)) continue; seen.add(id);
    out.push({
      id, question: `What does the curve ${m.mnemonic} measure?`, unlocks: `${things(m.count, 'reading')} can be found and compared by what they mean`,
      choices: [], suggested: familyNamed(rules, [m.description]) ?? familyLike(rules, m.description), hints: [`the file describes it as "${m.description || 'nothing'}", in ${m.unit ?? 'no unit'}, from ${m.min} to ${m.max}`],
    });
  }
  return out;
}

export const UNKNOWN = /^\s*(i\s+)?(don'?t|do not)\s+know|^\s*(unknown|not sure|unsure|no idea|skip)\s*\.?\s*$/i;
/** An answer as it is kept, or why it can't be used. */
export function readAnswer(question: string, raw: string, rules: Rulebook): { value: string } | { why: string } {
  const v = raw.trim().replace(/[^\p{L}\p{N} .,'()/_-]/gu, '').slice(0, 60);
  if (!v) return { why: 'give an answer' };
  if (question === 'coordinate-system') return toWgs84(0, 0, v) ? { value: v.toUpperCase().replace(/\s+/g, '') } : { why: `places in ${v} can't be converted yet: only ${DATUMS.join(', ')}. Leave the question open` };
  if (question === 'grid-system') return gridOf(v) ? { value: v.toUpperCase() } : { why: `"${v}" doesn't name a datum and a UTM zone that can be converted, such as GDA94 UTM54S. Other grids aren't built yet, so leave the question open` };
  if (question === 'depth-origin') return { value: /^(the )?(mean )?sea[ -]?level$|^msl$|^tvdss$/i.test(v) ? 'sea level' : v };
  const family = Object.entries(rules.profile.curves).find(([k, c]) => k === v.toLowerCase().replace(/[ -]+/g, '_') || c.label.toLowerCase() === v.toLowerCase())?.[0];
  return family ? { value: family } : { why: `there is no curve family "${v}". There are: ${Object.entries(rules.profile.curves).map(([k, c]) => `${k} (${c.label})`).join(', ')}` };
}

/** Words in a file that may answer a question. Shown to the person with their source, never used by themselves. */
export const CLUES: Record<string, { ask: string; says: RegExp }> = {
  'depth-origin': { ask: 'depth below mean sea level datum TVDSS', says: /[^.\n]{0,80}\b(?:below|from|relative to|referenced to)\s+(?:mean\s+|the\s+)*sea[ -]?level\b[^.\n]{0,60}|[^.\n]{0,60}\bTVDSS\b[^.\n]{0,60}/i },
  'coordinate-system': { ask: 'coordinate system horizontal datum GDA94 WGS84 latitude longitude', says: /[^.\n]{0,60}\b(?:GDA ?(?:94|2020)|WGS ?84|AGD ?(?:66|84)|NAD ?(?:27|83))\b[^.\n]{0,60}/i },
  'grid-system': { ask: 'map projection UTM zone datum easting northing', says: /[^.\n]{0,60}\b(?:UTM|MGA)\b[^.\n]{0,60}/i },
};
const plain = (u: string | null) => (u ?? '').toLowerCase().replace(/[^a-z0-9%]/g, '');
export const sameUnit = (a: string | null, b: string | null) => plain(a) === plain(b);
