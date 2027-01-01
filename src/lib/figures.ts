/**
 * Figures: a document's pictures as data (plan: docs/plan-figures-and-well-logs.md, F1 and F2).
 *
 * - F1, detect: the reader (Document Intelligence, output=figures) finds figures and their boxes.
 *   A page it misses (a scanned log strip read as text, or as nothing) is caught by a fallback:
 *   an oversized page, or one of short scattered lines, with little paragraph text.
 * - F2, describe: one vision call per figure names its kind, describes it, and reads labelled
 *   values and, for well logs, formation tops. A value counts as confirmed only when the reader's
 *   own text inside the figure's box has it too; otherwise it is kept, marked unconfirmed.
 *
 * The rules from the text work hold: boxes come from the reader, never from a model; a value is
 * checked where there is a reference and never quietly trusted.
 *
 * Pure: no I/O. The calls and storage are in azure-ai.ts, doc-store.ts and ingest.ts.
 */

import { AnalyzeResult, Box, boxOf, CorpusWell, Form, mentionedWells, Passage } from './documents';
import type { FormationTop } from './ontology';

export const FIGURE_KINDS = ['well_log', 'map', 'chart', 'diagram', 'table_image', 'signature_stamp', 'photo', 'other'] as const;
export type FigureKind = (typeof FIGURE_KINDS)[number];

export interface FigureLabel { name: string; value: string; confirmed: boolean }
export interface FigureTop { name: string; md_ft: number; subsea_ft: number | null; confirmed: boolean }

export interface FigureRecord {
  /** The reader's id ("46.1"), or "p46" for a page the fallback found. */
  id: string;
  page: number;
  box: Box;
  caption: string | null;
  /** The reader's text inside the box (lines whose centre is in it). */
  text: string;
  found_by: 'reader' | 'page_fallback';
  /** Blob path of the crop, or null when there is none (a fallback page: the reader crops only its own figures). */
  image: string | null;
  kind: FigureKind | 'unclassified';
  description?: string;
  labels?: FigureLabel[];
  tops?: FigureTop[];
  described?: { model: string; at: string; with_image: boolean };
}

const MAX_TEXT = 4000;
const LETTER_AREA = 8.5 * 11;

type Page = AnalyzeResult['pages'][number];
const lineBox = (p: Page, polygon: number[]) => boxOf([{ pageNumber: p.pageNumber, polygon }])!;
const area = (b: Box) => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);
const inside = (b: Box, x: number, y: number) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1;

/** The reader's lines whose centre falls inside a box, top to bottom. */
export function textInBox(r: AnalyzeResult, box: Box): string {
  const p = r.pages.find((q) => q.pageNumber === box.page);
  if (!p) return '';
  const out: string[] = [];
  for (const l of p.lines ?? []) {
    const b = lineBox(p, l.polygon);
    if (inside(box, (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2)) out.push(l.content);
  }
  return out.join('\n').slice(0, MAX_TEXT);
}

/** Paragraph text on a page, without headers, footers and page numbers. */
function paragraphChars(r: AnalyzeResult, page: number): number {
  return (r.paragraphs ?? [])
    .filter((q) => q.boundingRegions?.[0]?.pageNumber === page && !['pageHeader', 'pageFooter', 'pageNumber'].includes(q.role ?? ''))
    .reduce((s, q) => s + q.content.length, 0);
}

/**
 * Does a page the reader found no figure on look like one picture? Scanned log strips are
 * oversized, or read as many short scattered lines (depth numbers, curve labels), with little
 * paragraph text. A page that is mostly a table is not a figure.
 */
export function pageLooksLikeFigure(r: AnalyzeResult, p: Page): boolean {
  const pageBox: Box = { page: p.pageNumber, x0: 0, y0: 0, x1: p.width, y1: p.height };
  const tableArea = (r.tables ?? []).map((t) => boxOf(t.boundingRegions, p.pageNumber)).filter((b): b is Box => !!b).reduce((s, b) => s + area(b), 0);
  if (tableArea > 0.3 * area(pageBox)) return false;
  const lines = p.lines ?? [];
  const oversized = p.unit === 'inch' && area(pageBox) > 2 * LETTER_AREA;
  const meanLen = lines.length ? lines.reduce((s, l) => s + l.content.length, 0) / lines.length : 0;
  const scattered = lines.length >= 8 && meanLen < 15;
  return paragraphChars(r, p.pageNumber) < 600 && (oversized || scattered);
}

/**
 * Every figure in a reading: the reader's own, then whole pages the fallback adds where the reader's
 * figures cover under 30% of the page and the page looks like a picture.
 */
export function figureCandidates(r: AnalyzeResult): FigureRecord[] {
  const out: FigureRecord[] = [];
  for (const f of r.figures ?? []) {
    const box = boxOf(f.boundingRegions);
    if (!box) continue;
    out.push({ id: f.id, page: box.page, box, caption: f.caption?.content.trim() || null, text: textInBox(r, box), found_by: 'reader', image: null, kind: 'unclassified' });
  }
  for (const p of r.pages) {
    const pageBox: Box = { page: p.pageNumber, x0: 0, y0: 0, x1: p.width, y1: p.height };
    const covered = out.filter((f) => f.page === p.pageNumber).reduce((s, f) => s + area(f.box), 0);
    if (covered >= 0.3 * area(pageBox) || !pageLooksLikeFigure(r, p)) continue;
    out.push({ id: `p${p.pageNumber}`, page: p.pageNumber, box: pageBox, caption: null, text: textInBox(r, pageBox), found_by: 'page_fallback', image: null, kind: 'unclassified' });
  }
  return out.sort((a, b) => a.page - b.page || a.box.y0 - b.box.y0);
}

/** A figure id as a blob or search-key name: letters, digits, - _ and =. */
export const figureKey = (id: string) => id.replace(/[^A-Za-z0-9_=-]/g, '-');

// ---------- the vision call: prompt and answer ----------

export const DESCRIBE_SYSTEM = [
  'You classify and describe one figure from an oil and gas regulatory document (a Texas Railroad Commission permit file).',
  'Answer with one JSON object and nothing else:',
  `{"kind": one of ${FIGURE_KINDS.map((k) => `"${k}"`).join(', ')},`,
  ' "description": two to four sentences: what the figure shows (for a log, its tracks and depth range; for a map, the area and what is marked) and what a reviewer would check,',
  ' "labels": [{"name": "...", "value": "..."}] for values printed on the figure (scale ranges, radii, dates, well or lease names), at most 20,',
  ' "tops": [{"name": "Woodford", "md_ft": 13759, "subsea_ft": -10435}] only for a well log: the formation tops marked on it, measured depth in feet as printed, subsea_ft relative to sea level (negative below it) or null if not printed}.',
  'Report only what is printed. Leave out any value you cannot read clearly; never estimate one.',
  'The reader\'s OCR text from inside the figure is given; use it to read printed values exactly.',
].join('\n');

/** The chat messages for one figure. `image` is a data: URL, or null to describe from the text alone. */
export function describeMessages(f: FigureRecord, image: string | null) {
  const intro = `Page ${f.page}${f.caption ? `. Caption: ${f.caption}` : ''}.\nOCR text inside the figure:\n${f.text || '(none)'}`;
  const content: Array<Record<string, unknown>> = [{ type: 'text', text: intro }];
  if (image) content.push({ type: 'image_url', image_url: { url: image, detail: 'high' } });
  return [{ role: 'system', content: DESCRIBE_SYSTEM }, { role: 'user', content }];
}

export interface Description { kind: FigureKind; description: string; labels: Array<{ name: string; value: string }>; tops: Array<{ name: string; md_ft: number; subsea_ft: number | null }> }

/** The model's answer, checked for shape. Anything malformed is dropped, never repaired by guessing. */
export function parseDescription(raw: string): Description {
  let j: Record<string, unknown> = {};
  try { j = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { /* an empty description below */ }
  const kind = (FIGURE_KINDS as readonly string[]).includes(String(j.kind)) ? (j.kind as FigureKind) : 'other';
  const str = (v: unknown, max: number) => (typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\s+/g, ' ').trim().slice(0, max) : '');
  const labels = (Array.isArray(j.labels) ? j.labels : [])
    .map((l) => ({ name: str((l as Record<string, unknown>)?.name, 80), value: str((l as Record<string, unknown>)?.value, 120) }))
    .filter((l) => l.name && l.value).slice(0, 20);
  const num = (v: unknown) => { const x = typeof v === 'number' ? v : Number(String(v ?? '').replace(/[,\s]/g, '')); return Number.isFinite(x) ? x : null; };
  const tops = kind !== 'well_log' ? [] : (Array.isArray(j.tops) ? j.tops : [])
    .map((t) => { const o = t as Record<string, unknown>; return { name: str(o?.name, 60), md_ft: num(o?.md_ft), subsea_ft: o?.subsea_ft == null || o?.subsea_ft === '' ? null : num(o.subsea_ft) }; })
    .filter((t): t is { name: string; md_ft: number; subsea_ft: number | null } => !!t.name && t.md_ft !== null && t.md_ft > 0 && t.md_ft < 40000)
    .slice(0, 30);
  return { kind, description: str(j.description, 800), labels, tops };
}

const squash = (s: string) => s.toLowerCase().replace(/[,\s]/g, '');

/**
 * Is a value the model read also in the reader's text? Every number in it must appear there
 * (commas and spaces ignored); a value without numbers must appear whole.
 */
export function confirmedBy(value: string | number, text: string): boolean {
  const t = squash(text);
  const nums = String(value).match(/\d[\d,]*(?:\.\d+)?/g);
  if (nums) return nums.every((x) => t.includes(squash(x)));
  const v = squash(String(value));
  return v.length >= 3 && t.includes(v);
}

/**
 * Subsea depths with their sign. A log often prints them unsigned. The kelly-bushing elevation is
 * measured depth plus subsea depth, the same for every top, so whichever sign makes it constant
 * across the tops (within 5 ft) is the right one. With fewer than two tops, or no clear answer,
 * the values are left as given.
 */
export function signSubsea<T extends { md_ft: number; subsea_ft: number | null }>(tops: T[]): T[] {
  const s = tops.filter((t) => t.subsea_ft !== null && t.subsea_ft > 0);
  if (s.length < 2 || s.length !== tops.filter((t) => t.subsea_ft !== null).length) return tops;
  const spread = (v: number[]) => Math.max(...v) - Math.min(...v);
  const below = spread(s.map((t) => t.md_ft - t.subsea_ft!)); // elevation if the formations are below sea level
  const above = spread(s.map((t) => t.md_ft + t.subsea_ft!));
  if (!(below <= 5 && above > 5)) return tops;
  return tops.map((t) => (t.subsea_ft !== null && t.subsea_ft > 0 ? { ...t, subsea_ft: -t.subsea_ft } : t));
}

/** A figure with its description applied and each value checked against the text inside it. */
export function applyDescription(f: FigureRecord, d: Description, meta: { model: string; at: string; with_image: boolean }): FigureRecord {
  return {
    ...f,
    kind: d.kind,
    description: d.description,
    labels: d.labels.map((l) => ({ ...l, confirmed: confirmedBy(l.value, f.text) })),
    tops: signSubsea(d.tops).map((t) => ({ ...t, confirmed: confirmedBy(t.md_ft, f.text) })),
    described: meta,
  };
}

// ---------- what a described figure gives the rest of the system ----------

/** What a model wrote goes on a line of its own, marked, so nobody takes it for the document's words. */
export const SEEN = 'Seen in the picture (described by AI): ', READ_OFF = '(read by AI): ';
const BY_AI = /\((?:described|read) by AI\): /;
const pick = (text: string, ai: boolean) => text.split('\n').filter((l) => BY_AI.test(l) === ai).join('\n');
/** The two parts of a text that may hold both: what the document has, and what a model said about its picture. */
export const ownWords = (text: string) => pick(text, false), aiWords = (text: string) => pick(text, true);

const KIND_WORDS: Record<FigureKind, string> = {
  well_log: 'Well log', map: 'Map', chart: 'Chart', diagram: 'Diagram', table_image: 'Table (image)', signature_stamp: 'Signature or stamp', photo: 'Photo', other: 'Figure',
};
const ft = (v: number) => v.toLocaleString('en-US');
const mark = (confirmed: boolean) => (confirmed ? '' : ' (unconfirmed)');

/** Searchable passages: one per described figure, cited by the figure's box. Stamps are left out. */
export function figurePassages(figs: ReadonlyArray<FigureRecord>, meta: { doc_id: string; well_id: string | null; form: Form; source_name: string }, known: ReadonlyArray<CorpusWell> = []): Passage[] {
  const out: Passage[] = [];
  const perPage = new Map<number, number>();
  for (const f of figs) {
    if (!f.description || f.kind === 'unclassified' || f.kind === 'signature_stamp') continue;
    const n = (perPage.get(f.page) ?? 0) + 1;
    perPage.set(f.page, n);
    const lines = [`${KIND_WORDS[f.kind]} on page ${f.page}${f.caption ? `: ${f.caption}` : ''}.`, `${SEEN}${f.description}`];
    if (f.tops?.length) lines.push(`Formation tops ${READ_OFF}${f.tops.map((t) => `${t.name} ${ft(t.md_ft)} ft MD${t.subsea_ft !== null ? ` (${ft(t.subsea_ft)} ft subsea)` : ''}${mark(t.confirmed)}`).join('; ')}.`);
    if (f.labels?.length) lines.push(`Labels ${READ_OFF}${f.labels.map((l) => `${l.name}: ${l.value}${mark(l.confirmed)}`).join('; ')}.`);
    const text = lines.join('\n');
    const wells = [...new Set([...(meta.well_id ? [meta.well_id] : []), ...mentionedWells(`${text}\n${f.text}`, known).map((m) => m.well.well_id)])];
    out.push({ id: `${meta.doc_id}-p${f.page}-f${n}`, doc_id: meta.doc_id, page: f.page, n, kind: 'figure', section: `Figure ${f.id}${f.caption ? `: ${f.caption.slice(0, 80)}` : ''}`, text, box: f.box, well_id: meta.well_id, wells, form: meta.form, source_name: meta.source_name });
  }
  return out;
}

/** The document's formation tops, from its described well logs. */
export function documentTops(figs: ReadonlyArray<FigureRecord>, meta: { doc_id: string; well_id: string | null }): FormationTop[] {
  return figs.flatMap((f) => (f.kind === 'well_log' ? f.tops ?? [] : []).map((t) => ({
    entity_id: meta.well_id, name: t.name, md_ft: t.md_ft, subsea_ft: t.subsea_ft,
    source: { doc_id: meta.doc_id, page: f.page, box: f.box, figure_id: f.id, method: 'vision' as const, confirmed: t.confirmed },
  }))).sort((a, b) => a.md_ft - b.md_ft);
}

/**
 * Which formation a depth lies in, from a log's tops: the deepest top at or above it, and the next
 * one down (where that formation ends, if the log shows it). Null above the first top.
 */
export function formationAt(tops: ReadonlyArray<Pick<FormationTop, 'name' | 'md_ft' | 'source'>>, depthFt: number): { formation: string; top_ft: number; base_ft: number | null; confirmed: boolean } | null {
  const sorted = [...tops].sort((a, b) => a.md_ft - b.md_ft);
  let i = -1;
  sorted.forEach((t, k) => { if (t.md_ft <= depthFt) i = k; });
  if (i < 0) return null;
  return { formation: sorted[i].name, top_ft: sorted[i].md_ft, base_ft: sorted[i + 1]?.md_ft ?? null, confirmed: sorted[i].source.confirmed };
}
