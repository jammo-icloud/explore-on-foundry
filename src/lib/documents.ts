/**
 * The third ontology interface: documents, and what they say.
 *
 * - DocumentRecord: one imported file. The well and the form are identified from the content,
 *   as they would be for a customer's own files, not from a manifest.
 * - Passage: a citable piece of a document (page, box, section), the unit that search returns.
 * - Fact: a value read from a document (a permit's maximum pressure, say), with where it was
 *   found and whether the regulator's structured data agrees: verified, mismatch or unverified.
 *
 * Design rules from the GeoExplorer reading tests (results only; see docs/plan-and-log.md, Phase 7):
 * - Boxes come from the reader's own geometry (Document Intelligence), never from a model's guess.
 * - Chunks aim for about 900 characters, never cross a page or a heading, and split any block
 *   over 1,400. Page headers, footers and numbers are dropped. Tables are their own chunks.
 * - Section paths keep the last three heading levels; unnumbered headings nest under the last
 *   numbered one; a heading ending in a colon stays with the lines it introduces.
 * - Each chunk is embedded with a context prefix (well, form, file, section): it lifted vector
 *   top-5 from 60% to 80% in those tests.
 *
 * Pure: no I/O. Input is a Document Intelligence prebuilt-layout analyzeResult.
 */

import type { Access } from '../core/types';
import type { FormationTop, Lat, Lon } from './ontology';

export type Form = 'W-14' | 'H-5' | 'well-record' | 'seismicity' | 'unknown';

export interface Box { page: number; x0: number; y0: number; x1: number; y1: number } // inches, page origin top-left

export interface Fact {
  name: 'permit_number' | 'permit_date' | 'max_pressure_psi' | 'injection_top_ft' | 'injection_bottom_ft' | 'max_bbl_per_day' | 'test_date';
  value: string | number;
  unit: string | null;
  box: Box;
  quote: string;
  status: 'verified' | 'mismatch' | 'unverified';
  regulator: string | number | null;
}

export interface DocumentRecord {
  doc_id: string;            // first 16 hex of the file's sha256
  sha256: string;
  source_name: string;       // the file name as imported
  source_url?: string | null; // where it came from, when imported from SharePoint or OneDrive (a link back for citations)
  pages: number;
  form: Form;
  well_id: string | null;    // SWD-nnn, when an API number in the document matches a demo well
  api_no: string | null;
  uic_no: string | null;
  location: { type: 'Point'; coordinates: [Lon, Lat] } | null;
  /** Demo wells the document names (by API or UIC number). A regional document, such as a seismicity
   *  plan's well tables, names many and is about none: its well_id is null. */
  wells_mentioned: string[];
  facts: Fact[];
  passages: number;
  imported_at: string;
  reader: string;            // e.g. 'prebuilt-layout 2024-11-30'
  /** Figures found (the list is in blob storage: figures/<doc_id>/index.json). Absent on older imports. */
  figures?: number;
  /** Formation tops read from the document's well logs, each confirmed against the OCR text or not. */
  tops?: FormationTop[];
  /** Who may see it. Records from before owners existed have none and are the store's. */
  access?: Access;
}

export interface Passage {
  id: string;                // `${doc_id}-p${page}-c${n}` (search keys allow letters, digits, - _ =)
  doc_id: string;
  page: number;
  n: number;
  kind: 'text' | 'table' | 'figure';
  section: string;
  text: string;
  box: Box;
  well_id: string | null;
  /** Demo wells this passage names, plus the document's own well. */
  wells: string[];
  form: Form;
  source_name: string;
}

// ---------- the reader's output (the parts we use) ----------
export interface Region { pageNumber: number; polygon: number[] }
interface Span { offset: number; length: number }
export interface AnalyzeResult {
  content: string;
  pages: Array<{ pageNumber: number; width: number; height: number; unit: string; lines?: Array<{ content: string; polygon: number[] }>; selectionMarks?: Array<{ state: 'selected' | 'unselected'; polygon: number[]; confidence?: number }> }>;
  paragraphs?: Array<{ role?: string; content: string; boundingRegions?: Region[]; spans?: Span[] }>;
  /** Present when the analyze request asked for output=figures (the crops are fetched separately). */
  figures?: Array<{ id: string; boundingRegions?: Region[]; spans?: Span[]; elements?: string[]; caption?: { content: string; boundingRegions?: Region[] } }>;
  tables?: Array<{ caption?: { content: string }; rowCount: number; columnCount: number; cells: Array<{ rowIndex: number; columnIndex: number; content: string; boundingRegions?: Region[] }>; boundingRegions?: Region[]; spans?: Span[] }>;
}

const TARGET = 900;
const MAX_BLOCK = 1400;
const MIN_CHUNK = 25;
const DROP_ROLES = new Set(['pageHeader', 'pageFooter', 'pageNumber']);

export function boxOf(regions: Region[] | undefined, page?: number): Box | null {
  const rs = (regions ?? []).filter((r) => page === undefined || r.pageNumber === page);
  if (!rs.length) return null;
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const r of rs) for (let i = 0; i < r.polygon.length; i += 2) {
    x0 = Math.min(x0, r.polygon[i]); x1 = Math.max(x1, r.polygon[i]);
    y0 = Math.min(y0, r.polygon[i + 1]); y1 = Math.max(y1, r.polygon[i + 1]);
  }
  const k = (v: number) => Math.round(v * 1000) / 1000;
  return { page: rs[0].pageNumber, x0: k(x0), y0: k(y0), x1: k(x1), y1: k(y1) };
}

function union(a: Box | null, b: Box | null): Box | null {
  if (!a) return b; if (!b) return a;
  return { page: a.page, x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
}

/** Split text over MAX_BLOCK into pieces near TARGET, at sentence or line ends where possible. */
function split(text: string): string[] {
  if (text.length <= MAX_BLOCK) return [text];
  const out: string[] = [];
  let rest = text;
  while (rest.length > MAX_BLOCK) {
    const window = rest.slice(0, MAX_BLOCK);
    const cut = Math.max(window.lastIndexOf('. ', TARGET + 200), window.lastIndexOf('\n', TARGET + 200));
    const at = cut > TARGET / 2 ? cut + 1 : TARGET;
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/** A heading's level: "3.2.1 Casing" is 3; unnumbered nests one below the last numbered heading. */
function headingLevel(text: string, lastNumbered: number): { level: number; numbered: boolean } {
  const m = /^(\d+(?:\.\d+)*)[.)]?\s+\S/.exec(text);
  if (m) return { level: m[1].split('.').length, numbered: true };
  return { level: lastNumbered + 1, numbered: false };
}

/**
 * Turn a reading into passages. Identification and facts are separate (identify, extractFacts),
 * so the passages can carry the well and form once those are known.
 */
export function toPassages(r: AnalyzeResult, meta: { doc_id: string; well_id: string | null; form: Form; source_name: string }, known: ReadonlyArray<CorpusWell> = []): Passage[] {
  const tableSpans = (r.tables ?? []).flatMap((t) => t.spans ?? []);
  const inTable = (spans?: Span[]) => (spans ?? []).some((s) => tableSpans.some((t) => s.offset >= t.offset && s.offset < t.offset + t.length));
  const out: Passage[] = [];
  const perPage = new Map<number, number>();
  const push = (page: number, kind: Passage['kind'], section: string, text: string, box: Box | null) => {
    for (const piece of split(text.trim())) {
      if (piece.length < MIN_CHUNK || !box) continue;
      const n = (perPage.get(page) ?? 0) + 1;
      perPage.set(page, n);
      const wells = [...new Set([...(meta.well_id ? [meta.well_id] : []), ...mentionedWells(piece, known).map((m) => m.well.well_id)])];
      out.push({ id: `${meta.doc_id}-p${page}-c${n}`, doc_id: meta.doc_id, page, n, kind, section, text: piece, box, well_id: meta.well_id, wells, form: meta.form, source_name: meta.source_name });
    }
  };

  // Text: paragraphs in reading order, grouped until TARGET, flushed at a page change or a heading.
  const path: string[] = [];
  let title = '';            // the document title leads every section path
  let lastNumbered = 0;
  let buf = '', bufBox: Box | null = null, bufPage = 0;
  const section = () => [title, ...path.filter(Boolean).slice(-2)].filter(Boolean).join(' > ');
  const flush = () => { if (buf) push(bufPage, 'text', section(), buf, bufBox); buf = ''; bufBox = null; };
  for (const p of r.paragraphs ?? []) {
    if (p.role && DROP_ROLES.has(p.role)) continue;
    if (inTable(p.spans)) continue;
    const page = p.boundingRegions?.[0]?.pageNumber ?? bufPage;
    const text = p.content.trim();
    if (!text) continue;
    if (p.role === 'title' && !title) { flush(); title = text.slice(0, 120); bufPage = page; continue; }
    if ((p.role === 'title' || p.role === 'sectionHeading') && !text.endsWith(':')) {
      flush();
      const { level, numbered } = headingLevel(text, lastNumbered);
      if (numbered) lastNumbered = level;
      path.length = Math.max(0, level - 1);
      path[level - 1] = text.slice(0, 120);
      bufPage = page;
      continue;
    }
    if (page !== bufPage || buf.length + text.length > TARGET) flush();
    bufPage = page;
    buf = buf ? `${buf}\n${text}` : text;
    bufBox = union(bufBox, boxOf(p.boundingRegions, page));
  }
  flush();

  // Tables: their own passages, a row per line, split by rows when long.
  for (const t of r.tables ?? []) {
    const page = t.boundingRegions?.[0]?.pageNumber ?? 1;
    const rows: string[] = [];
    for (let i = 0; i < t.rowCount; i++) rows.push(t.cells.filter((c) => c.rowIndex === i).sort((a, b) => a.columnIndex - b.columnIndex).map((c) => c.content.trim()).join(' | '));
    push(page, 'table', 'Table', rows.filter(Boolean).join('\n'), boxOf(t.boundingRegions, page));
  }
  return out.sort((a, b) => a.page - b.page || a.n - b.n);
}

// ---------- identifying the well and the form ----------

export interface CorpusWell { well_id: string; api_no: string; uic_no: string; latitude?: number; longitude?: number }

/**
 * Which demo well a document is about: an API number in the text ("42-389-32614", "389-32614",
 * "38932614") or a UIC number that matches a demo well. Only known wells count, which keeps
 * phone numbers and permit numbers from being mistaken for API numbers.
 *
 * A placeholder API number (county code then 00000, as RRC records carry for wells not yet given
 * one) is shared by many wells and by old permits, so it never identifies a well; such wells are
 * found by their UIC number only.
 */
export const isPlaceholderApi = (api: string) => /^\d{3}0{5}$/.test(api);

export function mentionedWells(text: string, wells: ReadonlyArray<CorpusWell>): Array<{ well: CorpusWell; count: number }> {
  const counts = new Map<CorpusWell, number>();
  const bump = (w: CorpusWell) => counts.set(w, (counts.get(w) ?? 0) + 1);
  const byApi = new Map(wells.filter((w) => !isPlaceholderApi(w.api_no)).map((w) => [w.api_no, w]));
  for (const m of text.matchAll(/(?<![\d-])(?:42\s*[-–]?\s*)?(\d{3})\s*[-–]?\s*(\d{5})(?!\d)/g)) {
    const w = byApi.get(m[1] + m[2]);
    if (w) bump(w);
  }
  for (const w of wells) {
    const uic = w.uic_no.replace(/^0+/, '');
    if (uic.length >= 5 && new RegExp(`(?<!\\d)0*${uic}(?!\\d)`).test(text)) bump(w);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([well, count]) => ({ well, count }));
}

/** At most this many distinct wells for a document to be about one of them. */
export const SINGLE_WELL_MAX = 2;

/**
 * The one well a document is about, or null. A permit or test names its own well, sometimes an offset
 * well too; a regional document (a seismicity plan's tables) names many and is about none.
 */
export function identifyWell(text: string, wells: ReadonlyArray<CorpusWell>, form: Form = 'unknown'): CorpusWell | null {
  const found = mentionedWells(text, wells);
  if (!found.length || form === 'seismicity' || found.length > SINGLE_WELL_MAX) return null;
  return found[0].well;
}

/** The form, from the first pages' text. */
export function identifyForm(firstPages: string): Form {
  const t = firstPages.replace(/\s+/g, ' ');
  if (/seismic response area|seismicity review|operator[- ]led response plan/i.test(t)) return 'seismicity';
  // The title, before anything a page only mentions: a permit's conditions talk about H-5 pressure tests.
  if (/permit to dispose of/i.test(t)) return 'W-14';
  if (/\bH\s*-?\s*5\b/.test(t) && /pressure test|mechanical integrity/i.test(t)) return 'H-5';
  if (/\bW\s*-?\s*14\b/.test(t) || /dispose of oil and gas waste by injection|permit to dispose/i.test(t)) return 'W-14';
  if (/\b(W\s*-?\s*2|G\s*-?\s*1|W\s*-?\s*15)\b/.test(t) || /completion report|well record|log header/i.test(t)) return 'well-record';
  return 'unknown';
}

// ---------- facts ----------

export interface PermitTruth {
  w14_number: string | null; w14_date: string | null; max_liquid_pressure_psi: number | null; permitted_bbl_per_day: number | null;
  top_injection_zone_ft: number | null; bottom_injection_zone_ft: number | null;
}

const n = (s: string) => Number(s.replace(/[,\s]/g, ''));

function isoDate(s: string): string | null {
  const m = /(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/.exec(s);
  if (m) {
    const y = m[3].length === 2 ? (Number(m[3]) > 50 ? '19' : '20') + m[3] : m[3];
    return `${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  }
  const d = Date.parse(s.replace(/(\d)(st|nd|rd|th)/, '$1') + ' UTC');
  return Number.isFinite(d) ? new Date(d).toISOString().slice(0, 10) : null;
}

const DATE = String.raw`(\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},?\s+\d{4})`;

type FactName = Fact['name'];
interface Candidate { name: FactName; value: string | number; unit: string | null; box: Box; quote: string; from: 'table' | 'line'; page: number; order: number }

// RRC's permit table has a header row ("Top Interval (feet)", "Maximum Liquid Daily Injection Volume
// (BBL/day)") with the values in the row below; a typed permit has "Injection interval: a to b".
const LABEL = {
  max_bbl_per_day: /max(?:imum)?\.?\s+(?:liquid\s+)?(?:daily\s+)?(?:injection\s+)?(?:volume|rate)/i,
  max_pressure_psi: /max(?:imum)?\.?\s+(?:surface\s+)?injection\s+pressure/i,
  interval: /injection\s+(?:interval|zone)|(?:permitted|disposal)\s+interval/i,
  injection_top_ft: /\btop\s+(?:of\s+)?(?:injection\s+)?interval/i,
  injection_bottom_ft: /\bbottom\s+(?:of\s+)?(?:injection\s+)?interval/i,
};
const NUM = String.raw`(\d{1,3}(?:,\d{3})+|\d+)`;

/** The numbers a table cell (or its label's neighbour) gives for a fact, or null. */
function cellValues(name: keyof typeof LABEL, text: string): number[] | null {
  const t = text.replace(LABEL[name], ' ');
  if (name === 'interval') {
    const m = new RegExp(`${NUM}\\s*(?:ft\\.?|feet|')?\\s*(?:to|-|–|through)\\s*${NUM}`, 'i').exec(t);
    return m ? [n(m[1]), n(m[2])] : null;
  }
  const m = new RegExp(NUM).exec(t);
  if (!m) return null;
  const v = n(m[1]);
  return v >= 100 ? [v] : null; // a footnote mark or a row number is not a volume or a pressure
}

/** Facts in the reader's tables: a labelled cell, with its value in the same cell, to its right, or below. */
function tableCandidates(r: AnalyzeResult, order: () => number): Candidate[] {
  const out: Candidate[] = [];
  for (const t of r.tables ?? []) {
    const at = (row: number, col: number) => t.cells.find((c) => c.rowIndex === row && c.columnIndex === col);
    for (const c of t.cells) {
      for (const name of Object.keys(LABEL) as Array<keyof typeof LABEL>) {
        if (!LABEL[name].test(c.content)) continue;
        const where = [c, at(c.rowIndex, c.columnIndex + 1), at(c.rowIndex + 1, c.columnIndex)];
        for (const v of where) {
          const vals = v && cellValues(name, v === c ? c.content : v.content);
          if (!vals || !v) continue;
          const box = boxOf(v.boundingRegions) ?? boxOf(t.boundingRegions)!;
          const quote = (v === c ? c.content : `${c.content}: ${v.content}`).replace(/\s+/g, ' ').slice(0, 200);
          const base = { box, quote, from: 'table' as const, page: box.page, order: order() };
          if (name === 'interval') {
            out.push({ ...base, name: 'injection_top_ft', value: vals[0], unit: 'ft' }, { ...base, name: 'injection_bottom_ft', value: vals[1], unit: 'ft' });
          } else {
            out.push({ ...base, name, value: vals[0], unit: name === 'max_pressure_psi' ? 'psi' : name === 'max_bbl_per_day' ? 'bbl/day' : 'ft' });
          }
          break;
        }
      }
    }
  }
  return out;
}

/**
 * Read facts from the document. A permit file often holds several versions of the permit (the
 * original and its amendments), and an amendment names the old value it replaces, so:
 * - every match is a candidate, kept with its page and box;
 * - a value in the reader's tables (the permit parameters) beats one in running text;
 * - then the newest version wins: each page belongs to the nearest permit date at or before it
 *   (or, before the first date, the first one after);
 * - then the first match; and an amendment's "from <old value>" is never a candidate.
 * A fact is checked when the regulator has the same field.
 */
export function extractFacts(r: AnalyzeResult, form: Form, truth: PermitTruth | null): Fact[] {
  const lines = r.pages.flatMap((p) => (p.lines ?? []).map((l) => ({ page: p.pageNumber, text: l.content, box: boxOf([{ pageNumber: p.pageNumber, polygon: l.polygon }])! })));
  const cands: Candidate[] = [];
  let seq = 0;
  const order = () => seq++;
  const add = (name: FactName, value: string | number, unit: string | null, here: (typeof lines)[number], next: (typeof lines)[number] | null, intoNext: boolean) => {
    const at = next && intoNext ? next : here;
    cands.push({ name, value, unit, box: at.box, quote: at.text.slice(0, 200), from: 'line', page: at.page, order: order() });
  };
  // "Amends maximum daily injection volume from 25000 bbl/day to 50000": the old value is not the permit's.
  const replaced = (two: string, m: RegExpExecArray, group = 1) => /\bfrom\s*$/i.test(two.slice(0, m.index + m[0].indexOf(m[group])));

  if (form === 'W-14' || form === 'unknown') cands.push(...tableCandidates(r, order));
  // Look at each line with its next line, since a label and its value are often split.
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const next = lines[i + 1]?.page === l.page ? lines[i + 1] : null;
    const into = (m: RegExpExecArray) => m.index >= l.text.length + 1;
    const two = `${l.text} ${next ? next.text : ''}`;
    let m: RegExpExecArray | null;
    if (form === 'W-14' || form === 'unknown') {
      if ((m = /permit\s*(?:no\.?|number|#)\s*[:#]?\s*(\d{3,6})(?!\d)/i.exec(two))) add('permit_number', m[1], null, l, next, into(m));
      if ((m = /max(?:imum)?\.?\s+(?:surface\s+)?injection\s+pressure[^\d]{0,40}(\d{1,2},?\d{3}|\d{3})\s*psi/i.exec(two)) && !replaced(two, m)) add('max_pressure_psi', n(m[1]), 'psi', l, next, into(m));
      if ((m = /(\d{1,2},?\d{3})\s*(?:ft\.?|feet|')?\s*(?:to|-|–|through)\s*(\d{1,2},?\d{3})\s*(?:ft\.?|feet|')/i.exec(two)) && /inject|interval|zone|perf/i.test(two) && !replaced(two, m)) {
        add('injection_top_ft', n(m[1]), 'ft', l, next, into(m));
        add('injection_bottom_ft', n(m[2]), 'ft', l, next, into(m));
      }
      if (((m = /max(?:imum)?\.?\s+(?:daily\s+)?(?:injection\s+)?volume[^\d]{0,40}(\d{1,3}(?:,\d{3})*|\d+)\s*(?:bbl|barrels|bwpd|bpd)/i.exec(two)) && !replaced(two, m))
        || ((m = /(\d{1,3}(?:,\d{3})+|\d{3,6})\s*(?:bbl|barrels)\s*(?:per|\/)\s*day/i.exec(two)) && !replaced(two, m)))
        add('max_bbl_per_day', n(m[1]), 'bbl/day', l, next, into(m));
      if ((m = new RegExp(String.raw`(?:date\s+(?:of\s+)?(?:permit|issued|approval)|permit\s+date|issued)[^\d]{0,20}${DATE}`, 'i').exec(two))) {
        const d = isoDate(m[1]); if (d) add('permit_date', d, null, l, next, into(m));
      }
    }
    if (form === 'H-5') {
      if ((m = new RegExp(String.raw`(?:date\s+of\s+test|test\s+date)[^\d]{0,20}${DATE}`, 'i').exec(two))) {
        const d = isoDate(m[1]); if (d) add('test_date', d, null, l, next, into(m));
      }
    }
  }

  // Which permit version each page belongs to.
  const dates = cands.filter((c) => c.name === 'permit_date').sort((a, b) => a.page - b.page || a.order - b.order);
  const version = (c: Candidate) => {
    if (c.name === 'permit_date') return String(c.value);
    const before = dates.filter((d) => d.page <= c.page).at(-1);
    return String((before ?? dates[0])?.value ?? '');
  };
  const rank = (c: Candidate) => [c.from === 'table' ? 0 : 1, version(c)] as const;
  const better = (a: Candidate, b: Candidate) => {
    const [ta, va] = rank(a), [tb, vb] = rank(b);
    return ta !== tb ? ta < tb : va !== vb ? va > vb : a.order < b.order;
  };
  const best = new Map<FactName, Candidate>();
  for (const c of cands) { const cur = best.get(c.name); if (!cur || better(c, cur)) best.set(c.name, c); }

  const regulator: Partial<Record<FactName, string | number | null>> = {
    permit_number: truth?.w14_number, permit_date: truth?.w14_date, max_pressure_psi: truth?.max_liquid_pressure_psi,
    injection_top_ft: truth?.top_injection_zone_ft, injection_bottom_ft: truth?.bottom_injection_zone_ft, max_bbl_per_day: truth?.permitted_bbl_per_day,
  };
  const tolerance: Partial<Record<FactName, number>> = { max_pressure_psi: 0, max_bbl_per_day: 0, injection_top_ft: 10, injection_bottom_ft: 10 };
  return [...best.values()].sort((a, b) => a.order - b.order).map(({ name, value, unit, box, quote }) => {
    const reg = regulator[name] ?? null;
    const tol = tolerance[name];
    const same = tol === undefined ? String(value) === String(reg) : Math.abs(Number(value) - Number(reg)) <= tol;
    return { name, value, unit, box, quote, status: reg === null ? 'unverified' : same ? 'verified' : 'mismatch', regulator: reg };
  });
}

/** The text a passage is embedded with: context first, as the reading tests found best. */
export function embeddingText(p: Passage): string {
  const well = p.well_id ?? 'unidentified well';
  return `${well}. ${p.form}. ${p.source_name}. ${p.section || 'no section'}. ${p.text}`;
}
