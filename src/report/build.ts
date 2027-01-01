/** One report from saved findings: every source looked up now, as this person, and every claim checked against it. */
import type { NewFinding } from '../core/findings';
import { injectionHistory } from '../lib/ontology';
import { backgroundPng, type Background } from '../lib/report-tiles';
import { mapRequest } from './explore';
import { interval, logTracks, MAP_PIXELS, mapPicture, months, type Spot } from './figures';
import type { Drawing, Finding, Report, Source } from './model';
import { areaFor, around, reportView, type Area, type ReportMap } from './scene';
import { closest, distances, onlyAi, strangers, type Cited, type Sources } from './sources';

const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const count = (n: number, one: string, many: string) => `${n === 1 ? 'One' : n} ${n === 1 ? one : many}`;
const QUOTE = 600;
/** `background`: where a map's background comes from, if the install has chosen one. `live`: also fetch the surroundings, for the HTML file's map. `explore`: where "Open in Explore" goes; without it there is no link. */
export interface MapOptions { background?: Background | null; live?: boolean; explore?: string; fetchFn?: typeof fetch }

export async function buildReport(title: string, saved: NewFinding[], sources: Sources, now = new Date(), opts: MapOptions = {}): Promise<Report> {
  // Which sources each finding has, and everything said from each, so its quote can fit what is said.
  const found = new Map<string, Cited>(), said = new Map<string, string>(), refs = new Map<string, Awaited<ReturnType<Sources['find']>>>();
  for (const f of saved) for (const s of f.sources) if (!refs.has(s)) refs.set(s, await sources.find(s));
  for (const f of saved) for (const s of f.sources) { const r = refs.get(s)!; if ('ok' in r) { if (!found.has(r.ok.key)) found.set(r.ok.key, r.ok); said.set(r.ok.key, `${said.get(r.ok.key) ?? ''} ${f.text}`); } }
  const keys = [...found.keys()], nOf = new Map(keys.map((k, i) => [k, i + 1]));
  const chosen = new Map(keys.map((k) => [k, closest(found.get(k)!.pieces, said.get(k)!)]));

  const sections: Report['sections'] = []; let bare = 0, lost = 0, odd = 0, seen = 0;
  for (const f of saved) {
    const got = f.sources.map((s) => refs.get(s)!), cited = [...new Map(got.flatMap((r) => ('ok' in r ? [[r.ok.key, r.ok] as const] : []))).values()], flags: string[] = [];
    if (!f.sources.length) { bare++; flags.push('No source was given for this.'); }
    const gone = got.flatMap((r) => ('gone' in r ? [r.gone] : []));
    if (gone.length) { lost++; flags.push(`A source for this couldn't be opened: ${gone.join('; ')}.`); }
    // A well the statement names has a position too, whether or not it is cited.
    const named = await Promise.all([...new Set(f.text.match(/\bSWD-\d+\b/g) ?? [])].map((w) => sources.find(`well ${w}`)));
    const spots = [...cited, ...named.flatMap((r) => ('ok' in r ? [r.ok] : []))].flatMap((c) => c.pieces.flatMap((p) => p.place ?? []));
    const odds = cited.length ? strangers(f.text, cited) : [], far = distances(f.text, spots).filter((d) => odds.includes(d)), ai = onlyAi(odds.filter((n) => !far.includes(n)), cited), extra = odds.filter((n) => !far.includes(n) && !ai.includes(n));
    if (far.length) flags.push(`Checked: ${list(far)} km, worked out from the positions.`);
    if (ai.length) { seen++; flags.push(`Only in an AI's description of a picture: ${list(ai)}. Check ${ai.length > 1 ? 'them' : 'it'} against the picture itself.`); }
    if (extra.length) { odd++; flags.push(`Not in the cited text: ${list(extra)}. Check whether ${extra.length > 1 ? 'they were' : 'it was'} worked out, converted or wrong.`); }
    const heading = f.heading || 'Findings', out: Finding = { text: f.text, cites: cited.map((c) => nOf.get(c.key)!).sort((a, b) => a - b), flags };
    const s = sections.find((x) => x.heading.toLowerCase() === heading.toLowerCase());
    if (s) s.findings.push(out); else sections.push({ heading, findings: [out] });
  }
  const list_: Source[] = keys.map((k) => {
    const c = found.get(k)!, p = chosen.get(k)!, text = p.text.trim();
    return { n: nOf.get(k)!, name: c.name, where: p.where, quote: text.length > QUOTE ? `${text.slice(0, QUOTE).replace(/\s+\S*$/, '')}…` : text, url: c.url && p.page && /\.pdf$/i.test(c.url) ? `${c.url}#page=${p.page}` : c.url, private: c.private, notes: p.notes };
  });
  const secret = [...new Set(list_.filter((s) => s.private).map((s) => s.name))];
  const notices = [
    secret.length ? `This report quotes ${secret.length === 1 ? 'a file' : `${secret.length} files`} private to its author: ${list(secret)}. Anyone it is sent to can read those quotes.` : '',
    bare ? `${count(bare, 'statement has', 'statements have')} no source and ${bare === 1 ? 'is' : 'are'} marked.` : '',
    lost ? `${count(lost, 'statement has', 'statements have')} a source that couldn't be opened, and ${lost === 1 ? 'is' : 'are'} marked.` : '',
    seen ? `${count(seen, 'statement gives', 'statements give')} a number found only in an AI's description of a picture, and ${seen === 1 ? 'is' : 'are'} marked.` : '',
    odd ? `${count(odd, 'statement gives', 'statements give')} a number that isn't in the cited text, and ${odd === 1 ? 'is' : 'are'} marked.` : '',
  ].filter(Boolean);

  return {
    title, made_at: now.toISOString(), notices, sections, sources: list_,
    figures: (await figures(keys.map((k) => ({ n: nOf.get(k)!, c: found.get(k)!, place: chosen.get(k)!.place })), sources, now, opts)).map((f, i) => ({ n: i + 1, ...f })),
    method: `Written by Explore from ${count(saved.length, 'finding', 'findings').toLowerCase()} saved during the work. Each source was opened again on ${now.toISOString().slice(0, 16).replace('T', ' ')} UTC, with the author's own access, and quoted from the file. The figures are drawn from the cited sources. Numbers were matched to the cited text, and distances to the positions, automatically; whether each statement follows from its source was not, and is for the reader to judge.`,
  };
}

type Fig = Omit<Report['figures'][number], 'n'>;
async function figures(cited: Array<{ n: number; c: Cited; place: Spot | null }>, sources: Sources, now: Date, opts: MapOptions): Promise<Fig[]> {
  const out: Fig[] = [], add = (title: string, caption: string, alt: string, cites: number[], drawing: Drawing, more: Partial<Fig> = {}) => out.push({ title, caption, alt, cites, drawing, ...more });
  const spots = [...new Map(cited.flatMap((x) => (x.place?.at ? [[`${x.place.kind}:${x.place.at.id}`, x.place.at] as const] : []))).values()];
  if (spots.length > 1) {
    const w = spots.filter((s) => s.kind === 'well').length, q = spots.length - w, what = [w && `${w} ${w === 1 ? 'well' : 'wells'}`, q && `${q} ${q === 1 ? 'earthquake' : 'earthquakes'}`].filter(Boolean).join(' and ');
    const series = [...new Map(cited.flatMap((x) => (x.c.well ? [[x.c.well.well_id, x.c.well] as const] : []))).values()].map((x) => injectionHistory(x, 24, now)), { background, live, fetchFn } = opts;
    const area = areaFor(spots.map((s) => s.geometry.coordinates), MAP_PIXELS.w, MAP_PIXELS.h, 45), covered = background?.covers(area) ?? false;
    const get = async (a: Area) => ({ area: a, png: await backgroundPng(background!, a, fetchFn) }), [here, ...more] = covered ? await Promise.all([area, ...(live ? around(area).filter((a) => background!.covers(a)) : [])].map(get)) : [], png = here?.png ?? null;
    const map: ReportMap = { ...reportView(spots, series, now), area, credit: png ? background!.credit : null, around: png ? more.flatMap((m) => (m.png ? [{ area: m.area, png: m.png }] : [])) : [] };
    const under = png ? background!.caption : !background ? 'No background map is set up for reports.' : covered ? `The background map from ${background.name} couldn't be fetched, so a grid is shown.` : `${background.name} has no background map for this area, so a grid is shown.`;
    add('Where the cited places are', `Positions in WGS 84. Only places with an established location are shown. ${under}`, `Map of ${what}: ${spots.slice(0, 12).map((s) => s.label.split(s.kind === 'earthquake' ? ' ' : '\n')[0]).join(', ')}.`, cited.filter((x) => x.place?.at).map((x) => x.n), mapPicture(map, png), { map, ...(opts.explore ? { open: { url: opts.explore, ask: mapRequest(spots, now) } } : {}) });
  }
  // One figure a permit, citing the page the depths are on when that page is cited.
  const permits = new Map<string, (typeof cited)[number]>();
  for (const x of cited) if (x.c.permit) { const at = x.c.permit.facts.find((f) => f.name === 'injection_top_ft')?.box.page; if (!permits.has(x.c.permit.doc_id) || x.c.pieces.every((p) => p.page === at)) permits.set(x.c.permit.doc_id, x); }
  for (const { c, n } of [...permits.values()].slice(0, 3)) {
    const f = (name: string) => c.permit!.facts.find((x) => x.name === name), top = f('injection_top_ft'), bottom = f('injection_bottom_ft');
    if (!top || !bottom || Number(bottom.value) <= Number(top.value)) continue;
    const tops = (c.permit!.tops ?? []).filter((t) => t.source.confirmed), ok = top.status === 'verified' && bottom.status === 'verified', id = c.permit!.well_id ?? c.name;
    add(`Permitted injection interval, ${id}`, `To scale below ground level. ${ok ? 'Both depths agree with the regulator\'s data.' : 'These depths are as read from the permit; the regulator\'s data didn\'t confirm both.'}${tops.length ? ' Dashed lines are formation tops from the same file.' : ''}`, `Depth diagram: injection interval from ${top.value} to ${bottom.value} feet.`, [n], interval(Number(top.value), Number(bottom.value), tops));
  }
  const logs = new Map<string, Array<(typeof cited)[number]>>();
  for (const x of cited) if (x.c.log) logs.set(x.c.log.doc_id, [...(logs.get(x.c.log.doc_id) ?? []), x]);
  for (const [id, xs] of [...logs].slice(0, 3)) {
    const r = await sources.log(id);
    if (!r) continue;
    const use = xs.slice(0, 3), depth = r.data[0].map((d) => d!), unit = r.curves[0].unit;
    const tracks = use.flatMap((x) => { const i = r.curves.findIndex((c) => c.mnemonic.toLowerCase() === x.c.log!.curve.toLowerCase()); return i > 0 ? [{ name: r.curves[i].mnemonic, unit: r.curves[i].unit, values: r.data[i] }] : []; });
    if (tracks.length) add(`Log curves, ${use[0].c.names[0] ?? use[0].c.name}`, `Drawn from every reading in the file, against measured depth. Each curve has its own scale, from its lowest to its highest value.${xs.length > use.length ? ` ${xs.length - use.length} more cited curves are not drawn.` : ''}`, `Log curves ${tracks.map((t) => t.name).join(', ')} by depth.`, use.map((x) => x.n), logTracks(depth, unit, tracks));
  }
  for (const x of cited.filter((y) => y.c.well).slice(0, 2)) add(`Monthly injection, ${x.c.well!.well_id}`, 'The last 24 months; the current month is an estimate. This history is synthetic, made for the demonstration.', `Bar chart of synthetic monthly injection for ${x.c.well!.well_id}.`, [x.n], months(injectionHistory(x.c.well!, 24, now).points));
  return out;
}
