/** Surfaces and faults from a 3D model. Someone interpreted them: they are never presented as measured. */
import { claim, nameKey, type Component } from '../../core/component';
import type { Claim, EntityRef } from '../../core/types';
import { readSurface, type SurfaceReading } from './gocad';

const n = (v: number) => Math.round(v).toLocaleString('en-US');

export const surface: Component<SurfaceReading> = {
  kind: 'surface',
  reader: 'gocad 1',
  types: { surface: ['Citable', 'Governed', 'Spatial', 'Vertical'] },
  accepts: (name) => /\.ts$/i.test(name),
  read: async (bytes) => readSurface(bytes),
  mesh: (r) => r,
  standardize(r, { doc_id, source_name, profile }) {
    const own = r.name || source_name.replace(/\.ts$/i, ''), rule = profile.entities.find((e) => (e.type === 'surface' || e.type === 'fault') && new RegExp(e.pattern, 'i').test(own)), fault = rule ? rule.type === 'fault' : r.geology === 'fault';
    // One file is one thing, whatever it is called: a model often has several versions of a surface.
    const about: EntityRef = { type: fault ? 'fault' : 'surface', key: nameKey(own), name: rule?.name ?? own.replace(/_/g, ' ') }, notes = [...r.notes];
    const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; let low = 0;
    for (let k = 0; k < r.points.length; k += 3) { for (const a of [0, 1, 2]) { box[a] = Math.min(box[a], r.points[k + a]); box[a + 3] = Math.max(box[a + 3], r.points[k + a]); } if (r.points[k + 2] > r.points[low + 2]) low = k; }
    const locator = { line: r.line }, put = (property: string, value: number | string, unit: string | null): Claim => claim({ doc_id, entity: about, property, value, unit, raw: String(value), locator, method: 'gocad', status: 'stated' });
    const deep = r.unit === 'm', range = deep ? `Its depth runs from ${n(box[2])} to ${n(box[5])} m` : `It is in two-way travel time, from ${box[2].toFixed(2)} to ${box[5].toFixed(2)} s, not in depth`;
    return {
      type: '3D model surface', entities: [about], notes,
      claims: [put('west', box[0], 'm'), put('south', box[1], 'm'), put('east', box[3], 'm'), put('north', box[4], 'm'), ...(r.crs ? [put('crs', r.crs, null)] : [])],
      evidence: [{
        id: `${doc_id}-s`, doc_id, type: 'surface', section: about.name, locator, entities: [about], about, depth: null, measure: null,
        surface: { axis: deep ? 'depth' : 'two-way time', unit: r.unit, top: box[2], bottom: box[5] },
        text: `${about.name}: ${fault ? `${r.parts > 1 ? `${r.parts} fault surfaces` : 'a fault surface'}` : 'an interpreted surface'} from a 3D model (${own}). ${range}. ${fault ? 'They reach' : 'It is'} deepest at easting ${n(r.points[low])}, northing ${n(r.points[low + 1])}${r.crs ? ` (${r.crs})` : ', in a coordinate system the file doesn\'t name'}. It covers ${n((box[3] - box[0]) / 1000)} by ${n((box[4] - box[1]) / 1000)} km.`,
      }],
    };
  },
};
