/**
 * The one checkpoint. Everything a tool returns comes through here: it works out place, depth reference,
 * time and measurement from the claims the caller may see and the approved rules, and gives an item an
 * interface only when that interface's definition is met. A miss is a gap with its reason, never a guess.
 */
import { entityId } from './component';
import { metresApart, parseAngle, parseDate, toWgs84 } from './geo';
import type { Rulebook } from './profile';
import type { Claim, DocRecord, Evidence, InterfaceName, Measured, Resolved, Spatial, Temporal, Vertical } from './types';

export type Supports = (type: string) => ReadonlyArray<InterfaceName>;
/** Sources further apart than this don't describe the same surface location. */
export const PLACE_TOLERANCE_M = 100;
const ELEVATION_TOLERANCE = 0.5;

type Outcome<T> = { ok: T } | { gap: string };
const gap = (reason: string) => ({ gap: reason });

export class Resolver {
  /** `docs` and `claims` must already be limited to what the caller may see. */
  constructor(private rules: Rulebook, private docs: ReadonlyMap<string, DocRecord>, private claims: ReadonlyArray<Claim>, private supports: Supports) {}

  /** One property of an entity. The company's store outranks a private file; sources that differ are returned as such. */
  private all(entity: string, property: string): Claim[] {
    const found = this.claims.filter((c) => entityId(c.entity) === entity && c.property === property && this.docs.has(c.doc_id));
    const store = found.filter((c) => this.docs.get(c.doc_id)!.access.scope === 'store');
    return (store.length ? store : found).sort((a, b) => a.doc_id.localeCompare(b.doc_id) || a.claim_id.localeCompare(b.claim_id));
  }

  spatial(entity: string): Outcome<Spatial> {
    const lats = this.all(entity, 'latitude'), lons = this.all(entity, 'longitude');
    if (!lats.length || !lons.length) return gap('no source gives its coordinates');
    const placed: Spatial[] = [], problems: string[] = [];
    for (const la of lats) {
      const lo = lons.find((c) => c.doc_id === la.doc_id);
      if (!lo) continue;
      const doc = this.docs.get(la.doc_id)!;
      const y = parseAngle(la.raw, 'lat'), x = parseAngle(lo.raw, 'lon');
      if (y === null || x === null) { problems.push(`its coordinates can't be read: ${la.raw}, ${lo.raw}`); continue; }
      const own = this.all(entity, 'crs').find((c) => c.doc_id === la.doc_id);
      const rule = own ? null : this.rules.crsFor(doc.collection);
      const crs = own ? String(own.value) : rule?.crs;
      if (!crs) { problems.push('its coordinate system is not stated, and none is approved for its collection'); continue; }
      const w = toWgs84(x, y, crs);
      if (!w) { problems.push(`its coordinates are in ${crs}, which we can't convert yet`); continue; }
      placed.push({
        shape: { type: 'Point', coordinates: w.point }, as_ingested: { latitude: la.raw, longitude: lo.raw, crs: own ? own.raw : null }, crs, wgs84: w.point, accuracy_m: w.accuracy_m,
        status: own ? 'stated' : 'inferred', basis: own ? 'the source states its coordinate system' : `coordinate system approved for this collection by ${rule!.by} on ${rule!.at.slice(0, 10)}`,
        source: { doc_id: la.doc_id, locator: la.locator },
      });
    }
    if (!placed.length) return gap(problems[0] ?? 'no single source gives both latitude and longitude');
    for (const p of placed) if (metresApart(p.wgs84, placed[0].wgs84) > PLACE_TOLERANCE_M) return gap(`its sources place it ${Math.round(metresApart(p.wgs84, placed[0].wgs84))} m apart`);
    return { ok: placed.find((p) => p.status === 'stated') ?? placed[0] };
  }

  vertical(e: Evidence): Outcome<Vertical> {
    if (!e.depth) return gap('it has no usable depth');
    if (!e.about) return gap('it is not about one well');
    const id = entityId(e.about), elevs = this.all(id, 'elevation'), datums = this.all(id, 'elevation_datum');
    if (!elevs.length) return gap('no source gives the elevation its depths are measured from');
    if (!datums.length) return gap('no source says what its elevation is measured from');
    const el = elevs[0], d = datums[0];
    if (typeof el.value !== 'number') return gap(`its elevation can't be read: ${el.raw}`);
    if (!el.unit) return gap('its elevation has no unit');
    if (elevs.some((c) => c.unit !== el.unit || Math.abs(Number(c.value) - Number(el.value)) > ELEVATION_TOLERANCE)) return gap(`its sources give different elevations: ${[...new Set(elevs.map((c) => c.raw))].join(', ')}`);
    if (datums.some((c) => String(c.value).toUpperCase() !== String(d.value).toUpperCase())) return gap(`its sources measure elevation from different levels: ${[...new Set(datums.map((c) => c.raw))].join(', ')}`);
    return { ok: { ...e.depth, measured_from: { elevation: el.value, unit: el.unit, datum: String(d.value) }, status: 'stated' } };
  }

  temporal(e: Evidence): Outcome<Temporal> {
    if (!e.about) return gap('it is not about one well');
    const id = entityId(e.about), order = this.rules.profile.date_order;
    const one = (p: string): Outcome<string> => {
      const days = [...new Set(this.all(id, p).map((c) => parseDate(c.raw, order)))];
      const what = p.replace(/_/g, ' ');
      return !days.length ? gap(`no source gives its ${what}`) : days.includes(null) ? gap(`its ${what} can't be read`) : days.length > 1 ? gap(`its sources give different values for ${what}`) : { ok: days[0]! };
    };
    const start = one('spud_date'), end = one('completion_date');
    if ('gap' in start) return start;
    if ('gap' in end) return end;
    if (end.ok < start.ok) return gap('it was completed before it was started, according to its sources');
    const logged = this.claims.filter((c) => c.doc_id === e.doc_id && c.property === 'log_date').map((c) => parseDate(c.raw, order));
    if (logged.length === 1 && logged[0] && logged[0] >= start.ok && logged[0] <= end.ok) return { ok: { start: logged[0], end: logged[0], precision: 'day', what: 'logged', status: 'stated' } };
    return { ok: { start: start.ok, end: end.ok, precision: 'range', what: 'logged between the start of drilling and completion', status: 'inferred' } };
  }

  measured(e: Evidence): Outcome<Measured> {
    if (!e.measure) return gap('it has no measurement');
    const c = this.rules.curve(e.measure.mnemonic);
    if (!c) return gap(`${e.measure.mnemonic} is not a curve name we know yet`);
    const { unit, count, min, max, mean } = e.measure;
    return { ok: { variable: c.variable, label: c.label, unit, nature: c.nature, count, min, max, mean, status: c.approved ? 'inferred' : 'stated' } };
  }

  /** Null when it fails the two interfaces everything needs: such an item is never returned. */
  resolve(e: Evidence): Resolved | null {
    const doc = this.docs.get(e.doc_id);
    if (!doc || !e.locator) return null;                                            // Citable
    if (!doc.access.country || (doc.access.scope === 'private' && !doc.access.owner)) return null; // Governed
    const r: Resolved = {
      id: e.id, doc_id: e.doc_id, source_name: doc.source_name, type: e.type, section: e.section, text: e.text, locator: e.locator, entities: e.entities, access: doc.access,
      interfaces: ['Citable', 'Governed'], gaps: [], spatial: null, vertical: null, temporal: null, measured: null,
    };
    const can = this.supports(e.type);
    const put = <T>(name: InterfaceName, o: Outcome<T>): T | null => { if ('ok' in o) { r.interfaces.push(name); return o.ok; } r.gaps.push({ interface: name, reason: o.gap }); return null; };
    if (can.includes('Spatial')) r.spatial = put('Spatial', e.about ? this.spatial(entityId(e.about)) : gap('it is not about one well'));
    if (can.includes('Vertical')) r.vertical = put('Vertical', this.vertical(e));
    if (can.includes('Temporal')) r.temporal = put('Temporal', this.temporal(e));
    if (can.includes('Measured')) r.measured = put('Measured', this.measured(e));
    return r;
  }
}
