/**
 * What the legend says, and what the tool's reply says about a style. Both are worked out from the style in force and the
 * marks themselves, so neither can say something the map doesn't show. Pure: the page turns rows into elements.
 */
import type { ENGINES } from './engines';
import { Frames } from './frame';
import { KINDS, middleOf, sizeRule, styleOf, UNKNOWN_COLOR, type By, type KindStyle, type StyledKind } from './look';
import type { Kind, Scene } from './scene';
import { TONES, type Shape, type SymbolBook, type Theme, type Tone } from './style';

/** A gradient or a run of sizes, with its values: what the map draws at each of them. */
export type Scale = { what: 'color'; title: string; stops: Array<{ at: number; says: string; color: string }> } | { what: 'size'; title: string; stops: Array<{ at: number; says: string; size: number }> };
export interface Row {
  /** The kind this row stands for, and switches on and off. Null: a note, such as what a dashed ring means. */
  kind: Kind | null;
  shape: Shape; tone: Tone; color?: string; alpha?: number; text: string; scales: Scale[];
}
const WORDS: Record<By, string> = { magnitude: 'magnitude', depth_km: 'depth', days_ago: 'date', bbl_per_day: 'injection in window' };
const TITLES: Record<By, string> = { magnitude: 'magnitude', depth_km: 'km below sea level', days_ago: 'date', bbl_per_day: 'bbl/day in window' };
const day = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit', timeZone: 'UTC' });
/** Past either end the look stays the same, and the end values say so. */
function saying(by: By, scene: Scene, stops: Array<[number, unknown]>) {
  return stops.map(([v], i) => {
    const text = by === 'days_ago' ? day(scene.period[1] - v * 86_400_000) : v.toLocaleString('en-US'), end = i === 0 ? '≤ ' : i === stops.length - 1 ? '≥ ' : '';
    return by === 'days_ago' ? `${text}${i === stops.length - 1 ? ' or before' : ''}` : `${end}${text}`;
  });
}
function scalesOf(scene: Scene, k: Kind, s: KindStyle | undefined): Scale[] {
  const out: Scale[] = [], size = sizeRule(k, s), c = s?.color;
  if (c && typeof c === 'object') { const says = saying(c.by, scene, c.stops); out.push({ what: 'color', title: `Color: ${TITLES[c.by]}`, stops: c.stops.map(([at, color], i) => ({ at, says: says[i], color })) }); }
  if (size && typeof size === 'object') { const says = saying(size.by, scene, size.stops); out.push({ what: 'size', title: `Size: ${TITLES[size.by]}`, stops: size.stops.map(([at, r], i) => ({ at, says: says[i], size: r })) }); }
  return out;
}
const has = (scene: Scene, k: Kind) => scene.things.some((t) => t.kind === k);

/** The legend, top to bottom. With no style it is the one there has always been. Empty: this map needs none. */
export function legendOf(scene: Scene, book: SymbolBook, deep: boolean): Row[] {
  const style = scene.style, rows: Row[] = [];
  const row = (kind: Kind, tone: Tone, name: string, usual?: By) => {
    const s = styleOf(style, kind), size = sizeRule(kind, s), c = s?.color, by = size === undefined ? usual : typeof size === 'object' ? size.by : undefined;
    const means = [...(by ? [`size: ${WORDS[by]}`] : []), ...(c && typeof c === 'object' ? [`color: ${WORDS[c.by]}`] : [])];
    rows.push({ kind, shape: s?.icon === 'dot' ? { shape: 'circle' } : s?.icon ? { shape: 'icon', icon: s.icon } : book[kind], tone, ...(c ? { color: middleOf(c) } : {}), ...(s?.opacity ? { alpha: s.opacity } : {}), text: means.length ? `${name} (${means.join(', ')})` : name, scales: scalesOf(scene, kind, s) });
  };
  if (scene.about !== 'subsurface') {
    row('well', 'well', 'well', 'bbl_per_day'); row('earthquake', 'quake', 'earthquake', 'magnitude');
    const w = styleOf(style, 'well'); rows.push({ ...rows[0], kind: null, tone: 'idle', color: w?.shut_in_color ?? undefined, text: 'shut in', scales: [] }); if (!w?.shut_in_color) delete rows[2].color;
  } else if (style || (['line', 'section', 'area'] as const).some((k) => has(scene, k))) { // a map of wells alone needs no legend, until their look is changed
    for (const [k, tone, name] of [['well', 'well', 'well'], ['line', 'survey', 'survey line (dot: first shot)'], ['section', 'survey', 'where a section runs'], ['area', 'idle', 'area']] as const) if (has(scene, k)) row(k, tone, name);
  }
  // Surfaces have a button each, by name. Only a gradient needs a row, and only where the surface itself is drawn.
  if (deep) for (const k of ['surface', 'fault'] as const) { const scales = has(scene, k) ? scalesOf(scene, k, styleOf(style, k)) : []; if (scales.length) rows.push({ kind: null, shape: book[k], tone: 'survey', color: middleOf(styleOf(style, k)!.color!), text: `${k} (color: depth, shaded by its slope)`, scales }); }
  if (style) {
    const unsure = unsureOf(scene), q = styleOf(style, 'earthquake'), ring = (faint: boolean, color: string | undefined, text: string) => rows.push({ kind: null, shape: { shape: 'ring', faint }, tone: 'quake', ...(color ? { color } : {}), text, scales: [] });
    if (unsure.guess) ring(true, q?.color ? middleOf(q.color) : undefined, 'dashed: depth not measured');
    if (unsure.unknown) ring(false, q?.color && typeof q.color === 'string' ? q.color : UNKNOWN_COLOR, `dashed, no fill: ${unsure.what} not known`);
  }
  return rows;
}
/** How many marks are drawn as rings, over the whole period. */
function unsureOf(scene: Scene): { guess: number; unknown: number; what: string } {
  const marks = new Frames(scene).at({ from: -Infinity, to: Infinity }), n = (u: string) => marks.filter((m) => m.unsure === u).length, q = styleOf(scene.style, 'earthquake');
  return { guess: n('guess'), unknown: n('unknown'), what: [...new Set([q?.color, q?.size].flatMap((x) => (x && typeof x === 'object' ? [WORDS[x.by]] : [])))].join(' or ') };
}

/** How different two colours look, roughly as CIE76: under about 12 they are easily taken for each other. */
function apart(a: string, b: string): number {
  const lab = (hex: string) => {
    const [r, g, u] = [1, 3, 5].map((i) => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }), f = (v: number) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116);
    const [x, y, z] = [f((0.4124 * r + 0.3576 * g + 0.1805 * u) / 0.95047), f(0.2126 * r + 0.7152 * g + 0.0722 * u), f((0.0193 * r + 0.1192 * g + 0.9505 * u) / 1.08883)]; return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
  };
  const p = lab(a), q = lab(b); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}
const SAID: Record<StyledKind, string> = { well: 'wells', earthquake: 'earthquakes', survey_line: 'survey lines', section: 'sections', area: 'areas', surface: 'surfaces', fault: 'faults' };
const names = Object.keys(KINDS) as StyledKind[], list = (x: string[]) => (x.length > 1 ? `${x.slice(0, -1).join(', ')} and ${x.at(-1)}` : x[0]);

/** What the person should be told about this map's style: what it can't show here, hides or makes hard to read. One sentence each. */
export function remarks(scene: Scene, engine: (typeof ENGINES)[keyof typeof ENGINES], theme: Theme = 'light'): string[] {
  const s = scene.style, out: string[] = []; if (!s) return out;
  const here = names.filter((n) => has(scene, KINDS[n])), q = s.earthquake, m = s.map ?? {}, size = sizeRule('earthquake', q);
  const absent = names.filter((n) => s[n] && !here.includes(n)); if (absent.length) out.push(`Set, but there are none on this map: ${list(absent.map((n) => SAID[n]))}.`);
  if (here.includes('earthquake')) {
    if (size !== undefined && !(typeof size === 'object' && size.by === 'magnitude')) out.push(`Earthquake size ${typeof size === 'object' ? `shows ${WORDS[size.by]}, not magnitude` : 'is the same for all, so it doesn\'t show magnitude'}${q?.color && typeof q.color === 'object' && q.color.by === 'magnitude' ? '; color shows magnitude' : ''}. Clicking one gives its magnitude.`);
    const u = unsureOf(scene); const n = (k: number) => `${k} earthquake${k === 1 ? '' : 's'}`; if (u.guess) out.push(`Dashed rings: ${n(u.guess)} whose depth was probably set and not measured.`); if (u.unknown) out.push(`Dashed rings with no fill: ${n(u.unknown)} with no known ${u.what}.`);
  }
  if (here.includes('well') && scene.about !== 'subsurface' && typeof sizeRule('well', s.well) === 'number') out.push('Wells are all one size, so size doesn\'t show injection. Clicking one gives its rate.');
  const hidden = (m.hide ?? []).filter((n) => here.includes(n)); if (hidden.length) out.push(`Hidden at first: ${list(hidden.map((n) => SAID[n]))}. ${m.legend === 'off' ? 'The Legend button, then the name,' : 'A click on the name in the legend'} shows them.`);
  if (m.legend === 'off') out.push('The legend is hidden, so nothing on the map says what the colors and sizes mean. A Legend button brings it back.');
  // Two kinds that are told apart by colour. Those that share a colour with no style, as a section and its line do, are told apart in other ways.
  const tone: Partial<Record<StyledKind, Tone>> = { well: 'well', earthquake: 'quake', survey_line: 'survey', section: 'survey', area: 'idle' };
  const inks = here.filter((n) => tone[n]).map((n) => { const c = s[n]?.color; return { usual: tone[n]!, said: SAID[n], all: c ? (typeof c === 'string' ? [c] : c.stops.map((x) => x[1])) : [TONES[theme][tone[n]!]], set: Boolean(c) }; });
  if (here.includes('well') && scene.things.some((t) => t.kind === 'well' && t.facts.status !== undefined && t.facts.status !== 'injecting')) inks.push({ usual: 'idle', said: 'shut-in wells', all: [s.well?.shut_in_color ?? TONES[theme].idle], set: Boolean(s.well?.shut_in_color) });
  for (const [i, a] of inks.entries()) for (const b of inks.slice(i + 1)) if ((a.set || b.set) && a.usual !== b.usual && a.all.some((x) => b.all.some((y) => apart(x, y) < 12))) out.push(`${a.said[0].toUpperCase()}${a.said.slice(1)} and ${b.said} have nearly the same color, so they may be hard to tell apart.`);
  for (const n of ['surface', 'fault'] as const) if (typeof s[n]?.color === 'string' && scene.things.filter((t) => t.kind === n).length > 1) out.push(`All ${SAID[n]} have one color, so only their names in the legend tell them apart.`);
  const faint = here.filter((n) => (s[n]?.opacity ?? 1) < 0.25); if (faint.length) out.push(`Very faint, and easy to miss: ${list(faint.map((n) => SAID[n]))}.`);
  if (!engine.deep) {
    if (m.depth_exaggeration) out.push('Depth exaggeration changes nothing here: this install\'s map is flat.');
    const tinted = (['surface', 'fault'] as const).filter((n) => here.includes(n) && typeof s[n]?.color === 'object'); if (tinted.length) out.push(`This install's map is flat, so the ${list(tinted.map((n) => SAID[n]))} show only as outlines, each in the color of its middle depth.`);
  }
  if (engine.own) {
    if (m.background?.startsWith('satellite')) out.push('This install\'s map brings its own background and has no satellite pictures, so its road map is shown.');
    if (m.legend && !['auto', 'below', 'off'].includes(m.legend)) out.push('The legend stays below the map: on this install nothing may cover the map\'s credits.');
  }
  return out;
}
