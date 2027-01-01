import { claim, entityId, nameKey, type Component } from '../../core/component';
import type { Claim, EntityRef, Evidence } from '../../core/types';
import { boxOf, toPassages } from '../../lib/documents';
import { SEEN } from '../../lib/figures';
import { doubtsOf, figuresIn, mentions, scaleOf, type Reading } from './figures';
import { namesIn, placeFacts, tableRows } from './things';

/**
 * PDF documents. `read` is the reader (read.ts over Document Intelligence in Azure; a saved reading in tests).
 * What a document is, which well it is about and which facts to pull all come from the profile.
 */
export type PdfReader = Pick<Component<Reading>, 'read' | 'pictures' | 'later'>;
export function pdfDocument(pdf: PdfReader): Component<Reading> {
  return {
    kind: 'document',
    reader: 'prebuilt-layout 2024-11-30, figures 1',
    types: { passage: ['Citable', 'Governed', 'Spatial'], table: ['Citable', 'Governed', 'Spatial'], figure: ['Citable', 'Governed', 'Spatial', 'Vertical'] },
    accepts: (name) => /\.pdf$/i.test(name),
    ...pdf,
    standardize(r, { doc_id, source_name, profile }) {
      const notes: string[] = [];
      const lines = r.pages.flatMap((p) => (p.lines ?? []).map((l) => ({ page: p.pageNumber, text: l.content, box: boxOf([{ pageNumber: p.pageNumber, polygon: l.polygon }])! })));
      const first = lines.filter((l) => l.page <= 2).map((l) => l.text).join('\n');
      const type = profile.documents.find((d) => new RegExp(d.match, 'i').test(first)) ?? null;
      if (!type) notes.push('no document type in the profile matches it, so it is searchable text only');

      let well: EntityRef | null = null;
      if (type?.well_names.length) {
        const named = [...type.well_names.map((p) => new RegExp(p, 'im').exec(first)?.[1]?.trim()), source_name.replace(/\.[^.]+$/, '')].filter((n): n is string => Boolean(n && nameKey(n)));
        const name = named.find((n, i) => named.some((o, j) => j !== i && nameKey(o) === nameKey(n)));
        if (name) well = { type: 'well', key: nameKey(name), name };
        else notes.push(`its well is unclear: no two of these agree: ${named.join(' / ')}`);
      }
      const claims: Claim[] = [];
      for (const f of well ? type!.facts : []) {
        // A label and its value are often on two lines, so each line is tried alone and then with the next.
        const re = new RegExp(f.pattern, 'i');
        for (let i = 0; i < lines.length; i++) {
          const next = lines[i + 1]?.page === lines[i].page ? lines[i + 1] : null;
          const alone = re.exec(lines[i].text), m = alone ?? (next && !re.test(next.text) ? re.exec(`${lines[i].text} ${next.text}`) : null);
          if (!m?.[1]) continue;
          const at = alone || !next ? lines[i] : next, raw = m[1].trim();
          const id = profile.identifiers.find((x) => x.property === f.property);
          if (id && !new RegExp(id.pattern, 'i').test(raw)) { notes.push(`${f.property} on page ${at.page} can't be read: ${raw.slice(0, 40)}`); break; }
          const n = /^-?\d[\d,]*(?:\.\d+)?$/.test(raw) ? Number(raw.replace(/,/g, '')) : null;
          claims.push(claim({ doc_id, entity: well!, property: f.property, value: n ?? raw, unit: n === null ? null : f.unit, raw, locator: { page: at.page, box: at.box }, method: 'profile-pattern', status: 'stated' }));
          break;
        }
      }
      // Things that aren't the file's own well: survey lines from a table, a drill hole or an area from a sentence.
      for (const t of type?.tables ?? []) claims.push(...tableRows(r, t, profile, doc_id, notes));
      for (const p of type?.places ?? []) claims.push(...placeFacts(r, lines, p, profile, doc_id));

      const evidence: Evidence[] = toPassages(r, { doc_id, well_id: null, form: 'unknown', source_name }).map((p) => ({
        id: p.id, doc_id, type: p.kind === 'table' ? 'table' : 'passage', section: p.section, text: p.text, locator: { page: p.page, box: p.box }, entities: unique([...(well ? [well] : []), ...namesIn(p.text, profile)]), about: well, depth: null, measure: null,
      }));
      const { figures, missing } = figuresIn(r); notes.push(...missing);
      for (const f of figures) {
        const look = r.looks?.[f.id], s = look?.said ?? null, told = namesIn(f.caption ?? '', profile), shown = namesIn(f.words.map((w) => w.text).join('\n'), profile), one = told.length === 1 ? told[0] : !told.length && shown.length === 1 ? shown[0] : null;
        const scale = s?.kind === 'seismic_section' ? scaleOf(f, look!, one?.type === 'survey-line' ? one : null) : null, said = mentions(r, f), name = KIND[s?.kind ?? 'other'];
        evidence.push({
          id: `${doc_id}-f${f.id.replace(/\W/g, '-')}`, doc_id, type: 'figure', section: f.label ?? 'Figure', locator: { page: f.page, box: f.box }, entities: unique([...(well ? [well] : []), ...told, ...shown]), about: one ?? well, depth: null, measure: null,
          // A model's words are marked as its own, so nobody quotes them as the author's.
          text: [f.caption, s && `${name}. ${SEEN}${s.description}`, said && `The document says: ${said}`, !f.caption && !s && f.words.map((w) => w.text).join(' ').slice(0, 600)].filter(Boolean).join('\n'),
          figure: { id: f.id, label: f.label, caption: f.caption, kind: s?.kind ?? null, section: scale && 'scale' in scale ? scale.scale : null, no_scale: scale && 'why' in scale ? scale.why : null, doubts: doubtsOf(f, s) },
        });
      }
      const unseen = r.looks && !r.unfinished ? figures.filter((f) => !r.looks![f.id]?.said).length : 0;
      if (unseen) notes.push(`${unseen} of its ${figures.length} figures could not be described, so they are found by their captions only`);
      const entities = unique([...(well ? [well] : []), ...claims.map((c) => c.entity), ...evidence.flatMap((e) => e.entities)]);
      if (!evidence.length) notes.push('no text could be read from it');
      return { type: type?.type ?? 'document', entities, claims, evidence, notes };
    },
  };
}

const KIND = { seismic_section: 'Seismic section', map: 'Map', chart: 'Chart', diagram: 'Diagram', well_log: 'Well log', table_image: 'Table shown as a picture', photo: 'Photograph', other: 'Figure' };
const unique = (list: EntityRef[]) => [...new Map(list.map((e) => [entityId(e), e])).values()];
