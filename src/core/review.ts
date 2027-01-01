/**
 * What a data steward should look at: rules worth approving, and claims that contradict each other. Worked
 * out from the store's claims each time, so it never depends on the order files arrived. Private files are
 * never part of it.
 */
import { entityId } from './component';
import { parseAngle } from './geo';
import { curveQuestion, familyNamed, noOrigin, unplaced } from './questions';
import type { Rulebook, Rule } from './profile';
import type { Claim, DocRecord, Evidence } from './types';

export interface Proposal { id: string; rule: Rule | null; question: string; affects: number; examples: string[]; hints: string[] }
export interface Conflict { kind: 'shared-identifier' | 'different-values' | 'figure'; property: string; summary: string; claims: Array<{ entity: string; value: string; source_name: string; doc_id: string }> }

/** What a claim says, so that two typings of one value don't look like a disagreement. */
function meaning(c: Claim): string {
  const angle = c.property === 'latitude' ? parseAngle(c.raw, 'lat') : c.property === 'longitude' ? parseAngle(c.raw, 'lon') : null;
  return angle !== null ? angle.toFixed(6) : `${String(c.value).toLowerCase().replace(/\s+/g, ' ')}|${typeof c.value === 'number' ? c.unit ?? '' : ''}`;
}

const CHECKED = ['latitude', 'longitude', 'crs', 'elevation', 'elevation_datum', 'spud_date', 'completion_date', 'total_depth', 'water_depth'];

export function review(rules: Rulebook, docs: DocRecord[], claims: Claim[], evidence: Evidence[]): { proposals: Proposal[]; conflicts: Conflict[] } {
  const store = new Map(docs.filter((d) => d.access.scope === 'store').map((d) => [d.doc_id, d]));
  const cs = claims.filter((c) => store.has(c.doc_id)), es = evidence.filter((e) => store.has(e.doc_id));
  const group = (list: Claim[], key: (c: Claim) => string) => { const m = new Map<string, Claim[]>(); for (const c of list) m.set(key(c), [...(m.get(key(c)) ?? []), c]); return [...m].sort((a, b) => a[0].localeCompare(b[0])); };
  const proposals: Proposal[] = [], conflicts: Conflict[] = [];

  // Collections whose coordinates have no system.
  const need = new Map<string, Set<string>>(), hints = new Map<string, Map<string, number>>();
  const states = new Set(cs.filter((c) => c.property === 'crs').map((c) => c.doc_id));
  const settled = new Set(cs.filter((c) => /^(?:start_)?latitude$/.test(c.property) && states.has(c.doc_id)).map((c) => entityId(c.entity)));
  for (const c of cs) {
    const col = store.get(c.doc_id)!.collection;
    if (!col || rules.crsFor(col)) continue;
    if (/^(?:start_)?latitude$/.test(c.property) && !settled.has(entityId(c.entity))) need.set(col, (need.get(col) ?? new Set()).add(c.entity.name));
    if (c.property === 'grid_system') { const h = hints.get(col) ?? new Map(); h.set(c.raw, (h.get(c.raw) ?? 0) + 1); hints.set(col, h); }
  }
  for (const [col, wells] of need) {
    proposals.push({
      id: `coordinate-system:${col}`, rule: null, affects: wells.size, examples: [...wells].sort().slice(0, 5),
      question: `Which coordinate system are the latitudes and longitudes in "${col}" in? ${wells.size} ${[...wells].length && cs.some((c) => c.property === 'start_latitude' && wells.has(c.entity.name)) ? 'places' : 'wells'} stay off the map until this is approved.`,
      hints: [...group(cs.filter((c) => c.property === 'crs' && store.get(c.doc_id)!.collection === col), (c) => c.raw)].map(([v, l]) => `${l.length} other files in it state ${v}`).concat([...(hints.get(col) ?? [])].sort((a, b) => b[1] - a[1]).map(([h, n]) => `${n} files give a grid system of ${h}`)),
    });
  }

  // What the people who shared a file said about it. Evidence for these questions, never an answer to them.
  const said = (question: string, among: DocRecord[]) => among.flatMap((d) => (d.answers ?? []).filter((a) => a.question === question).map((a) => `whoever shared ${d.source_name} said ${a.value}`));
  const inCol = new Map<string, DocRecord[]>(); for (const d of store.values()) if (d.collection) inCol.set(d.collection, [...(inCol.get(d.collection) ?? []), d]);
  for (const p of proposals) { const col = p.id.slice('coordinate-system:'.length); p.hints.unshift(...said('coordinate-system', inCol.get(col) ?? [])); }
  for (const [col, files] of [...inCol].sort((a, b) => a[0].localeCompare(b[0]))) {
    const names = new Set(rules.gridFor(col) || rules.crsFor(col) ? [] : files.flatMap((d) => [...unplaced({ claims: cs.filter((c) => c.doc_id === d.doc_id), evidence: [] }).grid.values()]));
    if (names.size) proposals.push({ id: `grid-system:${col}`, rule: null, affects: names.size, examples: [...names].sort().slice(0, 5), hints: said('grid-system', files), question: `Which grid are the eastings and northings in "${col}" on? ${names.size} ${names.size === 1 ? 'item stays' : 'items stay'} off the map until this is approved.` });
    const deep = es.filter((e) => inCol.get(col)!.some((d) => d.doc_id === e.doc_id) && noOrigin(e, store.get(e.doc_id)!, rules));
    if (deep.length) proposals.push({ id: `depth-origin:${col}`, rule: null, affects: deep.length, examples: deep.slice(0, 5).map((e) => e.section), hints: said('depth-origin', files), question: `Are the depths in the 3D surfaces and sections of "${col}" measured from sea level? ${deep.length} can't be drawn underground until this is approved.` });
  }

  // Curve names nobody has explained yet.
  const unknown = new Map<string, { docs: Set<string>; about: Map<string, number> }>();
  for (const e of es) {
    if (!e.measure || rules.curve(e.measure.mnemonic)) continue;
    const m = e.measure.mnemonic.toUpperCase(), u = unknown.get(m) ?? { docs: new Set(), about: new Map() };
    u.docs.add(e.doc_id); if (e.measure.description) u.about.set(e.measure.description, (u.about.get(e.measure.description) ?? 0) + 1);
    unknown.set(m, u);
  }
  for (const [m, u] of [...unknown].sort((a, b) => b[1].docs.size - a[1].docs.size || a[0].localeCompare(b[0]))) {
    const about = [...u.about].sort((a, b) => b[1] - a[1]).map(([d]) => d), family = familyNamed(rules, about);
    proposals.push({
      id: `curve-alias:${m}`, rule: family ? { kind: 'curve-alias', mnemonic: m, family } : null, affects: u.docs.size, hints: [...said(curveQuestion(m), [...u.docs].map((d) => store.get(d)!)), ...about].slice(0, 3),
      question: family ? `Does ${m} mean ${rules.profile.curves[family].label}? Seen in ${u.docs.size} logs.` : `What is ${m}? Seen in ${u.docs.size} logs.`,
      examples: [...u.docs].slice(0, 5).map((d) => store.get(d)!.source_name),
    });
  }

  const show = (list: Claim[]) => list.map((c) => ({ entity: c.entity.name, value: String(c.raw), source_name: store.get(c.doc_id)!.source_name, doc_id: c.doc_id })).sort((a, b) => a.entity.localeCompare(b.entity) || a.doc_id.localeCompare(b.doc_id));
  for (const { property } of rules.profile.identifiers) {
    const ids = cs.filter((c) => c.property === property);
    for (const [value, list] of group(ids, (c) => String(c.value))) {
      const who = [...new Set(list.map((c) => entityId(c.entity)))];
      if (who.length > 1) conflicts.push({ kind: 'shared-identifier', property, summary: `${property} ${value} is used for ${[...new Set(list.map((c) => c.entity.name))].sort().join(' and ')}`, claims: show(list) });
    }
  }
  for (const property of [...CHECKED, ...rules.profile.identifiers.map((i) => i.property)]) {
    for (const [, list] of group(cs.filter((c) => c.property === property), (c) => entityId(c.entity))) {
      if (new Set(list.map(meaning)).size > 1) conflicts.push({ kind: 'different-values', property, summary: `${list[0].entity.name} has different values for ${property.replace(/_/g, ' ')}`, claims: show(list) });
    }
  }
  for (const e of es) for (const d of e.figure?.doubts ?? []) conflicts.push({ kind: 'figure', property: 'vertical axis', summary: `${e.figure!.label ?? 'A figure'} on page ${(e.locator as { page: number }).page} of ${store.get(e.doc_id)!.source_name}: ${d}`, claims: [{ entity: e.about?.name ?? '', value: e.figure!.caption ?? '', source_name: store.get(e.doc_id)!.source_name, doc_id: e.doc_id }] });
  return { proposals, conflicts };
}
