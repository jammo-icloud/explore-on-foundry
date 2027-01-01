/**
 * Import one Texas permit or record (importer.ts decides which files come here):  identify it, check its facts, and index its passages.
 *
 * Runs in the queue worker (src/functions/documents.ts), one document per message, so a long well
 * record never has to finish inside a tool call. Re-importing the same file (same sha256) replaces
 * its record and passages rather than duplicating them.
 *
 * Figures (figures.ts): the import keeps the reader's raw output and each figure's crop, and lists
 * the figures unclassified. describeFigures is a second queue message, so a slow vision pass never
 * holds up an import, and it re-runs from the saved reading without paying for another read.
 */

import { createHash } from 'node:crypto';
import { erase, erasedMeanwhile, type Place } from '../core/erase';
import { DELETED, docId as idFor, Refused } from '../core/ingest';
import { inStore } from '../core/access';
import type { Access } from '../core/types';
import truthFile from '../../corpus/truth.json';
import { chatJson, figureImage, LAYOUT_API } from './azure-ai';
import { type AnalyzeResult, DocumentRecord, extractFacts, identifyForm, identifyWell, mentionedWells, PermitTruth, toPassages } from './documents';
import { applyDescription, describeMessages, documentTops, figureCandidates, figureKey, FigureRecord, figurePassages, parseDescription } from './figures';
import type { PermitStore } from './permit-store';
import { shrinkPng } from './png';
import { BASE } from './wells';

/** Raise the number when forms, facts or figure passages are made differently: a permit imported again is then worked out again, from its saved reading. */
export const PERMIT_READER = `prebuilt-layout ${LAYOUT_API}, forms 3`;

interface TruthWell { well_id: string; api_no: string; uic_no: string; permit: PermitTruth | null }
const corpus = (truthFile as { wells: TruthWell[] }).wells;

/** Every demo well can be identified, not only the 20 in the truth file; the truth file adds checks. */
const known = BASE.map((w) => ({ well_id: w.well_id, api_no: w.rrc.api_no, uic_no: w.rrc.uic_number }));

const readText = (r: AnalyzeResult, pages = Infinity) => r.pages.slice(0, pages).flatMap((p) => (p.lines ?? []).map((l) => l.content)).join('\n');

/** A form this reader knows, or a page about one of the operator's wells. */
export function isPermit(r: AnalyzeResult): boolean {
  const form = identifyForm(readText(r, 2));
  return form !== 'unknown' || identifyWell(readText(r), known, form) !== null;
}

/** `from`: the private copy being shared, whose figures come along. `resultId`: where Document Intelligence keeps this reading's figure crops for 24 hours. */
export async function importPermit(permits: PermitStore, f: { name: string; bytes: Buffer; access: Access; source_url: string | null }, read: { result: AnalyzeResult; resultId: string }, log: (m: string) => void = () => {}, from?: string): Promise<DocumentRecord> {
  const { name, bytes: pdf, source_url: sourceUrl } = f, { result: reading, resultId } = read;
  const access: Access = { ...f.access, country: 'US' }; // every form this knows is a Texas regulator's
  const sha256 = createHash('sha256').update(pdf).digest('hex');
  const docId = idFor(sha256, access);
  await permits.saveReading(docId, reading);
  const firstPages = readText(reading, 2), allText = readText(reading);
  const form = identifyForm(firstPages);
  const well = identifyWell(allText, known, form);
  const mentioned = mentionedWells(allText, known).map((m) => m.well.well_id);
  const truth = corpus.find((w) => w.well_id === well?.well_id)?.permit ?? null;
  const base = well ? BASE.find((b) => b.well_id === well.well_id) : undefined;
  const facts = extractFacts(reading, form, truth);
  const passages = toPassages(reading, { doc_id: docId, well_id: well?.well_id ?? null, form, source_name: name }, known);
  const figures = from ? await copyFigures(permits, from, docId) : await keepFigures(permits, docId, resultId, figureCandidates(reading), log);
  // Figures described before keep their passages and tops when a document is shared.
  passages.push(...figurePassages(figures, { doc_id: docId, well_id: well?.well_id ?? null, form, source_name: name }, known));
  log(`${name}: ${reading.pages.length} pages, ${form}, ${well?.well_id ?? `no single well (${mentioned.length} named)`}, ${facts.length} facts, ${passages.length} passages, ${figures.length} figures; indexing`);

  await permits.unindex(docId);
  await permits.index(passages, access);

  const record: DocumentRecord = {
    doc_id: docId, sha256, source_name: name, source_url: sourceUrl, pages: reading.pages.length, form,
    well_id: well?.well_id ?? null, api_no: well?.api_no ?? null, uic_no: well?.uic_no ?? null,
    location: base ? { type: 'Point', coordinates: [base.longitude, base.latitude] } : null,
    wells_mentioned: mentioned,
    facts, passages: passages.length, imported_at: new Date().toISOString(), reader: PERMIT_READER,
    figures: figures.length, tops: documentTops(figures, { doc_id: docId, well_id: well?.well_id ?? null }),
    access,
  };
  await permits.save(record);
  await permits.file(name, docId, pdf);
  if (await erasedMeanwhile(permitFiles(permits), docId, passages.map((p) => p.id))) throw new Refused(DELETED);
  log(`${name}: imported as ${docId}`);
  return record;
}

async function copyFigures(permits: PermitStore, from: string, to: string): Promise<FigureRecord[]> {
  const figs = await permits.figures(from) ?? [];
  for (const f of figs) if (f.image) f.image = await permits.saveImage(to, figureKey(f.id), await permits.image(f.image));
  await permits.saveFigures(to, figs);
  return figs;
}

/** Store each reader figure's crop and the figure list. */
async function keepFigures(permits: PermitStore, docId: string, resultId: string, figs: FigureRecord[], log: (m: string) => void): Promise<FigureRecord[]> {
  for (const f of figs) {
    if (f.found_by !== 'reader' || !resultId) continue;
    try { f.image = await permits.saveImage(docId, figureKey(f.id), await figureImage(resultId, f.id)); } catch (err) { log(`figure ${f.id}: no crop (${(err as Error).message.slice(0, 120)})`); }
  }
  await permits.saveFigures(docId, figs);
  return figs;
}

/** Figures smaller than this (square inches) are logos and marks: not worth a vision call. */
const MIN_FIGURE_AREA = 1;
/** At most this many vision calls a document, so one long file can't run up the bill. */
export const MAX_DESCRIBE = 40;

/**
 * Describe a document's figures: one vision call each, values checked against the reader's text,
 * then figure passages indexed and formation tops added to the record. Only unclassified figures
 * are sent unless `force`; `only` limits it to some figure ids.
 */
export async function describeFigures(permits: PermitStore, docId: string, opts: { force?: boolean; only?: string[] } = {}, log: (m: string) => void = () => {}, ask: (messages: unknown[]) => Promise<{ text: string; model: string; tokens: number }> = chatJson): Promise<{ described: number; skipped: number; tokens: number }> {
  const record = await permits.get(docId);
  const figs = await permits.figures(docId);
  if (!record || !figs) { log(`${docId}: no record or figures; it may have been shared or deleted`); return { described: 0, skipped: 0, tokens: 0 }; }
  let described = 0, skipped = 0, tokens = 0;
  for (let i = 0; i < figs.length; i++) {
    const f = figs[i];
    if (opts.only && !opts.only.includes(f.id)) continue;
    if (f.kind !== 'unclassified' && !opts.force) continue;
    const area = (f.box.x1 - f.box.x0) * (f.box.y1 - f.box.y0);
    if (area < MIN_FIGURE_AREA) { figs[i] = { ...f, kind: 'other', described: { model: 'skipped: small', at: new Date().toISOString(), with_image: false } }; skipped++; continue; }
    if (described >= MAX_DESCRIBE) { skipped++; continue; }
    const crop = f.image ? await permits.image(f.image).catch(() => null) : null;
    const png = crop && crop.length > 3_000_000 ? shrinkPng(crop) : crop;
    const answer = await ask(describeMessages(f, png ? `data:image/png;base64,${png.toString('base64')}` : null));
    figs[i] = applyDescription(f, parseDescription(answer.text), { model: answer.model, at: new Date().toISOString(), with_image: !!png });
    described++; tokens += answer.tokens;
    log(`figure ${f.id} p${f.page}: ${figs[i].kind}, ${figs[i].labels?.length ?? 0} labels, ${figs[i].tops?.length ?? 0} tops, ${answer.tokens} tokens`);
  }
  const passages = figurePassages(figs, record, known);
  await permits.saveFigures(docId, figs);
  await permits.index(passages, record.access ?? inStore());
  // Deleted or shared while this ran: what was just saved must not outlive the file.
  if (!await permits.change(docId, (r) => ({ ...r, figures: figs.length, tops: documentTops(figs, r) }))) {
    await permitFiles(permits).wipe(docId, passages.map((p) => p.id));
    log(`${docId}: deleted meanwhile`); return { described, skipped, tokens };
  }
  log(`${docId}: ${described} figures described, ${skipped} skipped, ${passages.length} figure passages, ${tokens} tokens`);
  return { described, skipped, tokens };
}

export const permitFiles = (permits: PermitStore): Place => ({
  erasing: permits.erasing,
  /** Search first: the reading and the figures say which passages there are. */
  async wipe(id, also = []) {
    const [reading, figs] = await Promise.all([permits.reading(id), permits.figures(id)]), d = { doc_id: id, well_id: null, form: 'unknown' as const, source_name: '' };
    await permits.unindex(id, [...also, ...[...(reading ? toPassages(reading, d) : []), ...figurePassages(figs ?? [], d)].map((p) => p.id)]);
    await permits.remove(id);
  },
});
export const erasePermit = (permits: PermitStore, docId: string): Promise<void> => erase(permitFiles(permits), docId);
