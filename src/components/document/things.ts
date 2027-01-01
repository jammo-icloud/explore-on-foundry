/** Named things in a document that are not its own well, and the facts given about them. All of it is set by the profile. Pure. */
import { claim, entityId, nameKey } from '../../core/component';
import type { Profile } from '../../core/profile';
import type { Claim, EntityRef, Locator } from '../../core/types';
import { boxOf, type AnalyzeResult, type Box } from '../../lib/documents';

type Doc = Profile['documents'][number];
const plain = (s: string) => s.replace(/:(?:un)?selected:/g, '').replace(/\s+/g, ' ').trim();
const value = (raw: string) => (/^-?\d[\d,]*(?:\.\d+)?$/.test(raw) ? Number(raw.replace(/,/g, '')) : null);

/** Every thing the profile knows how to recognise, once each, by its one name however it is spelled. */
export function namesIn(text: string, profile: Profile): EntityRef[] {
  const out = new Map<string, EntityRef>();
  for (const e of profile.entities) for (const m of text.matchAll(new RegExp(e.pattern, 'gi'))) {
    const name = e.name.replace('$1', (m[1] ?? '').replace(/^0+(?=\d)/, '').padStart(e.pad ?? 0, '0')), ref = { type: e.type, key: nameKey(name), name };
    out.set(entityId(ref), ref);
  }
  return [...out.values()];
}

/** One claim for each cell a rule asks for. A row whose name can't be read is reported, not guessed. */
export function tableRows(r: AnalyzeResult, rule: Doc['tables'][number], profile: Profile, doc_id: string, notes: string[]): Claim[] {
  const out: Claim[] = [];
  for (const t of r.tables ?? []) {
    const caption = plain(t.caption?.content ?? ''); if (!new RegExp(rule.match, 'i').test(caption)) continue;
    const cell = (row: number, col: number) => t.cells.find((c) => c.rowIndex === row && c.columnIndex === col), heads = Array.from({ length: t.columnCount }, (_, i) => plain(cell(0, i)?.content ?? '')), column = (re: string) => heads.findIndex((h) => new RegExp(re, 'i').test(h));
    const name = column(rule.name); if (name < 0) { notes.push(`a table that should list a ${rule.type} on each row has no column for its name: ${caption.slice(0, 60)}`); continue; }
    for (let i = 1; i < t.rowCount; i++) {
      const at = cell(i, name), said = plain(at?.content ?? ''), entity = namesIn(said, profile).find((e) => e.type === rule.type);
      if (!entity) { if (said) notes.push(`a row of a table can't be tied to a ${rule.type}: ${said.slice(0, 40)}`); continue; }
      const box = boxOf(t.cells.filter((c) => c.rowIndex === i).flatMap((c) => c.boundingRegions ?? []), at?.boundingRegions?.[0]?.pageNumber) as Box;
      for (const c of rule.columns) {
        const col = column(c.heading), raw = col < 0 ? '' : plain(cell(i, col)?.content ?? ''); if (!raw) continue;
        out.push(claim({ doc_id, entity, property: c.property, value: value(raw) ?? raw, unit: value(raw) === null ? null : c.unit, raw, locator: { page: box.page, box }, method: 'profile-table', status: 'stated' }));
      }
    }
  }
  return out;
}

/** The first place each pattern matches: a table row, then a line, then a line with the next. */
export function placeFacts(r: AnalyzeResult, lines: Array<{ page: number; text: string; box: Box }>, rule: Doc['places'][number], profile: Profile, doc_id: string): Claim[] {
  const entity = { type: rule.type, key: nameKey(rule.name), name: rule.name };
  const rows = (r.tables ?? []).flatMap((t) => Array.from({ length: t.rowCount }, (_, i) => { const cs = t.cells.filter((c) => c.rowIndex === i).sort((a, b) => a.columnIndex - b.columnIndex), box = boxOf(cs.flatMap((c) => c.boundingRegions ?? []), cs[0]?.boundingRegions?.[0]?.pageNumber); return { text: cs.map((c) => plain(c.content)).join(' | '), box }; })).flatMap((x) => (x.box ? [{ text: x.text, page: x.box.page, box: x.box }] : []));
  const pairs = lines.slice(0, -1).flatMap((l, i) => (lines[i + 1].page === l.page ? [{ ...l, text: `${l.text} ${lines[i + 1].text}` }] : []));
  return rule.facts.flatMap((f) => {
    const re = new RegExp(f.pattern, 'i'), hit = [...rows, ...lines, ...pairs].map((x) => ({ x, raw: re.exec(x.text)?.[1]?.trim() })).find((h) => h.raw); if (!hit) return [];
    const locator: Locator = { page: hit.x.page, box: hit.x.box };
    return [claim({ doc_id, entity, property: f.property, value: value(hit.raw!) ?? hit.raw!, unit: value(hit.raw!) === null ? null : f.unit, raw: hit.raw!, locator, method: 'profile-pattern', status: 'stated' })];
  });
}
