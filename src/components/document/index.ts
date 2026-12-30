import { claim, nameKey, type Component } from '../../core/component';
import type { Claim, EntityRef, Evidence } from '../../core/types';
import { boxOf, toPassages, type AnalyzeResult } from '../../lib/documents';

/**
 * PDF documents. `analyze` is the reader (Document Intelligence in Azure; a saved reading in tests).
 * What a document is, which well it is about and which facts to pull all come from the profile.
 */
export function pdfDocument(analyze: (pdf: Buffer) => Promise<AnalyzeResult>): Component<AnalyzeResult> {
  return {
    kind: 'document',
    reader: 'prebuilt-layout 2024-11-30',
    types: { passage: ['Citable', 'Governed', 'Spatial'], table: ['Citable', 'Governed', 'Spatial'] },
    accepts: (name) => /\.pdf$/i.test(name),
    read: analyze,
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
      const entities = well ? [well] : [];
      const evidence: Evidence[] = toPassages(r, { doc_id, well_id: null, form: 'unknown', source_name }).map((p) => ({
        id: p.id, doc_id, type: p.kind === 'table' ? 'table' : 'passage', section: p.section, text: p.text, locator: { page: p.page, box: p.box }, entities, about: well, depth: null, measure: null,
      }));
      if (!evidence.length) notes.push('no text could be read from it');
      return { type: type?.type ?? 'document', entities, claims, evidence, notes };
    },
  };
}
