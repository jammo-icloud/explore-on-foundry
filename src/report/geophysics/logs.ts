/** Well logs: whether the file can be trusted, the curves at a true depth scale, and what formation tops say. Pure. */
import type { LasReading } from '../../components/well-log/las';
import type { FormationTop } from '../../lib/ontology';
import { num, ticks } from '../figures';
import type { Mark } from '../model';
import { BLUE, INK, line, plural, SOFT, text, W, WASH, whole, type Exhibit, type TableExhibit } from './exhibit';

const range = (v: ReadonlyArray<number>): [number, number] => v.reduce(([a, b], x) => [Math.min(a, x), Math.max(b, x)], [Infinity, -Infinity]);
const has = (v: Array<number | null>) => v.filter((x): x is number => x !== null);
const short = (v: number) => String(Number(v.toFixed(4)));

/**
 * Curve families this code knows, by name and unit together: the usual display scale, and limits a reading can't
 * honestly pass. A name with a unit we don't know gets neither. Left can be the larger number, as on a paper log.
 */
interface Family { name: string; mnemonic: RegExp; unit: RegExp; left: number; right: number; log?: boolean; low: number; high: number }
const FAMILIES: Family[] = [
  { name: 'gamma ray', mnemonic: /^(S?GR|CGR|GRC|HCGR|ECGR)\d*$/i, unit: /^g?api$/i, left: 0, right: 150, low: 0, high: 2000 },
  { name: 'resistivity', mnemonic: /^(ILD|ILM|LLD|LLS|LLG|SFLU?|MSFL|RT|RXO|RES\w*|RDEEP|RD|RS|AT\d\d|AHT\d\d)$/i, unit: /^ohm[.\-\s/]?m{1,2}$/i, left: 0.2, right: 2000, log: true, low: 1e-6, high: 1e6 },
  { name: 'density', mnemonic: /^(RHOB|RHOZ|DEN|ZDEN)$/i, unit: /^g\/(cm3|cc|c3)$/i, left: 1.95, right: 2.95, low: 1, high: 3.5 },
  { name: 'neutron porosity', mnemonic: /^(NPHI|TNPH|NPOR|CNCF?)$/i, unit: /^(v\/v|m3\/m3|frac|dec)$/i, left: 0.45, right: -0.15, low: -0.15, high: 1 },
  { name: 'sonic', mnemonic: /^(DT|DTC|DTCO|AC)$/i, unit: /^us\/f(t)?$/i, left: 140, right: 40, low: 30, high: 250 },
  { name: 'porosity', mnemonic: /^(PHI\w*|POR\w*)$/i, unit: /^(v\/v|m3\/m3|frac|dec)$/i, left: 0.5, right: 0, low: 0, high: 1 },
  { name: 'shale volume', mnemonic: /^(VSH\w*|VCL\w*)$/i, unit: /^(v\/v|m3\/m3|frac|dec)$/i, left: 0, right: 1, low: 0, high: 1 },
];
export const familyOf = (mnemonic: string, unit: string) => FAMILIES.find((f) => f.mnemonic.test(mnemonic.trim()) && f.unit.test(unit.trim())) ?? null;
/** Numbers files use for "no reading". Left in as data, they wreck every average. */
const SENTINELS = [-999.25, -999, -9999, -9999.25, -99999, 999.25, 9999, 99999];
const perMetre = (unit: string) => (/^(m|metres?|meters?)$/i.test(unit) ? 1 : /^(ft|feet|f)$/i.test(unit) ? 0.3048 : null);

/** The usual step between depths, and how many steps differ from it by more than a hundredth of it. */
export function stepOf(depth: Array<number | null>): { step: number; odd: number; backwards: number } {
  const d = has(depth), gaps = d.slice(1).map((x, i) => x - d[i]), step = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)] ?? 0;
  return { step, odd: gaps.filter((g) => Math.abs(g - step) > Math.abs(step) * 0.01 + 1e-6).length, backwards: gaps.filter((g) => g * step <= 0).length };
}

/** The header, against the data where it can be. "Not stated" is an answer: it is the first thing to go and find. */
export function logHeader(r: LasReading, name: string, cites: number[]): TableExhibit {
  const get = (...ms: string[]) => { for (const m of ms) { const h = r.header.find((x) => x.mnemonic.toUpperCase() === m && x.value.trim()); if (h) return h; } return null; };
  const say = (...ms: string[]) => { const h = get(...ms); return h ? `${h.value}${h.unit ? ` ${h.unit}` : ''} (${h.mnemonic})` : 'Not stated'; };
  const [a, b] = range(has(r.data[0])), unit = r.curves[0].unit || 'no unit', s = stepOf(r.data[0]), start = Number(get('STRT')?.value), stop = Number(get('STOP')?.value), step = Number(get('STEP')?.value);
  const near = (x: number, y: number) => Math.abs(x - y) <= Math.abs(s.step) + 1e-6, agree = Number.isFinite(start) && Number.isFinite(stop) && near(Math.min(start, stop), a) && near(Math.max(start, stop), b);
  const nul = get('NULL')?.value;
  const rows = [
    ['Depths in the data', `${short(a)} to ${short(b)} ${unit}, ${agree ? 'as the header says' : Number.isFinite(start) && Number.isFinite(stop) ? `but the header says ${short(start)} to ${short(stop)}` : 'and the header gives no start or stop'}`],
    ['Step', `${short(s.step)} ${unit}, ${s.odd ? `with ${plural(s.odd, 'irregular step')}` : 'regular'}${step && Math.abs(step - s.step) > Math.abs(s.step) * 0.01 ? `; the header says ${short(step)}` : ''}${s.backwards ? `; ${plural(s.backwards, 'depth')} repeated or out of order` : ''}`],
    ['Depth is', `${r.curves[0].description || r.curves[0].mnemonic} (${r.curves[0].mnemonic}); whether vertical depth is known: ${r.curves.some((c) => /^TVD/i.test(c.mnemonic)) ? 'yes, there is a TVD curve' : 'no TVD curve'}`],
    ['Measured from', say('DMF', 'LMF', 'DREF_FROM')],
    ['Height of that point', say('EREF', 'EKB', 'EDF', 'KB', 'EGL', 'ELEV')],
    ['Height is above', say('DREF', 'PDAT', 'PD')],
    ['Missing-value number', nul ? `${nul} (NULL)` : 'Not stated; -999.25 assumed'],
    ['Logged by, and when', `${say('SRVC')}; ${say('DATE')}`],
    ['Bit size; mud; bottom-hole temperature', `${say('BS', 'BIT')}; ${say('DFT', 'MUD')}; ${say('BHT')}`],
    ['Coordinate system', say('GDAT', 'HZCS', 'GDATUM')],
    ...(r.notes.length ? [['Reading the file', r.notes.join('; ')]] : []),
  ];
  return { kind: 'table', title: `Log header check, ${name}`, caption: 'What the file says about itself, and whether its data agrees.', cites, columns: [{ name: 'Check' }, { name: 'Answer' }], rows, method: 'Header fields are given as written, with their names in brackets. Depths and step are worked out from the data.', units: `Depth in ${unit}.`, uncertainty: 'A header can be wrong. Nothing here checks it against another document, or the depths against casing or another log.' };
}

export function logQuality(r: LasReading, name: string, cites: number[]): TableExhibit {
  const depth = r.data[0], unit = r.curves[0].unit || 'no unit';
  const rows = r.curves.slice(1).map((c, k) => {
    const v = r.data[k + 1], at = v.flatMap((x, i) => (x === null || depth[i] === null ? [] : [i])), f = familyOf(c.mnemonic, c.unit);
    if (!at.length) return [c.mnemonic, c.description || 'Not stated', c.unit || 'none', 'no readings', '', '', 'Empty'];
    const got = at.map((i) => v[i]!), [a, b] = range(got), [top, bottom] = range(at.map((i) => depth[i]!)), gaps = at.at(-1)! - at[0] + 1 - at.length, notes: string[] = [];
    const left = got.filter((x) => SENTINELS.includes(x)).length, out = f ? got.filter((x) => !SENTINELS.includes(x) && (x < f.low || x > f.high)).length : 0;
    if (left) notes.push(`${plural(left, 'reading')} ${left === 1 ? 'looks like a missing-value number' : 'look like missing-value numbers'}`);
    if (out) notes.push(`${plural(out, 'reading')} not possible for ${f!.name} (${f!.log ? 'zero or less, or absurdly high' : `outside ${f!.low} to ${f!.high}`})`);
    if (a === b) notes.push('never changes');
    if (!f) notes.push('name and unit not recognised, so range not checked');
    return [c.mnemonic, c.description || 'Not stated', c.unit || 'none', `${short(top)} to ${short(bottom)}`, `${whole(gaps)} (${((gaps / (gaps + at.length)) * 100).toFixed(gaps && gaps / (gaps + at.length) < 0.01 ? 2 : 0)}%)`, `${num(a)} to ${num(b)}`, notes.join('; ') || 'None found'];
  });
  return {
    kind: 'table', title: `Curve quality, ${name}`, caption: 'Where each curve has readings, what is missing inside that range, and readings that can\'t be right.', cites,
    columns: [{ name: 'Curve' }, { name: 'What it is' }, { name: 'Unit' }, { name: `Depth (${unit})`, right: true }, { name: 'Missing inside', right: true }, { name: 'Lowest to highest', right: true }, { name: 'Problems' }], rows,
    method: 'Every reading in the file is counted. Missing means the file\'s own missing-value number.', units: 'As each row states, from the file.',
    uncertainty: '"None found" covers only gaps and impossible values. It doesn\'t cover washouts, wrong depths, cycle skips, tool calibration or whether borehole corrections were made; those need the caliper, a repeat section and the service company\'s report.',
  };
}

const SCALES = [200, 500, 1000, 2000, 5000, 10_000, 20_000, 50_000];
export interface PlotTop { name: string; depth: number }
/** Curves on their usual scales against depth at a standard paper scale. Reads gaps as gaps, and says what ran off the scale. */
export function logPlot(r: LasReading, name: string, cites: number[], o: { curves: string[]; top?: number; bottom?: number; tops?: PlotTop[]; interval?: { top: number; bottom: number; name: string } }): Exhibit {
  const title = `Log curves, ${name}`, unit = r.curves[0].unit, m = perMetre(unit), refuse = (why: string, needs: string): Exhibit => ({ kind: 'refused', title, why, needs, cites });
  if (!m) return refuse(`The depth unit "${unit}" isn't one this can scale.`, 'A log in metres or feet.');
  const ks = o.curves.slice(0, 4).map((c) => r.curves.findIndex((x, i) => i > 0 && x.mnemonic.toLowerCase() === c.toLowerCase())).filter((k) => k > 0 && has(r.data[k]).length);
  if (!ks.length) return refuse('None of the curves asked for has readings.', 'Curves that are in the file.');
  const depth = r.data[0], spans = ks.map((k) => range(depth.filter((d, i): d is number => d !== null && r.data[k][i] !== null)));
  const lo = o.top ?? Math.min(...spans.map((s) => s[0])), hi = o.bottom ?? Math.max(...spans.map((s) => s[1]));
  if (!(hi > lo)) return refuse('The depth range asked for is empty.', 'A top above the bottom.');
  const pt = (den: number) => (m * 1000 * 72) / 25.4 / den, den = SCALES.find((d) => (hi - lo) * pt(d) <= 480) ?? null;
  if (!den) return refuse(`${whole(hi - lo)} ${unit} won't fit on a page at 1:${whole(SCALES.at(-1)!)}.`, 'A shorter interval.');
  const tops = (o.tops ?? []).filter((t) => t.depth >= lo && t.depth <= hi).sort((a, b) => a.depth - b.depth), labels = [...tops.map((t) => `${t.name}, ${num(t.depth)}`), ...(o.interval ? [o.interval.name] : [])], wideTops = labels.length ? 14 + 6 * Math.max(...labels.map((t) => t.length)) : 0;
  const y0 = 62, y1 = y0 + (hi - lo) * pt(den), x0 = 56, gap = 16, wide = (W - x0 - 8 - wideTops - gap * (ks.length - 1)) / ks.length, Y = (d: number) => y0 + (d - lo) * pt(den), marks: Mark[] = [], off: string[] = [], own: string[] = [], right = W - 8 - wideTops;
  const a = o.interval ? Math.max(lo, o.interval.top) : 0, b = o.interval ? Math.min(hi, o.interval.bottom) : 0;
  if (b > a) marks.push({ kind: 'rect', x: x0, y: Y(a), w: right - x0, h: Y(b) - Y(a), fill: WASH });
  marks.push(text(x0 - 8, y0 - 22, 'Depth', { anchor: 'end' }), text(x0 - 8, y0 - 11, `(${unit}, MD)`, { anchor: 'end' }));
  const rungs = ticks(lo, hi, Math.max(2, Math.min(12, (y1 - y0) / 34)));
  for (const d of rungs) marks.push(text(x0 - 8, Y(d) + 3, num(d), { anchor: 'end' }));
  ks.forEach((k, n) => {
    const c = r.curves[k], f = familyOf(c.mnemonic, c.unit), x = x0 + n * (wide + gap), v = r.data[k];
    let [l, h] = f ? [f.left, f.right] : range(has(v.map((q, i) => (depth[i]! >= lo && depth[i]! <= hi ? q : null))));
    if (!f) { own.push(c.mnemonic); if (!Number.isFinite(l)) [l, h] = [0, 1]; if (l === h) { l -= 1; h += 1; } }
    const g = (q: number) => (f?.log ? (q > 0 ? Math.log10(q) : NaN) : q), X = (q: number) => x + ((g(q) - g(l)) / (g(h) - g(l))) * wide;
    marks.push(text(x, 14, c.mnemonic, { ink: INK, bold: true, size: 11 }), text(x, 26, `${c.unit || 'no unit'}${f?.log ? ', log scale' : ''}`), text(x, y0 - 9, num(l)), text(x + wide, y0 - 9, num(h), { anchor: 'end' }));
    if (f?.log) for (let q = Math.ceil(g(l)); q <= g(h); q++) marks.push(line(X(10 ** q), y0, X(10 ** q), y1)); else for (const q of [0.25, 0.5, 0.75]) marks.push(line(x + q * wide, y0, x + q * wide, y1));
    for (const d of rungs) marks.push(line(x, Y(d), x + wide, Y(d)));
    marks.push(line(x, y0, x, y1, SOFT, 0.8), line(x + wide, y0, x + wide, y1, SOFT, 0.8));
    let run: Array<[number, number]> = [], out = 0;
    const flush = () => { if (run.length > 1) marks.push({ kind: 'poly', points: run, stroke: BLUE, width: 0.9 }); run = []; };
    // Half a point of paper keeps its lowest and highest reading, so a long log stays small and no spike is lost.
    for (let i = 0; i < depth.length;) {
      const d = depth[i], ok = (j: number) => v[j] !== null && depth[j] !== null && depth[j]! >= lo && depth[j]! <= hi, q = ok(i) ? X(v[i]!) : NaN;
      if (!ok(i)) { flush(); i++; continue; }
      if (!(q >= x - 0.01 && q <= x + wide + 0.01)) { out++; flush(); i++; continue; }
      const band = Math.floor(Y(d!) * 2), pts: Array<[number, number]> = [];
      while (i < depth.length && ok(i) && Math.floor(Y(depth[i]!) * 2) === band) { const p = X(v[i]!); if (!(p >= x - 0.01 && p <= x + wide + 0.01)) break; pts.push([p, Y(depth[i]!)]); i++; }
      const lowest = pts.reduce((s, p) => (p[0] < s[0] ? p : s)), highest = pts.reduce((s, p) => (p[0] > s[0] ? p : s));
      run.push(...[...new Set([lowest, highest])].sort((s, t) => s[1] - t[1]));
    }
    flush();
    if (out) off.push(`${plural(out, 'reading')} of ${c.mnemonic}`);
  });
  if (b > a) marks.push(text(right + 8, Math.min(Y(b) - 4, Y(a) + 11), o.interval!.name, { ink: INK, bold: true }));
  let last = b > a ? Math.min(Y(b) - 4, Y(a) + 11) : -Infinity;
  for (const t of tops) { const y = Y(t.depth); marks.push(line(x0, y, right + 5, y, INK, 1, true)); const at = Math.abs(y + 3 - last) < 11 ? last + 11 : y + 3; marks.push(text(right + 8, at, `${t.name}, ${num(t.depth)}`, { ink: INK })); last = at; }
  const known = ks.length - own.length;
  return {
    kind: 'figure', title, cites, drawing: { width: W, height: Math.ceil(Math.max(y1, last) + 14), marks },
    caption: `Depth scale 1:${whole(den)} at full size. ${known ? 'Curves are on their usual display scales.' : ''}${own.length ? ` ${own.join(', ')} ${own.length === 1 ? 'runs' : 'run'} from lowest to highest, because no usual scale is known for ${own.length === 1 ? 'its' : 'their'} name and unit.` : ''}${off.length ? ` Off the scale and not drawn: ${off.join('; ')}.` : ''}${tops.length ? ' Dashed lines are formation tops.' : ''}`.replace(/  +/g, ' '),
    alt: `Curves ${ks.map((k) => r.curves[k].mnemonic).join(', ')} from ${short(lo)} to ${short(hi)} ${unit}.`,
    method: 'Drawn from every reading in the file. Where readings are closer than half a point, the lowest and highest are kept. Gaps are left as gaps. No smoothing, depth shift or borehole correction.',
    units: `Measured depth in ${unit}; each curve in its own unit.`,
    uncertainty: 'Measured depth is not vertical depth unless the well is vertical. The depths haven\'t been matched to another log.',
  };
}

/** Tops from one log: thickness, and whether the depths and heights agree on where depth starts. */
export function topsTable(tops: ReadonlyArray<Pick<FormationTop, 'name' | 'md_ft' | 'subsea_ft'>>, name: string, cites: number[], interval?: { top_ft: number; bottom_ft: number }): Exhibit {
  const title = `Formation tops, ${name}`, ts = [...tops].sort((a, b) => a.md_ft - b.md_ft);
  if (!ts.length) return { kind: 'refused', title, why: 'No formation tops were read for this well.', needs: 'A log or completion report that names them.', cites };
  const datums = ts.flatMap((t) => (t.subsea_ft === null ? [] : [t.md_ft + t.subsea_ft])), [a, b] = range(datums), same = datums.length > 1 && b - a <= 1;
  const inTop = interval && [...ts].reverse().find((t) => t.md_ft <= interval.top_ft), above = inTop && ts[ts.indexOf(inTop) - 1], below = inTop && ts[ts.indexOf(inTop) + 1];
  return {
    kind: 'table', title, cites,
    caption: inTop ? `The interval starts at ${whole(interval!.top_ft)} ft, ${whole(interval!.top_ft - inTop.md_ft)} ft below the top of the ${inTop.name}${above ? `. The ${above.name} above it is ${whole(inTop.md_ft - above.md_ft)} ft thick here` : ''}. ${below ? (below.md_ft < interval!.bottom_ft ? `It reaches into the ${below.name}.` : `It ends above the ${below.name}.`) : `No top below the ${inTop.name} was read, so where it ends, at ${whole(interval!.bottom_ft)} ft, can't be named.`}` : 'As read from the log.',
    columns: [{ name: 'Formation' }, { name: 'Measured depth (ft)', right: true }, { name: 'Height above sea level (ft)', right: true }, { name: 'To the next top (ft)', right: true }],
    rows: ts.map((t, i) => [t.name, whole(t.md_ft), t.subsea_ft === null ? 'not given' : whole(t.subsea_ft), ts[i + 1] ? whole(ts[i + 1].md_ft - t.md_ft) : 'base not read']),
    method: datums.length ? `Measured depth and height add up to ${same ? `${whole(a)} ft for every top, so all were measured from one point at that height` : datums.length > 1 ? `between ${whole(a)} and ${whole(b)} ft, so the tops weren't all measured from one point, or one was misread` : `${whole(a)} ft, for the one top that gives both`}.` : 'The log gives no heights, so where its depths start from can\'t be checked.',
    units: 'Feet. Heights are negative below sea level.',
    uncertainty: 'Thickness is along the hole, and is true thickness only if the well is vertical and the beds are flat. A thick layer isn\'t proof of a seal: that takes its permeability, its strength and any faults through it.',
  };
}

/** The tops and the interval to scale, starting just above the first top: on a drawing from the surface down, tops a few feet apart are one line. */
export function topsColumn(tops: ReadonlyArray<Pick<FormationTop, 'name' | 'md_ft'>>, name: string, cites: number[], interval?: { top_ft: number; bottom_ft: number }): Exhibit {
  const title = `Formation tops to scale, ${name}`, ts = [...tops].sort((a, b) => a.md_ft - b.md_ft);
  if (!ts.length) return { kind: 'refused', title, why: 'No formation tops were read for this well.', needs: 'A log or completion report that names them.', cites };
  const ends = [...ts.map((t) => t.md_ft), ...(interval ? [interval.top_ft, interval.bottom_ft] : [])], [a, b] = range(ends), pad = Math.max(20, (b - a) * 0.05), lo = Math.max(0, a - pad), hi = b + pad;
  const H = 400, x0 = 66, x1 = 190, y0 = 26, y1 = H - 12, Y = (d: number) => y0 + ((d - lo) / (hi - lo)) * (y1 - y0), marks: Mark[] = [text(x0 - 8, 12, 'MD (ft)', { anchor: 'end' })];
  if (interval) marks.push({ kind: 'rect', x: x0, y: Y(interval.top_ft), w: x1 - x0, h: Y(interval.bottom_ft) - Y(interval.top_ft), fill: WASH });
  for (const d of ticks(lo, hi, 8)) marks.push(line(x0, Y(d), x1, Y(d)), text(x0 - 8, Y(d) + 3, num(d), { anchor: 'end' }));
  marks.push(line(x0, y0, x0, y1, SOFT, 0.8), line(x1, y0, x1, y1, SOFT, 0.8));
  const says = [...ts.map((t) => ({ d: t.md_ft, t: `${t.name}, ${whole(t.md_ft)} ft`, top: true })), ...(interval ? [{ d: interval.top_ft, t: `Interval starts, ${whole(interval.top_ft)} ft`, top: false }, { d: interval.bottom_ft, t: `Interval ends, ${whole(interval.bottom_ft)} ft`, top: false }] : [])].sort((p, q) => p.d - q.d);
  let last = -Infinity;
  for (const s of says) { const y = Y(s.d), at = Math.max(y + 3, last + 12); marks.push(line(x0, y, x1, y, s.top ? INK : BLUE, s.top ? 1 : 2), line(x1, y, x1 + 16, at - 3, s.top ? SOFT : BLUE, 0.7), text(x1 + 20, at, s.t, { ink: INK, bold: !s.top })); last = at; }
  return {
    kind: 'figure', title, cites, drawing: { width: W, height: Math.ceil(Math.max(H, last + 8)), marks },
    caption: `To scale, but it starts at ${whole(lo)} ft and not at the surface. ${interval ? 'The shaded part is the injection interval. ' : ''}A line marks the top of each formation.`,
    alt: `${ts.map((t) => `${t.name} at ${t.md_ft} feet`).join(', ')}${interval ? `; interval ${interval.top_ft} to ${interval.bottom_ft} feet` : ''}.`,
    method: 'Tops as read from the log; none is interpreted here.', units: 'Measured depth in feet.',
    uncertainty: 'The interval and the tops may be measured from different points: a log usually starts at the drill floor, some tens of feet above ground. A gap of a few feet between them means nothing.',
  };
}
