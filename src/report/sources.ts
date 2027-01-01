/**
 * What a finding's source is and says. A source is written the way an answer cites it: "permit.pdf, page 1",
 * "Casino 4.las, curve GR", "earthquake tx2024abcd", "well SWD-014". Everything is looked up as the person
 * asking, so a report can only quote what they may open.
 */
import type { Library } from '../core/library';
import type { Principal, Resolved, Spatial } from '../core/types';
import type { LasReading } from '../components/well-log/las';
import type { AnalyzeResult, DocumentRecord } from '../lib/documents';
import { toPassages } from '../lib/documents';
import { aiWords, figurePassages, ownWords, type FigureRecord } from '../lib/figures';
import { depthText } from '../lib/depths';
import { haversineKm, type Earthquake } from '../lib/usgs';
import type { Well } from '../lib/wells';
import { quakeLocation, wellLocation, type Location } from '../lib/ontology';
import type { Spot } from './figures';

export interface Ports {
  who: Principal | null;
  library: Library;
  permits: { list(): Promise<DocumentRecord[]>; reading(id: string): Promise<AnalyzeResult | null>; figures(id: string): Promise<FigureRecord[] | null> };
  earthquake(id: string): Promise<Earthquake | null>;
  well(id: string): Promise<Well | null>;
}
/** `printed`: what the text reader found on the same picture, where `text` is mostly a model's words. */
export interface Piece { text: string; printed?: string; where: string; page: number | null; notes: string[]; place: Spot | null }
export interface Cited {
  key: string; name: string; url: string | null; private: boolean; pieces: Piece[];
  /** Words that name things here, so "Casino 4" isn't taken for a number. */
  names: string[];
  permit?: DocumentRecord; well?: Well;
  log?: { doc_id: string; curve: string };
}
/** A well placed by its own file. Who approved its coordinate system stays out: a report gets forwarded. */
const placed = (id: string, name: string, s: Spatial): Location => ({ id, kind: 'well', label: name, geometry: { type: 'Point', coordinates: s.wgs84 }, properties: { source_crs: s.crs, accuracy_m: s.accuracy_m, location_status: s.status, basis: s.basis.replace(/ by .* on /, ' on ') } });
export type Found = { ok: Cited } | { gone: string };

type Ref = { kind: 'earthquake'; id: string } | { kind: 'well'; id: string } | { kind: 'file'; name: string; page: number | null; curve: string | null; header: boolean };
export function parseRef(raw: string): Ref {
  const s = raw.normalize('NFC').trim().replace(/^\[?source:?\s*/i, '').replace(/\]$/, '');
  let m = /^(?:usgs|earthquake|event)[\s:]+([a-z0-9]{4,40})$/i.exec(s);
  if (m) return { kind: 'earthquake', id: m[1] };
  m = /^(?:well\s+)?(SWD[-\s]?\d+)$/i.exec(s);
  if (m) return { kind: 'well', id: m[1] };
  m = /^(.*?)[\s,;(#]+(?:pages?|pp?\.?)[\s=]*(\d+)(?:\s*[-–,&]\s*\d+)*\)?$/i.exec(s);
  if (m) return { kind: 'file', name: m[1].trim(), page: Number(m[2]), curve: null, header: false };
  m = /^(.*?)[\s,;(]+curve\s+([^\s)]+)\)?$/i.exec(s);
  if (m) return { kind: 'file', name: m[1].trim(), page: null, curve: m[2], header: false };
  m = /^(.*?)[\s,;(]+(?:log\s+)?header\)?$/i.exec(s);
  if (m) return { kind: 'file', name: m[1].trim(), page: null, curve: null, header: true };
  return { kind: 'file', name: s, page: null, curve: null, header: false };
}
const same = (a: string, b: string) => a.normalize('NFC').trim().toLowerCase() === b.normalize('NFC').trim().toLowerCase();
const web = (u: string | null | undefined) => (u && /^https:\/\//i.test(u) ? u : null);
const onPage = (u: string | null, page: number | null) => (u && page && /\.pdf$/i.test(u) ? `${u}#page=${page}` : u);
const say: Record<string, string> = { max_pressure_psi: 'maximum injection pressure', injection_top_ft: 'top of interval', injection_bottom_ft: 'bottom of interval', max_bbl_per_day: 'maximum daily volume', permit_number: 'permit number', permit_date: 'permit date', test_date: 'test date' };

/** How this page's facts compare with the regulator's own data. */
function checks(d: DocumentRecord, page: number): string[] {
  const here = d.facts.filter((f) => f.box.page === page), ok = here.filter((f) => f.status === 'verified');
  return [
    ...(ok.length ? [`The regulator's data agrees: ${ok.map((f) => `${say[f.name]} ${f.value}${f.unit ? ` ${f.unit}` : ''}`).join(', ')}.`] : []),
    ...here.filter((f) => f.status === 'mismatch').map((f) => `The regulator's data differs: ${say[f.name]} is ${f.value} here and ${f.regulator} there.`),
  ];
}

export class Sources {
  private lists: Promise<{ permits: DocumentRecord[]; files: Awaited<ReturnType<Library['list']>> }> | null = null;
  private evidence = new Map<string, Promise<Resolved[]>>();
  constructor(readonly ports: Ports) {}
  private all = () => (this.lists ??= Promise.all([this.ports.permits.list(), this.ports.library.list()]).then(([permits, files]) => ({ permits, files })));

  async find(raw: string): Promise<Found> {
    const ref = parseRef(raw);
    if (ref.kind === 'earthquake') {
      const q = await this.ports.earthquake(ref.id);
      if (!q) return { gone: `no earthquake ${ref.id} in the saved USGS copy` };
      const label = q.magnitude === null ? q.id : `M${q.magnitude.toFixed(1)}`;
      return { ok: { key: `q:${q.id}`, name: `USGS earthquake ${q.id}`, url: web(q.url), private: false, names: [], pieces: [{ page: null, where: 'USGS catalog', notes: q.review_status === 'automatic' ? ['Not yet reviewed by a seismologist.'] : [], place: { kind: 'earthquake', label, lon: q.longitude, lat: q.latitude, magnitude: q.magnitude, at: quakeLocation(q) ?? undefined },
        text: `${label} ${q.place}, ${q.occurred_at?.replace('T', ' ').replace(/(\.\d+)?Z$/, '') ?? 'time unknown'} UTC, ${depthText(q.depth_km, q.depth_set)}${q.felt_reports ? `, ${q.felt_reports} felt ${q.felt_reports === 1 ? 'report' : 'reports'}` : ''}, at ${q.latitude}, ${q.longitude}.` }] } };
    }
    if (ref.kind === 'well') {
      const w = await this.ports.well(ref.id);
      if (!w) return { gone: `no well ${ref.id}` };
      return { ok: { key: `w:${w.well_id}`, name: `Well ${w.well_id}`, url: null, private: false, names: [w.well_id], well: w, pieces: [{ page: null, where: 'the operator\'s well records', place: { kind: 'well', label: w.well_id, lon: w.longitude, lat: w.latitude, at: wellLocation(w) },
        notes: ['The operator is fictional. The location and permit limits are the regulator\'s; the injection rate, pressure and history are synthetic.'],
        text: `${w.well_id}, API ${w.rrc.api_no}, ${w.status.replace('_', ' ')}. Injecting ${w.injection_rate_bbl_per_day} bbl/day of ${w.permitted_bbl_per_day} permitted, at ${w.wellhead_pressure_psi} psi${w.max_injection_pressure_psi ? ` of ${w.max_injection_pressure_psi} allowed` : ''}. Injection zone ${w.injection_zone_ft.top ?? '?'} to ${w.injection_zone_ft.bottom ?? '?'} ft. At ${w.latitude}, ${w.longitude}.` }] } };
    }
    const { permits, files } = await this.all();
    const hits = [...permits.map((p) => ({ p, f: null, id: p.doc_id, name: p.source_name, sha: p.sha256, mine: p.access?.scope === 'private' })), ...files.map((f) => ({ p: null, f, id: f.doc_id, name: f.source_name, sha: f.sha256, mine: f.access.scope === 'private' }))]
      .filter((x) => x.id === ref.name || same(x.name, ref.name) || same(x.name.replace(/\.(pdf|las)$/i, ''), ref.name));
    if (!hits.length) return { gone: `no file called "${ref.name}" that you can see` };
    if (new Set(hits.map((h) => h.sha)).size > 1) return { gone: `more than one file is called "${ref.name}"; use its doc_id` };
    const hit = hits.sort((a, b) => Number(a.mine) - Number(b.mine))[0]; // the shared copy when there is one: it isn't private
    const base = { name: hit.name, private: hit.mine };

    if (hit.p) {
      const d = hit.p, [r, figs] = await Promise.all([this.ports.permits.reading(d.doc_id), this.ports.permits.figures(d.doc_id)]), on = (p: { page: number }) => ref.page === null || p.page === ref.page;
      const place: Spot | null = d.location && d.well_id ? { kind: 'well', label: d.well_id, lon: d.location.coordinates[0], lat: d.location.coordinates[1] } : null;
      const piece = (p: { page: number; text: string }, printed?: string): Piece => ({ page: p.page, where: `page ${p.page}`, text: p.text, place, notes: checks(d, p.page), ...(printed ? { printed } : {}) });
      const pieces = [...(r ? toPassages(r, d).filter(on).map((p) => piece(p)) : []), ...(figs ?? []).filter(on).flatMap((f) => figurePassages([f], d).map((p) => piece(p, f.text)))];
      if (!pieces.length) return { gone: `"${d.source_name}" has no text on page ${ref.page ?? 1}` };
      return { ok: { ...base, key: `d:${d.doc_id}:${ref.page ?? ''}`, url: onPage(web(d.source_url), ref.page), names: d.well_id ? [d.well_id] : [], permit: d, pieces } };
    }
    const d = hit.f!;
    if (!this.evidence.has(d.doc_id)) this.evidence.set(d.doc_id, this.ports.library.evidence(d.doc_id));
    const items = (await this.evidence.get(d.doc_id)!).filter((e) => (ref.page !== null ? 'page' in e.locator && e.locator.page === ref.page : ref.curve ? 'curve' in e.locator && same(e.locator.curve, ref.curve) : ref.header ? e.type === 'log-header' : true));
    if (!items.length) return { gone: `"${d.source_name}" has nothing at ${ref.page !== null ? `page ${ref.page}` : ref.curve ? `curve ${ref.curve}` : 'its header'}` };
    const pieces = items.map((e): Piece => {
      const at = e.locator, name = e.entities.length === 1 ? e.entities[0].name : null;
      return { page: 'page' in at ? at.page : null, where: 'page' in at ? `page ${at.page}` : 'curve' in at ? `curve ${at.curve}, ${at.top} to ${at.bottom} ${at.unit}` : e.type === 'log-header' ? 'log header' : `line ${at.line}`, text: e.text,
        notes: e.gaps.map((g) => `${{ Spatial: 'Location', Vertical: 'Depth reference', Temporal: 'Date', Measured: 'What the curve measures', Citable: 'Source', Governed: 'Access' }[g.interface]} not established: ${g.reason}.`),
        place: e.spatial && name ? { kind: 'well', label: name, lon: e.spatial.wgs84[0], lat: e.spatial.wgs84[1], at: placed(e.entities[0].key, name, e.spatial) } : null };
    });
    return { ok: { ...base, key: `d:${d.doc_id}:${ref.page ?? ref.curve?.toUpperCase() ?? (ref.header ? 'header' : '')}`, url: onPage(web(d.source_url), ref.page), names: d.entities.map((e) => e.name), pieces, ...(ref.curve ? { log: { doc_id: d.doc_id, curve: ref.curve } } : {}) } };
  }
  log = (id: string) => this.ports.library.reading(id) as Promise<LasReading | null>;
}

const words = (s: string) => new Set(s.toLowerCase().match(/[a-z]{3,}|\d[\d,.]*\d|\d/g) ?? []);
/** The passage that shares most with what is being said. */
export function closest(pieces: Piece[], said: string): Piece {
  const want = words(said);
  return pieces.map((p) => ({ p, n: [...words(p.text)].filter((w) => want.has(w)).reduce((s, w) => s + (/\d/.test(w) ? 3 : 1), 0) })).sort((a, b) => b.n - a.n)[0].p;
}
export const numbers = (s: string) => [...s.matchAll(/\d+(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g)].map((m) => ({ raw: m[0], value: Number(m[0].replace(/,/g, '')), places: m[0].split('.')[1]?.length ?? 0 }));
const rounds = (have: number, n: { value: number; places: number }) => Math.abs(have - n.value) < 0.5 * 10 ** -n.places + 1e-9;
/** Distances in a statement that the cited positions bear out: "10.4 km", between a cited earthquake and a well it names. */
export function distances(said: string, spots: Spot[]): string[] {
  const quakes = spots.filter((s) => s.kind === 'earthquake'), wells = spots.filter((s) => s.kind === 'well');
  const real = quakes.flatMap((q) => wells.map((w) => haversineKm(q.lat, q.lon, w.lat, w.lon)));
  return [...new Set([...said.matchAll(/(\d+(?:\.\d+)?)\s*(?:km|kilomet(?:er|re)s?)\b/gi)].filter((m) => real.some((d) => rounds(d, numbers(m[1])[0]))).map((m) => m[1]))];
}
const valuesIn = (texts: string[]) => texts.flatMap(numbers).map((n) => n.value);
const has = (have: number[], n: { value: number; places: number }) => have.some((h) => (n.places ? rounds(h, n) : h === n.value));
/** Numbers a statement gives that none of its sources has, allowing for rounding. Names with digits don't count, and nor does what a model said about a picture: see `onlyAi`. */
export function strangers(said: string, cited: Cited[]): string[] {
  let s = said.normalize('NFC').replace(/(\d{1,2}:\d{2}:\d{2})\.\d+/g, '$1'); // sources give times to the second
  for (const n of cited.flatMap((c) => [...c.names, c.name])) s = s.replace(new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[\s-]+/g, '[\\s-]*'), 'gi'), ' ');
  s = s.replace(/\b(?!M\d)[A-Z][A-Za-z]*-?\d+[A-Za-z]*\b/g, ' ');
  const have = valuesIn(cited.flatMap((c) => [...c.pieces.flatMap((p) => [ownWords(p.text), p.printed ?? '']), ...(c.permit?.facts ?? []).filter((f) => c.pieces.some((p) => p.page === f.box.page)).map((f) => String(f.value))]));
  return [...new Set(numbers(s).filter((n) => !has(have, n)).map((n) => n.raw))];
}
/** Of those, the ones an AI's description of a cited picture does have. A model may have made them up. */
export function onlyAi(odd: string[], cited: Cited[]): string[] {
  const have = valuesIn(cited.flatMap((c) => c.pieces.map((p) => aiWords(p.text))));
  return odd.filter((raw) => has(have, numbers(raw)[0]));
}
