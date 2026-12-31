/**
 * Earthquakes around a disposal well, from the whole saved catalog and never from the few events a report cites:
 * a count of chosen events is a count of choices. Nothing here says what caused an earthquake. Pure.
 */
import { haversineKm, REGION, type Catalog, type Earthquake } from '../../lib/usgs';
import type { TimeSeries } from '../../lib/ontology';
import { num, ticks } from '../figures';
import type { Mark } from '../model';
import { BLUE, dot, FT_PER_KM, INK, line, ORANGE, plural, SOFT, text, W, WASH, WHITE, whole, type Exhibit, type FigureExhibit, type Refusal, type TableExhibit } from './exhibit';

/** Texas asks for past earthquakes within this distance of a proposed disposal well: 100 square miles, 16 TAC 3.9(3)(B). */
export const RULE_9_KM = 9.08;
/** The worst case is the absolute depth error Lomax and Savvaidis (2019) found around one station there. Otherwise: location errors TexNet reported for the Delaware Basin with all its stations, 2017-18 (Savvaidis et al. 2019, p. 10). Not these events' own. */
export const PUBLISHED = { horizontal_km: 1.5, depth_km: 3, worst_depth_km: 5, where: 'Savvaidis and others (2019), for the Delaware Basin in 2017-18' };

export interface Event extends Earthquake { km: number; t: number; magnitude: number; depth: 'located' | 'shared' | 'missing' }
export interface Sample {
  place: string; latitude: number; longitude: number; radius_km: number; from: number; to: number; min_magnitude: number; as_of: string;
  events: Event[];              // oldest first
  left_out: number;             // inside the circle but with no magnitude or time
  shared_depths: number[];      // exact depths too common to be measurements
  covered: boolean;             // the catalog holds the whole circle
}

/**
 * Depths that look set, not measured: USGS's usual 5, 10 and 33 km, and any exact depth held by at least 3% of the
 * whole catalog and 20 events. The 3% is our choice. In the copy of 28 December 2026 one depth, 6.0999 km, has 12%
 * and no other passes 1.3%; those smaller piles look like steps in the locating program's grid.
 */
export function sharedDepths(all: ReadonlyArray<Pick<Earthquake, 'depth_km'>>): number[] {
  const n = new Map<number, number>();
  for (const { depth_km: d } of all) if (d !== null) n.set(d, (n.get(d) ?? 0) + 1);
  return [...n].filter(([d, c]) => [5, 10, 33].includes(d) || c >= Math.max(20, all.length * 0.03)).map(([d]) => d).sort((a, b) => a - b);
}

export function around(catalog: Catalog, at: { place: string; latitude: number; longitude: number }, radius_km = RULE_9_KM): Sample {
  const to = Date.parse(catalog.as_of), from = to - REGION.days * 86_400_000, shared = sharedDepths(catalog.earthquakes);
  const inside = catalog.earthquakes.map((q) => ({ q, km: haversineKm(at.latitude, at.longitude, q.latitude, q.longitude) })).filter((x) => x.km <= radius_km);
  const events = inside.flatMap(({ q, km }): Event[] => (q.magnitude === null || !q.occurred_at ? [] : [{ ...q, km, t: Date.parse(q.occurred_at), magnitude: q.magnitude, depth: q.depth_km === null ? 'missing' : shared.includes(q.depth_km) ? 'shared' : 'located' }])).sort((a, b) => a.t - b.t);
  const dLat = radius_km / 111.2, dLon = dLat / Math.cos((at.latitude * Math.PI) / 180);
  const covered = at.latitude - dLat >= REGION.south && at.latitude + dLat <= REGION.north && at.longitude - dLon >= REGION.west && at.longitude + dLon <= REGION.east;
  return { ...at, radius_km, from, to, min_magnitude: REGION.min_magnitude, as_of: catalog.as_of, events, left_out: inside.length - events.length, shared_depths: shared, covered };
}

const date = (t: number) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const scope = (s: Sample) => `Every catalogued event of M${s.min_magnitude} and up within ${s.radius_km} km of ${s.place}, ${date(s.from)} to ${date(s.to)}.${s.covered ? '' : ' Part of this circle is outside the saved catalog, so events there are missing.'}`;
const kinds = (es: ReadonlyArray<Event>) => { const n = new Map<string, number>(); for (const e of es) { const k = e.magnitude_type ?? 'not stated'; n.set(k, (n.get(k) ?? 0) + 1); } return [...n].sort((a, b) => b[1] - a[1]); };
const none = (s: Sample, title: string, cites: number[]): Refusal => ({ kind: 'refused', title, why: `The catalog has no event of M${s.min_magnitude} or more within ${s.radius_km} km of ${s.place} from ${date(s.from)} to ${date(s.to)}.${s.covered ? '' : ' Part of the circle is outside the saved catalog.'} Smaller events aren't in it, so this doesn't mean there were none.`, needs: `A catalog that goes below M${s.min_magnitude}, such as TexNet's own.`, cites });

// ---- Magnitude and frequency

export const LEAST = 200;
export interface Frequency { mc: number; peak: number; peak_at_cut: boolean; b: number; sigma: number; a: number; n: number; type: string; bins: Array<{ m: number; n: number; up: number }> }
/**
 * Magnitudes in tenths, one magnitude type. Completeness: the fullest bin plus 0.2 (maximum curvature, corrected),
 * then raised until b holds steady over the next half magnitude (Cao and Gao's test). b: Aki's maximum likelihood with Utsu's half-bin
 * correction. Its error: Shi and Bolt. Returns why not, when it can't be done.
 */
export function frequency(s: Pick<Sample, 'events' | 'min_magnitude'>): Frequency | string {
  const type = kinds(s.events)[0]?.[0] ?? '', ms = s.events.filter((e) => (e.magnitude_type ?? 'not stated') === type).map((e) => Math.round(e.magnitude * 10));
  if (ms.length < LEAST) return `There are ${plural(ms.length, 'event')} of one magnitude type, and this needs at least ${LEAST} above completeness.`;
  const lo = Math.min(...ms), hi = Math.max(...ms), count = (m: number) => ms.filter((x) => x === m).length;
  const bins = Array.from({ length: hi - lo + 1 }, (_, i) => ({ m: (lo + i) / 10, n: count(lo + i), up: ms.filter((x) => x >= lo + i).length }));
  const peak = lo + bins.reduce((best, x, i) => (x.n > bins[best].n ? i : best), 0);
  const fit = (c: number) => {
    const use = ms.filter((m) => m >= c).map((m) => m / 10), n = use.length, mean = use.reduce((x, y) => x + y, 0) / n;
    const b = Math.LOG10E / (mean - (c / 10 - 0.05));
    return { n, b, sigma: 2.3 * b * b * Math.sqrt(use.reduce((x, m) => x + (m - mean) ** 2, 0) / (n * (n - 1))) };
  };
  for (let c = peak + 2; ; c++) {
    const f = fit(c);
    if (f.n < LEAST) return `Above any magnitude where the catalog looks complete there are fewer than ${LEAST} events, too few for a slope worth quoting.`;
    const next = [1, 2, 3, 4, 5].map((k) => fit(c + k));
    if (next.every((x) => x.n >= 30) && Math.abs(next.reduce((x, y) => x + y.b, 0) / 5 - f.b) < f.sigma)
      return { mc: c / 10, peak: peak / 10, peak_at_cut: peak <= Math.round(s.min_magnitude * 10), b: f.b, sigma: f.sigma, a: Math.log10(f.n) + (f.b * c) / 10, n: f.n, type, bins };
  }
}

export function frequencyFigure(s: Sample, cites: number[]): Exhibit {
  const title = `Magnitude and frequency, ${s.place}`;
  if (!s.events.length) return none(s, title, cites);
  const f = frequency(s);
  if (typeof f === 'string') return { kind: 'refused', title, why: `No b-value is given. ${f}`, needs: 'More events of one magnitude type: a longer window, a wider circle, or a catalog that goes to smaller magnitudes.', cites };
  const H = 270, x0 = 48, x1 = W - 12, y0 = 34, y1 = H - 34, lo = f.bins[0].m, hi = Math.max(lo + 1, f.bins.at(-1)!.m) + 0.1, top = Math.ceil(Math.log10(f.bins[0].up) + 0.05);
  const X = (m: number) => x0 + ((m - lo + 0.1) / (hi - lo + 0.1)) * (x1 - x0), Y = (n: number) => y1 - (Math.log10(n) / top) * (y1 - y0), marks: Mark[] = [];
  for (let p = 0; p <= top; p++) marks.push(line(x0, Y(10 ** p), x1, Y(10 ** p)), text(x0 - 6, Y(10 ** p) + 3, whole(10 ** p), { anchor: 'end' }));
  for (const m of ticks(lo, hi, 7)) marks.push(text(X(m), y1 + 14, m.toFixed(1), { anchor: 'middle' }));
  marks.push(text((x0 + x1) / 2, H - 6, `Magnitude (${f.type})`, { anchor: 'middle' }));
  marks.push(line(X(f.mc), y0, X(f.mc), y1, SOFT, 1, true), text(X(f.mc) + 5, y1 - 6, `Complete from about M${f.mc.toFixed(1)}`, { ink: INK }));
  const end = Math.min(hi, f.a / f.b); // where the line reaches one event
  for (const b of f.bins) if (b.n) marks.push(dot(X(b.m), Y(b.n), 3, SOFT), dot(X(b.m), Y(b.n), 1.8, WHITE));
  for (const b of f.bins) marks.push(dot(X(b.m), Y(b.up), 3, ORANGE, `M${b.m.toFixed(1)} and up: ${b.up}`));
  marks.push(line(X(f.mc), Y(10 ** (f.a - f.b * f.mc)), X(end), Y(10 ** (f.a - f.b * end)), INK, 1.5));
  marks.push(text(x0 - 6, 12, 'Events', { anchor: 'end' }), dot(x0 + 6, 9, 3, ORANGE), text(x0 + 14, 12, 'M and up'), dot(x0 + 92, 9, 3, SOFT), dot(x0 + 92, 9, 1.8, WHITE), text(x0 + 100, 12, 'M only'), line(x0 + 166, 9, x0 + 184, 9, INK, 1.5), text(x0 + 190, 12, `b = ${f.b.toFixed(2)} +/- ${f.sigma.toFixed(2)}, ${whole(f.n)} events`, { ink: INK, bold: true }));
  return {
    kind: 'figure', title, cites, drawing: { width: W, height: H, marks },
    caption: `${scope(s)} The slope, b, is ${f.b.toFixed(2)} ± ${f.sigma.toFixed(2)} from ${whole(f.n)} ${f.type} events of M${f.mc.toFixed(1)} and up. Aftershocks and swarms are included. A b-value doesn't show what caused the events.`,
    alt: `Event counts by magnitude on a log scale; b is ${f.b.toFixed(2)}, complete from about M${f.mc.toFixed(1)}.`,
    method: `Completeness is the fullest 0.1 bin plus 0.2, raised until b is steady over the next 0.5.${f.peak_at_cut ? ` The fullest bin is where the saved catalog is cut off (M${s.min_magnitude}), so completeness may be better than this; it isn't measured below that.` : ''} b is the maximum-likelihood value with a half-bin correction. Only ${f.type} magnitudes are used, because types don't mix${s.events.length > f.bins[0].up ? ` (${plural(s.events.length - f.bins[0].up, 'event')} left out)` : ''}.`,
    units: `Magnitude, ${f.type}. Counts for the whole window, not per year.`,
    uncertainty: `The ± is one standard error (Shi and Bolt), which is known to run small. It leaves out magnitude errors, changes in completeness over time, and the choice of circle.`,
  };
}

// ---- Time

function axis(marks: Mark[], X: (t: number) => number, s: Sample, y0: number, y1: number, label: boolean) {
  const a = new Date(s.from); let dated = false; // the year on the first label and each January
  for (let k = 1; ; k++) {
    const t = Date.UTC(a.getUTCFullYear(), a.getUTCMonth() + k, 1), m = new Date(t).getUTCMonth();
    if (t > s.to) break;
    if (m % 3) continue;
    marks.push(line(X(t), y0, X(t), y1));
    if (label) { marks.push(text(X(t), y1 + 13, new Date(t).toLocaleDateString('en-GB', { month: 'short', ...(m && dated ? {} : { year: 'numeric' }), timeZone: 'UTC' }), { anchor: 'middle' })); dated = true; }
  }
}

/** Magnitudes, the running count, and injection, each on its own axis and all on one time scale. */
export function timeline(s: Sample, cites: number[], injection?: { series: TimeSeries; synthetic: boolean; name: string; cites: number[] }): Exhibit {
  const title = `Earthquakes over time, ${s.place}`;
  if (!s.events.length) return none(s, title, cites);
  const f = frequency(s), floor = typeof f === 'string' ? s.min_magnitude : f.mc, counted = s.events.filter((e) => e.magnitude >= floor - 1e-9);
  const x0 = 52, x1 = W - 10, X = (t: number) => x0 + ((t - s.from) / (s.to - s.from)) * (x1 - x0), marks: Mark[] = [];
  const panel = (y0: number, h: number, max: number, min: number, name: string, unit: string, last: boolean) => {
    const y1 = y0 + h, Y = (v: number) => y1 - ((v - min) / (max - min)) * h;
    marks.push(text(x0, y0 - 9, name, { ink: INK, bold: true, size: 10 }), text(x0 - 6, y0 - 9, unit, { anchor: 'end' }));
    for (const v of ticks(min, max, h > 110 ? 5 : 3)) marks.push(line(x0, Y(v), x1, Y(v)), text(x0 - 6, Y(v) + 3, v >= 10_000 ? `${num(v / 1000)}K` : num(v), { anchor: 'end' }));
    axis(marks, X, s, y0, y1, last);
    return Y;
  };
  const max = Math.max(...s.events.map((e) => e.magnitude)), A = 24, B = 206;
  const Y = panel(A, 140, Math.ceil((max + 0.2) * 2) / 2, Math.floor(s.min_magnitude), 'Magnitude of each event', 'M', false);
  const big = [...s.events].sort((a, b) => b.magnitude - a.magnitude).slice(0, 3), taken: number[][] = [];
  for (const e of s.events) if (!big.includes(e)) marks.push(dot(X(e.t), Y(e.magnitude), 1.7, ORANGE));
  for (const e of big) {
    const x = X(e.t), y = Y(e.magnitude), t = `M${e.magnitude.toFixed(1)}, ${date(e.t)}`, wide = t.length * 6;
    marks.push(dot(x, y, 4.5, WHITE), dot(x, y, 3.3, ORANGE, `${t}, ${e.id}`));
    // Right of its mark or left, wherever it touches no other large event or its label; otherwise it goes unlabelled.
    const side = [[x + 6, x + 8 + wide], [x - 8 - wide, x - 6]].find(([l, r]) => l >= x0 && r <= x1 && taken.every((o) => o[0] > r || o[1] < l || Math.abs(o[2] - y) >= 11) && big.every((o) => o === e || X(o.t) + 5 < l || X(o.t) - 5 > r || Math.abs(Y(o.magnitude) - y) >= 9));
    if (side) { const right = side[0] > x; marks.push(text(right ? x + 8 : x - 8, y + 3, t, { ink: INK, anchor: right ? 'start' : 'end' })); taken.push([...side, y]); }
  }
  const C = panel(B, 84, Math.max(1, counted.length) * 1.05, 0, `Running count, M${floor.toFixed(1)} and up${typeof f === 'string' ? ' (completeness not established)' : ''}`, 'events', !injection);
  const steps: Array<[number, number]> = [[x0, C(0)]];
  counted.forEach((e, i) => steps.push([X(e.t), C(i)], [X(e.t), C(i + 1)]));
  marks.push({ kind: 'poly', points: [...steps, [x1, C(counted.length)]], stroke: ORANGE, width: 1.6 });
  let H = B + 84 + 24;
  if (injection) {
    const P = 332, pts = injection.series.points.map((p) => { const d = new Date(`${p.t.slice(0, 10)}T00:00:00Z`); return { a: Math.max(s.from, d.getTime()), b: Math.min(s.to, Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)), v: p.v }; }).filter((p) => p.b > p.a);
    const V = panel(P, 84, Math.max(1, ...pts.map((p) => p.v)) * 1.05, 0, `Injection by month, ${injection.name}${injection.synthetic ? ' (SYNTHETIC)' : ''}`, 'bbl', true);
    for (const p of pts) if (p.v) marks.push({ kind: 'rect', x: X(p.a) + 0.8, y: V(p.v), w: Math.max(1, X(p.b) - X(p.a) - 1.6), h: V(0) - V(p.v), fill: BLUE });
    H = P + 84 + 24;
  }
  return {
    kind: 'figure', title, cites: [...new Set([...cites, ...(injection?.cites ?? [])])].sort((a, b) => a - b), drawing: { width: W, height: H, marks },
    caption: `${scope(s)} ${plural(s.events.length, 'event')}, the largest M${max.toFixed(1)}.${injection?.synthetic ? ' The injection history is synthetic, invented for the demonstration, so it can\'t be compared with the real earthquakes. The panel shows how a real one would look.' : injection ? ' The panels share a time scale and nothing more: rising together doesn\'t show cause.' : ''}`,
    alt: `Magnitudes and running count of ${s.events.length} events${injection ? `, above monthly injection${injection.synthetic ? ' (synthetic)' : ''}` : ''}.`,
    method: `The running count starts at M${floor.toFixed(1)}${typeof f === 'string' ? ', the catalog\'s cut-off' : ', where the catalog looks complete'}, so a change in what the network could detect isn't read as a change in activity. Aftershocks are not removed.${injection ? ' One well only: other wells inject nearby, and pressure can arrive months or years later.' : ''}`,
    units: `Magnitude as catalogued (${kinds(s.events).map(([k, n]) => `${k} ${n}`).join(', ')}). Time in UTC.${injection ? ' Injection in barrels a month.' : ''}`,
    uncertainty: 'Magnitude errors aren\'t in the saved catalog. An event near the edge of the circle may belong on the other side of it.',
  };
}

// ---- Depth

/** Distance from the well against depth, at one scale both ways, with the injection interval. Depths that aren't measurements are counted, not drawn. */
export function depthSection(s: Sample, interval: { top_ft: number; bottom_ft: number; name: string; cites: number[] }, cites: number[]): Exhibit {
  const title = `Earthquake depth and the injection interval, ${s.place}`, at = [...new Set([...cites, ...interval.cites])].sort((a, b) => a - b);
  if (!s.events.length) return none(s, title, at);
  const es = s.events.filter((e) => e.depth === 'located'), shared = s.events.filter((e) => e.depth === 'shared'), missing = s.events.length - es.length - shared.length;
  if (!es.length) return { kind: 'refused', title, why: `None of the ${plural(s.events.length, 'event')} has a depth that looks measured.`, needs: 'Relocated depths with their errors.', cites: at };
  if (!(interval.bottom_ft > interval.top_ft)) return { kind: 'refused', title, why: 'The injection interval has no usable top and bottom.', needs: 'The permitted interval.', cites: at };
  const top = interval.top_ft / FT_PER_KM, bottom = interval.bottom_ft / FT_PER_KM, up = Math.min(0, Math.floor(Math.min(...es.map((e) => e.depth_km!)))), down = Math.ceil(Math.max(bottom, ...es.map((e) => e.depth_km!)) + 0.3);
  const x0 = 44, y0 = 48, k = Math.min(256 / s.radius_km, 400 / (down - up)), xs = x0 + s.radius_km * k, y1 = y0 + (down - up) * k, h0 = xs + 58, h1 = W - 10, X = (km: number) => x0 + km * k, Y = (d: number) => y0 + (d - up) * k, marks: Mark[] = [];
  for (const [a, b] of [[x0, xs], [h0, h1]]) marks.push({ kind: 'rect', x: a, y: Y(top), w: b - a, h: Math.max(1.5, Y(bottom) - Y(top)), fill: WASH });
  for (const d of ticks(up, down, 8)) marks.push(line(x0, Y(d), xs, Y(d)), line(h0, Y(d), h1, Y(d)), text(x0 - 6, Y(d) + 3, num(d), { anchor: 'end' }));
  for (const d of ticks(0, s.radius_km, 5)) marks.push(line(X(d), y0, X(d), y1), text(X(d), y1 + 13, num(d), { anchor: 'middle' }));
  marks.push(line(x0, Y(top), x0, Y(bottom), BLUE, 5), line(x0, Y(Math.max(0, up)), x0, Y(top), INK, 1.5));
  for (const e of [...es].sort((a, b) => a.magnitude - b.magnitude)) { const r = 1.4 + 0.9 * Math.max(0, e.magnitude - 1.5); if (r > 2.6) marks.push(dot(X(e.km), Y(e.depth_km!), r + 1, WHITE)); marks.push(dot(X(e.km), Y(e.depth_km!), r, ORANGE, r > 2.6 ? `M${e.magnitude.toFixed(1)}, ${e.id}` : undefined)); }
  // How far a depth may be out, drawn at the figure's own scale beside the points it applies to.
  const mid = [...es].map((e) => e.depth_km!).sort((a, b) => a - b)[Math.floor(es.length / 2)], ux = xs + 29, a = Math.max(up, mid - PUBLISHED.depth_km), b = Math.min(down, mid + PUBLISHED.depth_km);
  marks.push(line(ux, Y(a), ux, Y(b), INK, 1.5), line(ux - 5, Y(a), ux + 5, Y(a), INK, 1.5), line(ux - 5, Y(b), ux + 5, Y(b), INK, 1.5), ...['error', `+/-${PUBLISHED.depth_km} km`].map((t, i) => text(ux, a > up + 1 ? Y(a) - 17 + i * 11 : Y(b) + 13 + (1 - i) * 11, t, { anchor: 'middle', ink: INK, bold: true })));
  const bins = new Map<number, number>(); for (const e of es) { const i = Math.floor(e.depth_km! * 2); bins.set(i, (bins.get(i) ?? 0) + 1); }
  const most = Math.max(...bins.values());
  for (const [i, n] of bins) marks.push({ kind: 'rect', x: h0, y: Y(i / 2) + 0.7, w: (n / most) * (h1 - h0), h: k / 2 - 1.4, fill: ORANGE });
  marks.push(line(h0, y0, h0, y1, SOFT), text(h1, y1 + 13, whole(most), { anchor: 'end' }), text(h0, y1 + 13, '0', { anchor: 'middle' }));
  marks.push({ kind: 'rect', x: 4, y: 4, w: 14, h: 9, fill: WASH }, line(4, 4, 4, 13, BLUE, 3), text(24, 12, `Injection interval, ${whole(interval.top_ft)} to ${whole(interval.bottom_ft)} ft`, { ink: INK, bold: true }));
  if (shared.length + missing) marks.push(text(24, 24, `Not drawn: ${plural(shared.length + missing, 'event')} with no measured depth`));
  marks.push(text(4, 38, 'Depth (km)'), text(xs, 38, 'Events by distance from the well', { anchor: 'end' }), text(h1, 38, 'Events by depth', { anchor: 'end' }), text((x0 + xs) / 2, y1 + 27, 'Distance from the well (km)', { anchor: 'middle' }), text((h0 + h1) / 2, y1 + 27, 'Events per 0.5 km', { anchor: 'middle' }));
  const below = (error: number) => es.filter((e) => e.depth_km! - error > bottom).length, deeper = below(PUBLISHED.depth_km);
  return {
    kind: 'figure', title, cites: at, drawing: { width: W, height: y1 + 36, marks },
    caption: `${scope(s)} Same scale across and down. ${whole(deeper)} of the ${plural(es.length, 'drawn event')} ${deeper === 1 ? 'is' : 'are'} deeper than the interval by more than the ${PUBLISHED.depth_km} km error, and ${whole(below(PUBLISHED.worst_depth_km))} by more than ${PUBLISHED.worst_depth_km} km, the largest error we found published for this basin.${deeper < es.length ? ` The other ${whole(es.length - deeper)} can't be told apart from it by depth.` : ''}`,
    alt: `Section of ${es.length} earthquakes by distance and depth, with the injection interval from ${interval.top_ft} to ${interval.bottom_ft} feet.`,
    method: `Straight-line distance over the ground from the well's surface location, whatever the direction, so this isn't a slice through the earth and can't show a fault. A flat row of events is more likely the locating program than the rock.${shared.length ? ` ${plural(shared.length, 'event')} ${shared.length === 1 ? 'has' : 'have'} a depth of exactly ${[...new Set(shared.map((e) => e.depth_km!))].sort((a, b) => a - b).join(' or ')} km. That is probably set by the locating program, not measured: it is one of USGS's usual set depths, or too many events in the catalog share it.` : ''}${missing ? ` ${plural(missing, 'event')} ${missing === 1 ? 'has' : 'have'} no depth.` : ''}`,
    units: 'Kilometres. The interval is converted from feet.',
    uncertainty: `The depths aren't on one datum. The interval is measured down the hole from the surface; USGS says an event's depth may be from sea level, the geoid or the stations' average height, and doesn't say which. In the Delaware Basin the ground is roughly 0.8 to 1 km above sea level, so events may be that much deeper below ground than drawn. The ±${PUBLISHED.depth_km} km is from ${PUBLISHED.where}; Lomax and Savvaidis (2019) found up to ${PUBLISHED.worst_depth_km} km in part of the basin. These events' own errors aren't in the saved catalog.`,
  };
}

// ---- Tables

export function largest(s: Sample, cites: number[], n = 10): Exhibit {
  const title = `Largest earthquakes near ${s.place}`;
  if (!s.events.length) return none(s, title, cites);
  const rows = [...s.events].sort((a, b) => b.magnitude - a.magnitude || b.t - a.t).slice(0, n);
  return {
    kind: 'table', title, cites, caption: `${scope(s)} The ${rows.length === s.events.length ? `${plural(rows.length, 'event')}, largest first` : `${rows.length} largest of ${whole(s.events.length)}`}.`,
    columns: [{ name: 'Date and time (UTC)' }, { name: 'Magnitude', right: true }, { name: 'Type' }, { name: 'Distance (km)', right: true }, { name: 'Depth (km)', right: true }, { name: 'Review' }, { name: 'USGS event' }],
    rows: rows.map((e) => [e.occurred_at!.slice(0, 16).replace('T', ' '), e.magnitude.toFixed(1), e.magnitude_type ?? 'not stated', e.km.toFixed(1), e.depth === 'missing' ? 'none' : `${e.depth_km!.toFixed(1)}${e.depth === 'shared' ? ' (probably set)' : ''}`, e.review_status ?? 'not stated', e.id]),
    method: 'Distance over the ground from the well\'s surface location to the epicentre.', units: 'Kilometres; magnitude in the type given.',
    uncertainty: `Published errors are about ${PUBLISHED.horizontal_km} km across and ${PUBLISHED.depth_km} km in depth (${PUBLISHED.where}).`,
  };
}

/** What a seismologist asks before reading any chart. */
export function catalogQuality(s: Sample, cites: number[]): TableExhibit {
  const f = frequency(s), es = s.events, shared = es.filter((e) => e.depth === 'shared').length, reviewed = es.filter((e) => e.review_status === 'reviewed').length, near = es.reduce<Event | null>((a, e) => (!a || e.km < a.km ? e : a), null);
  const always = ['Catalog', 'Area and time', 'Events'], rows: string[][] = [
    ['Catalog', `USGS ComCat, copied ${date(Date.parse(s.as_of))}`],
    ['Area and time', `${s.radius_km} km around ${s.place}; ${date(s.from)} to ${date(s.to)}${s.covered ? '' : '; part of the circle isn\'t covered'}`],
    ['Events', `${whole(es.length)} of M${s.min_magnitude} and up; ${es.filter((e) => e.magnitude >= 3).length} of M3 and up${s.left_out ? `; ${s.left_out} more have no magnitude or time` : ''}`],
    ['Nearest', near ? `${near.km.toFixed(1)} km (${near.id}, M${near.magnitude.toFixed(1)})` : 'none'],
    ['Magnitude type', kinds(es).map(([k, n]) => `${k}: ${whole(n)}`).join('; ') || 'none'],
    ['Complete from', typeof f === 'string' ? `Not established. ${f}` : `About M${f.mc.toFixed(1)}${f.peak_at_cut ? ', or lower: the copy stops at the magnitude where it is fullest' : ''}`],
    ['Reviewed by a person', `${whole(reviewed)} of ${whole(es.length)}`],
    ['Depths that look set, not measured', shared ? `${whole(shared)} of ${whole(es.length)}` : 'none found'],
    ['Depth measured from', 'Not stated for these events (sea level, geoid or station height)'],
    ['Each event\'s own location error', 'Not in the saved copy'],
    ['Aftershocks', 'Included, not separated'],
  ];
  return { kind: 'table', title: `How good the earthquake data is, ${s.place}`, caption: 'Read this before the charts.', cites, columns: [{ name: 'Check' }, { name: 'Answer' }], rows: es.length ? rows : rows.filter((r) => always.includes(r[0])), method: 'Counted from every event in the circle, not only the ones cited.', units: 'As stated in each row.', uncertainty: 'A set depth is inferred from how many events share it exactly; the catalog doesn\'t say.' };
}
