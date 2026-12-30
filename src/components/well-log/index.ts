import { claim, nameKey, type Component } from '../../core/component';
import type { Claim, EntityRef, Evidence } from '../../core/types';
import { readLas, type LasReading } from './las';

const depthUnit = (u: string): 'm' | 'ft' | null => (/^(m|metres?|meters?)$/i.test(u) ? 'm' : /^(ft|feet|f)$/i.test(u) ? 'ft' : null);
const sig = (v: number) => Number(v.toPrecision(5));

/** "29 m" is 29 and m. "2979 mMDRT" is 2979 and mMDRT. Text stays text. */
function quantity(value: string, unit: string): { value: string | number; unit: string | null } {
  const m = /^(-?\d[\d,]*(?:\.\d+)?)\s*([A-Za-z]+)?$/.exec(value);
  return m ? { value: Number(m[1].replace(/,/g, '')), unit: m[2] ?? (unit || null) } : { value, unit: null };
}

export const wellLog: Component<LasReading> = {
  kind: 'well-log',
  reader: 'las 1',
  types: {
    'log-curve': ['Citable', 'Governed', 'Spatial', 'Vertical', 'Temporal', 'Measured'],
    'log-header': ['Citable', 'Governed', 'Spatial'],
  },
  accepts: (name) => /\.las$/i.test(name),
  read: async (bytes) => readLas(bytes),
  standardize(r, { doc_id, source_name, profile }) {
    const notes = [...r.notes];
    const map = new Map(Object.entries(profile.header).map(([k, v]) => [k.toUpperCase(), v]));
    const prop = (m: string) => map.get(m.toUpperCase());
    const items = r.header.filter((h) => h.section === 'well');
    const name = items.find((h) => h.mnemonic.toUpperCase() === 'WELL')?.value ?? '';
    const well: EntityRef | null = nameKey(name) ? { type: 'well', key: nameKey(name), name } : null;
    if (!well) notes.push('the header names no well');

    const claims: Claim[] = [];
    for (const h of well ? items : []) {
      const property = prop(h.mnemonic);
      if (!property || !h.value) continue;
      const id = profile.identifiers.find((i) => i.property === property);
      let q = quantity(h.value, h.unit);
      if (id) {
        const m = new RegExp(id.pattern, 'i').exec(h.value);
        if (!m) { notes.push(`${h.mnemonic} on line ${h.line} doesn't look like a ${property}: ${h.value.slice(0, 60)}`); continue; }
        q = { value: m[1] ?? m[0], unit: null };
      }
      claims.push(claim({ doc_id, entity: well!, property, value: q.value, unit: q.unit, raw: h.value, locator: { line: h.line }, method: 'las-header', status: 'stated' }));
    }

    const evidence: Evidence[] = [];
    const entities = well ? [well] : [];
    const push = (e: Omit<Evidence, 'doc_id' | 'entities' | 'about'>) => evidence.push({ ...e, doc_id, entities, about: well });
    push({
      id: `${doc_id}-h`, type: 'log-header', section: 'Log header', locator: { line: items[0]?.line ?? 1 }, depth: null, measure: null,
      text: items.filter((h) => h.value).map((h) => `${h.description && !/^\W*$/.test(h.description) ? h.description : h.mnemonic}: ${h.value}${h.unit ? ` ${h.unit}` : ''}`).join('\n').slice(0, 1400),
    });
    const [depths] = r.data, unit = depthUnit(r.curves[0].unit);
    if (!unit) notes.push(`the depth unit "${r.curves[0].unit}" isn't one we know, so its curves have no usable depth`);
    r.curves.slice(1).forEach((c, k) => {
      const v = r.data[k + 1];
      let count = 0, sum = 0, min = Infinity, max = -Infinity, first = Infinity, last = -Infinity;
      v.forEach((x, i) => { if (x === null) return; const d = depths[i]!; count++; sum += x; min = Math.min(min, x); max = Math.max(max, x); first = Math.min(first, d); last = Math.max(last, d); });
      if (!count) { notes.push(`${c.mnemonic} has no values`); return; }
      const m = { mnemonic: c.mnemonic, description: c.description, unit: c.unit || null, count, min: sig(min), max: sig(max), mean: sig(sum / count) };
      push({
        id: `${doc_id}-k${k + 1}`, type: 'log-curve', section: `Curve ${c.mnemonic}`, measure: m,
        locator: { curve: c.mnemonic, top: first, bottom: last, unit: r.curves[0].unit },
        depth: unit ? { top: first, bottom: last, unit, reference: 'MD' } : null,
        text: `${c.description || c.mnemonic} log (${c.mnemonic}) in ${name || source_name}, ${first} to ${last} ${r.curves[0].unit} measured depth. ${count} readings from ${m.min} to ${m.max}${c.unit ? ` ${c.unit}` : ''}, average ${m.mean}.`,
      });
    });
    return { type: 'well log', entities, claims, evidence, notes };
  },
};
