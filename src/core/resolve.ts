/**
 * The one checkpoint. Everything a tool returns comes through here: it works out place, depth reference,
 * time and measurement from the claims the caller may see and the approved rules, and gives an item an
 * interface only when that interface's definition is met. A miss is a gap with its reason, never a guess.
 */
import { entityId } from './component';
import { along, between, fromGrid, gridOf, metresApart, parseAngle, parseDate, round, toWgs84 } from './geo';
import type { Rulebook } from './profile';
import { answerTo, basisOf, curveQuestion, lacksDatum } from './questions';
import type { Claim, DocRecord, Evidence, InterfaceName, Measured, Resolved, SectionScale, Spatial, Temporal, Vertical } from './types';

export type Supports = (type: string) => ReadonlyArray<InterfaceName>;
/** Sources further apart than this don't describe the same surface location. */
export const PLACE_TOLERANCE_M = 100;
const ELEVATION_TOLERANCE = 0.5;
/** How far a line's stated length and heading may be from what its ends give: a share of it, and degrees. */
const LINE_TOLERANCE = 0.01, HEADING_TOLERANCE = 1;
/** A section covers its whole line when its caption gives the line's length, this nearly. A plot has a margin beside its data, up to this share of the line. */
const WHOLE = 0.01, MARGIN = 0.025;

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

  /** The system a source's numbers are in: its own word first, then its owner's answer, then a rule approved for its collection. */
  private system(entity: string, doc_id: string, grid: boolean) {
    const doc = this.docs.get(doc_id)!, own = this.all(entity, 'crs').find((c) => c.doc_id === doc_id), said = answerTo(doc, grid ? 'grid-system' : 'coordinate-system');
    if (own && !(lacksDatum(String(own.value)) && said)) return { crs: String(own.value), raw: own.raw, status: 'stated' as const, basis: 'the source states its coordinate system' };
    if (said) return { crs: said.value, raw: own?.raw ?? null, status: 'inferred' as const, basis: `coordinate system ${basisOf(said)}` };
    const rule = (grid ? this.rules.gridFor(doc.collection) : null) ?? this.rules.crsFor(doc.collection);
    return rule && { crs: rule.crs, raw: null, status: 'inferred' as const, basis: `coordinate system approved for this collection by ${rule.by} on ${rule.at.slice(0, 10)}` };
  }
  /** One corner or end: two claims from one file, as degrees or as grid metres. */
  private point(entity: string, across: Claim | undefined, up: Claim | undefined): Outcome<{ p: [number, number]; accuracy_m: number; sys: NonNullable<ReturnType<Resolver['system']>> }> {
    if (!across || !up) return gap('no single source gives both of its coordinates');
    const grid = across.unit === 'm' && up.unit === 'm', x = grid ? Number(across.value) : parseAngle(across.raw, 'lon'), y = grid ? Number(up.value) : parseAngle(up.raw, 'lat');
    if (x === null || y === null || !Number.isFinite(x) || !Number.isFinite(y)) return gap(`its coordinates can't be read: ${up.raw}, ${across.raw}`);
    const sys = this.system(entity, across.doc_id, grid);
    if (!sys) return gap('its coordinate system is not stated, and none is approved for its collection');
    const w = grid ? fromGrid(x, y, sys.crs) : toWgs84(x, y, sys.crs);
    if (!w && grid && toWgs84(0, 0, sys.crs)) return gap(`its coordinates are metres on a grid that the file doesn't name; ${sys.crs} alone doesn't say which`);
    if (!w) return gap(grid && /UTM/i.test(sys.crs) && !gridOf(sys.crs) ? `its grid is given as ${sys.crs}, which doesn't say its datum` : `its coordinates are in ${sys.crs}, which we can't convert yet`);
    return { ok: { p: w.point, accuracy_m: w.accuracy_m, sys } };
  }

  spatial(entity: string): Outcome<Spatial> {
    const has = (p: string) => this.all(entity, p).length > 0;
    return has('start_latitude') ? this.line(entity) : has('west') ? this.area(entity) : this.spot(entity);
  }

  private spot(entity: string): Outcome<Spatial> {
    const grid = !this.all(entity, 'latitude').length && this.all(entity, 'northing').length > 0;
    const lats = this.all(entity, grid ? 'northing' : 'latitude'), lons = this.all(entity, grid ? 'easting' : 'longitude');
    if (!lats.length || !lons.length) return gap('no source gives its coordinates');
    const placed: Spatial[] = [], problems: string[] = [];
    for (const la of lats) {
      const lo = lons.find((c) => c.doc_id === la.doc_id);
      if (!lo) continue;
      const at = this.point(entity, lo, la);
      if ('gap' in at) { problems.push(at.gap); continue; }
      const { p, accuracy_m, sys } = at.ok;
      placed.push({ shape: { type: 'Point', coordinates: p }, as_ingested: { latitude: la.raw, longitude: lo.raw, crs: sys.raw }, crs: sys.crs, wgs84: p, accuracy_m, status: sys.status, basis: sys.basis, source: { doc_id: la.doc_id, locator: la.locator } });
    }
    if (!placed.length) return gap(problems[0] ?? 'no single source gives both latitude and longitude');
    for (const p of placed) if (metresApart(p.wgs84, placed[0].wgs84) > PLACE_TOLERANCE_M) return gap(`its sources place it ${Math.round(metresApart(p.wgs84, placed[0].wgs84))} m apart`);
    return { ok: placed.find((p) => p.status === 'stated') ?? placed[0] };
  }

  /**
   * A survey line, straight between its ends. A misread digit moves an end by kilometres, so the length and heading the
   * source gives must agree with the ends. They also show that the line is straight, which a list of two ends can't.
   */
  private line(entity: string): Outcome<Spatial> {
    const placed: Spatial[] = [], problems: string[] = [];
    for (const la of this.all(entity, 'start_latitude')) {
      const of = (p: string) => this.all(entity, p).find((c) => c.doc_id === la.doc_id), a = this.point(entity, of('start_longitude'), la), b = this.point(entity, of('end_longitude'), of('end_latitude'));
      if ('gap' in a) { problems.push(a.gap); continue; }
      if ('gap' in b) { problems.push(b.gap); continue; }
      const { metres, bearing } = between(a.ok.p, b.ok.p), km = metres / 1000, said = of('length'), head = of('heading'), first = of('first_shot'), last = of('last_shot');
      if (said && Math.abs(Number(said.value) - km) > Math.max(1, km * LINE_TOLERANCE)) { problems.push(`its source says it is ${said.raw} km long, but its ends are ${km.toFixed(1)} km apart`); continue; }
      if (head && Math.abs(((bearing - Number(head.value) + 540) % 360) - 180) > HEADING_TOLERANCE) { problems.push(`its source gives a heading of ${head.raw}, but its ends give ${bearing.toFixed(1)}`); continue; }
      placed.push({
        shape: { type: 'LineString', coordinates: [a.ok.p, b.ok.p] }, as_ingested: { latitude: `${la.raw} to ${of('end_latitude')!.raw}`, longitude: `${of('start_longitude')!.raw} to ${of('end_longitude')!.raw}`, crs: a.ok.sys.raw }, crs: a.ok.sys.crs, wgs84: a.ok.p,
        ...(first && last ? { shots: { first: Number(first.value), last: Number(last.value) } } : {}), length_km: round(km, 1), accuracy_m: a.ok.accuracy_m, status: a.ok.sys.status, basis: a.ok.sys.basis, source: { doc_id: la.doc_id, locator: la.locator },
      });
    }
    if (!placed.length) return gap(problems[0] ?? 'no single source gives both of its ends');
    const ends = (s: Spatial) => (s.shape as { coordinates: Array<[number, number]> }).coordinates;
    for (const p of placed) for (const i of [0, 1]) { const d = metresApart(ends(p)[i], ends(placed[0])[i]); if (d > PLACE_TOLERANCE_M) return gap(`its sources place its ${i ? 'last' : 'first'} end ${Math.round(d)} m apart`); }
    return { ok: placed.find((p) => p.status === 'stated') ?? placed[0] };
  }

  /** A box given by its four sides. The sides of a grid box are not straight in degrees, so each is cut into pieces. */
  private area(entity: string): Outcome<Spatial> {
    const w = this.all(entity, 'west')[0], [e, s, n] = ['east', 'south', 'north'].map((p) => this.all(entity, p).find((c) => c.doc_id === w.doc_id));
    if (!e || !s || !n) return gap('no single source gives all four of its sides');
    if (Number(w.value) >= Number(e.value) || Number(s.value) >= Number(n.value)) return gap('its sides are the wrong way round');
    const at = (x: number, y: number) => this.point(entity, { ...w, value: x, raw: String(x) }, { ...s, value: y, raw: String(y) }), [x0, x1, y0, y1] = [w, e, s, n].map((c) => Number(c.value));
    const ring: Array<[number, number]> = [], corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]], mid = at((x0 + x1) / 2, (y0 + y1) / 2);
    if ('gap' in mid) return mid;
    for (let i = 0; i < 4; i++) for (let k = 0; k < 8; k++) { const q = at(corners[i][0] + (corners[i + 1][0] - corners[i][0]) * k / 8, corners[i][1] + (corners[i + 1][1] - corners[i][1]) * k / 8); if ('gap' in q) return q; ring.push(q.ok.p); }
    const { sys, accuracy_m } = mid.ok;
    return { ok: { shape: { type: 'Polygon', coordinates: [[...ring, ring[0]]] }, as_ingested: { latitude: `${s.raw} to ${n.raw}`, longitude: `${w.raw} to ${e.raw}`, crs: sys.raw }, crs: sys.crs, wgs84: mid.ok.p, accuracy_m, status: sys.status, basis: sys.basis, source: { doc_id: w.doc_id, locator: w.locator } } };
  }

  /** The part of its line a section covers, left side first. */
  private stretch(f: SectionScale): Outcome<Spatial> {
    const line = this.spatial(entityId(f.line));
    if ('gap' in line) return gap(`${f.line.name}: ${line.gap}`);
    const { shape, shots, length_km } = line.ok;
    if (shape.type !== 'LineString' || !shots) return gap(`no source gives the shot numbers of ${f.line.name}`);
    const all = shots.last - shots.first, whole = f.length_km !== null && Math.abs(f.length_km - length_km!) < length_km! * WHOLE, read = sides(f, [shots.first, shots.last], whole);
    if (!read) return gap(whole ? 'it covers its whole line, but too few of its shot numbers can be read to say which way round' : 'too few of the shot numbers along it can be read');
    const { left, right, off } = read, a = (left - shots.first) / all, b = (right - shots.first) / all, km = Math.abs(a - b) * length_km!;
    if (!whole && f.length_km !== null && Math.abs(f.length_km - km) > Math.max(1, km * 0.03)) return gap(`its caption says ${f.length_km} km, but shots ${Math.round(left)} to ${Math.round(right)} are ${km.toFixed(1)} km apart`);
    const [p, q] = shape.coordinates, from = along(p, q, a), to = along(p, q, b);
    return { ok: { ...line.ok, shape: { type: 'LineString', coordinates: [from, to] }, wgs84: along(from, to, 0.5), shots: { first: Math.round(left), last: Math.round(right) }, length_km: round(km, 1), within_km: round(Math.abs(off / all) * length_km!, 1), status: 'inferred' } };
  }

  /** Depths from sea level, when something says that they are: the owner's answer, a rule for the collection, or the profile. */
  private below({ top, bottom }: { top: number; bottom: number }, doc: DocRecord, usual: string | null | undefined, none: string): Outcome<Vertical> {
    const said = answerTo(doc, 'depth-origin'), rule = this.rules.depthsFor(doc.collection), from = said?.value ?? rule?.from ?? usual;
    if (!from) return gap(none);
    if (from !== 'sea level') return gap(`its depths are measured from ${from} (${basisOf(said!)}), and only depths from sea level can be placed yet`);
    const basis = said ? basisOf(said) : rule ? `approved for this collection by ${rule.by} on ${rule.at.slice(0, 10)}` : undefined;
    return { ok: { top, bottom, unit: 'm', reference: 'TVDSS', measured_from: { elevation: 0, unit: 'm', datum: from }, status: 'inferred', ...(basis ? { basis: `what depths are measured from: ${basis}` } : {}) } };
  }

  vertical(e: Evidence): Outcome<Vertical> {
    const f = e.figure?.section ?? e.surface, doc = this.docs.get(e.doc_id)!;
    if (f?.axis === 'two-way time') return { ok: { top: f.top, bottom: f.bottom, unit: 's', reference: 'TWT', measured_from: null, status: 'stated' } };
    if (e.surface) return this.below(e.surface, doc, this.rules.profile.surface_depths_from, 'the file doesn\'t say what its depths are measured from');
    if (f) return this.below(f, doc, this.rules.profile.documents.find((d) => d.type === doc.type)?.section_depths_from, 'its depth axis doesn\'t say what depths are measured from');
    if (e.figure) return gap(e.figure.no_scale ?? 'it has no depth scale');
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
    const said = answerTo(this.docs.get(e.doc_id), curveQuestion(e.measure.mnemonic)), family = said && this.rules.profile.curves[said.value];
    const c = this.rules.curve(e.measure.mnemonic) ?? (family ? { variable: said.value, label: family.label, nature: family.nature, approved: true, basis: `meaning ${basisOf(said)}` } : null);
    if (!c) return gap(`${e.measure.mnemonic} is not a curve name we know yet`);
    const { unit, count, min, max, mean } = e.measure;
    return { ok: { variable: c.variable, label: c.label, unit, nature: c.nature, count, min, max, mean, status: c.approved ? 'inferred' : 'stated', ...('basis' in c ? { basis: c.basis } : {}) } };
  }

  /** Null when it fails the two interfaces everything needs: such an item is never returned. */
  resolve(e: Evidence): Resolved | null {
    const doc = this.docs.get(e.doc_id);
    if (!doc || !e.locator) return null;                                            // Citable
    if (!doc.access.country || (doc.access.scope === 'private' && !doc.access.owner)) return null; // Governed
    const r: Resolved = {
      id: e.id, doc_id: e.doc_id, source_name: doc.source_name, type: e.type, section: e.section, text: e.text, locator: e.locator, entities: e.entities, access: doc.access,
      interfaces: ['Citable', 'Governed'], gaps: [], spatial: null, vertical: null, temporal: null, measured: null, figure: e.figure ?? null, ...(e.surface ? { surface: e.surface } : {}),
    };
    const can = this.supports(e.type);
    const put = <T>(name: InterfaceName, o: Outcome<T>): T | null => { if ('ok' in o) { r.interfaces.push(name); return o.ok; } r.gaps.push({ interface: name, reason: o.gap }); return null; };
    if (can.includes('Spatial')) r.spatial = put('Spatial', e.figure?.section ? this.stretch(e.figure.section) : e.about ? this.spatial(entityId(e.about)) : gap(e.figure ? 'it is not about one line, well or area' : 'it is not about one well'));
    if (can.includes('Vertical')) r.vertical = put('Vertical', this.vertical(e));
    if (can.includes('Temporal')) r.temporal = put('Temporal', this.temporal(e));
    if (can.includes('Measured')) r.measured = put('Measured', this.measured(e));
    return r;
  }
}

/**
 * The shot numbers at a section's two sides, and by how many shots they may be off. Null if they can't be settled.
 * Some numbers read along a section are wrong, so they must bear each other out. On a section of its whole line, the
 * scale has round steps between ticks and starts and stops about where the line does. Of those that fit, the one most
 * ticks agree with is taken, then the one that sits most evenly on the line; others nearly as good give the margin.
 * If as many ticks agree with it running the other way, it isn't settled. Without the whole line, three ticks must be on one straight line.
 */
export function sides(f: SectionScale, [first, last]: [number, number], whole: boolean): { left: number; right: number; off: number } | null {
  const all = Math.abs(last - first), on = (s: number) => (s - first) / (last - first), fits = (l: number, r: number) => { const [a, b] = [on(l), on(r)].sort((x, y) => x - y); return a > -MARGIN && b < 1 + MARGIN && (!whole || (a < MARGIN && b > 1 - MARGIN)); };
  const scales = (from: Array<[number, number]>, near: number) => from.filter(([l, slope]) => fits(l, l + slope)).map(([l, slope]) => ({ l, r: l + slope, uneven: Math.abs(on(l) + on(l + slope) - 1), n: new Set(f.shots.filter((s) => Math.abs(s.shot - l - slope * s.at) <= near * Math.abs(slope)).map((s) => s.at)).size })).sort((a, b) => b.n - a.n || a.uneven - b.uneven);
  if (whole && f.tick) {
    const rough = all * f.tick, size = 10 ** Math.floor(Math.log10(rough)), by = [1, 2, 2.5, 3, 4, 5, 6, 7.5, 8, 10].map((m) => m * size).sort((a, b) => Math.abs(a - rough) - Math.abs(b - rough))[0], slope = by / f.tick;
    const [best, ...rest] = scales(f.shots.flatMap((s) => [slope, -slope].map((k): [number, number] => [s.shot - k * s.at, k])), 0.025 * f.tick), rivals = best ? rest.filter((s) => s.n >= best.n / 2 && s.r > s.l === best.r > best.l) : [];
    if (best && !rest.some((s) => s.n >= best.n && s.r > s.l !== best.r > best.l)) return { left: best.l, right: best.r, off: Math.max(by * 0.05, ...rivals.map((s) => Math.abs(s.l - best.l))) };
  }
  const pairs = f.shots.flatMap((p) => f.shots.flatMap((q): Array<[number, number]> => { const k = (q.shot - p.shot) / (q.at - p.at); return q.at - p.at > 0.05 && k ? [[p.shot - k * p.at, k]] : []; })), best = scales(pairs, 0.006)[0];
  return !whole && best?.n >= 3 ? { left: best.l, right: best.r, off: Math.abs(best.r - best.l) * 0.006 } : null;
}
