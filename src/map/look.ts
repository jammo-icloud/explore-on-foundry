/**
 * A map style: how the things on a map look, as a small JSON file a person can read, save and pass on. Every field may be
 * left out, and what is left out looks as it always has. docs/plan-maps.md says why it is plain JSON and not W3C Design Tokens.
 *
 * Read here by hand and not with a schema library: the page uses this file too, and a model that gets a value wrong
 * needs one plain sentence naming what is allowed. Pure.
 */
import type { Kind, Scene, Thing } from './scene';
import { ICONS, MAGNITUDE_SIZES, ramp, RATE_SIZES, type IconName } from './style';
import { DAY } from './timeline';

export const STYLE_VERSION = 1;
/** What a colour or a size can follow, with its unit in the name so that a number is never read as another unit. */
export type By = 'magnitude' | 'depth_km' | 'days_ago' | 'bbl_per_day';
/** Follows a value: straight between stops, held at both ends. Largest first turns a size the other way round. */
export interface Scaled<T> { by: By; stops: Array<[number, T]> }
/** 'dot' is a plain filled disc. The rest are outlines. */
export type StyleIcon = 'dot' | IconName;
/** One kind of thing. Null puts a field back to the built-in look, over whatever an earlier layer said. */
export interface KindStyle {
  color?: string | Scaled<string> | null; shut_in_color?: string | null; size?: number | Scaled<number> | null; icon?: StyleIcon | null;
  opacity?: number | null; width?: number | null; labels?: boolean | null;
}
export const BACKGROUNDS = ['auto', 'road', 'dark', 'satellite', 'satellite-roads', 'none'] as const;
export const THEMES = ['auto', 'light', 'dark'] as const;
export const LEGENDS = ['auto', 'bottom-left', 'bottom-right', 'top-left', 'top-right', 'below', 'off'] as const;
export interface MapSettings {
  background?: (typeof BACKGROUNDS)[number] | null; theme?: (typeof THEMES)[number] | null; legend?: (typeof LEGENDS)[number] | null;
  hide?: StyledKind[] | null; depth_exaggeration?: number | null;
}
/** The names a person would use, and the scene's own. */
export const KINDS = { well: 'well', earthquake: 'earthquake', survey_line: 'line', section: 'section', area: 'area', surface: 'surface', fault: 'fault' } as const satisfies Record<string, Kind>;
export type StyledKind = keyof typeof KINDS;
export type MapStyle = { map_style?: 1; name?: string; map?: MapSettings } & { [K in StyledKind]?: KindStyle };
const NAMES = Object.keys(KINDS) as StyledKind[];
const nameOf = Object.fromEntries(NAMES.map((n) => [KINDS[n], n])) as Record<Kind, StyledKind>;
export const styleOf = (s: MapStyle | undefined, k: Kind): KindStyle | undefined => s?.[nameOf[k]];

/** What each kind can have set. A survey line has no icon and a surface no size: they are where they are. */
export const FIELDS: Record<StyledKind, ReadonlyArray<keyof KindStyle>> = {
  well: ['color', 'shut_in_color', 'size', 'icon', 'opacity', 'labels'], earthquake: ['color', 'size', 'icon', 'opacity', 'labels'],
  survey_line: ['color', 'width', 'opacity', 'labels'], section: ['color', 'width', 'opacity', 'labels'], area: ['color', 'width', 'opacity', 'labels'],
  surface: ['color', 'width', 'opacity', 'labels'], fault: ['color', 'width', 'opacity', 'labels'],
};
const COLOR_BY: Partial<Record<StyledKind, By[]>> = { earthquake: ['magnitude', 'depth_km', 'days_ago'], surface: ['depth_km'], fault: ['depth_km'] };
const SIZE_BY: Partial<Record<StyledKind, By[]>> = { well: ['bbl_per_day'], earthquake: ['magnitude', 'depth_km'] };
/** What `by` alone means. One hue from light to dark for magnitude, so that stronger reads as more. */
export const COLORS: Partial<Record<By, Array<[number, string]>>> = {
  magnitude: [[2, '#9ecae1'], [3, '#4292c6'], [4, '#08519c'], [5, '#08306b']], depth_km: [[0, '#fde725'], [4, '#21918c'], [8, '#3b528b'], [12, '#440154']], days_ago: [[0, '#b10026'], [90, '#fd8d3c'], [365, '#fed976']],
};
export const SIZES: Partial<Record<By, Array<[number, number]>>> = { magnitude: MAGNITUDE_SIZES, depth_km: [[0, 4], [12, 16]], bbl_per_day: RATE_SIZES };
const LIMITS = { size: [1, 40], width: [1, 20], opacity: [0.05, 1], depth_exaggeration: [1, 50] } as const;
const ICON_NAMES = ['dot', ...Object.keys(ICONS)];

/** Says everything that is wrong, so it can be put right in one go. */
export class StyleError extends Error {}
type Bag = Record<string, unknown>;
const isBag = (x: unknown): x is Bag => typeof x === 'object' && x !== null && !Array.isArray(x);

/** Reads a style from JSON text or an object. Throws a StyleError; never drops or replaces what it doesn't understand. */
export function readStyle(raw: unknown): MapStyle {
  let given = raw;
  if (typeof raw === 'string') try { given = JSON.parse(raw); } catch { throw new StyleError('the style is not valid JSON. It looks like {"earthquake":{"color":"#1f6feb"}}'); }
  if (!isBag(given)) throw new StyleError('a style is a JSON object, like {"earthquake":{"color":"#1f6feb"}}');
  const wrong: string[] = [], out: Bag = {}, say = (at: string, why: string) => { wrong.push(`${at} ${why}`); return undefined; };
  const oneOf = (at: string, v: unknown, of: readonly string[]) => (of.includes(v as string) ? v : say(at, `must be one of ${of.join(', ')}`));
  const number = (at: string, v: unknown, [lo, hi]: readonly [number, number]) => (typeof v === 'number' && v >= lo && v <= hi ? v : say(at, `must be a number from ${lo} to ${hi}`));
  const color = (at: string, v: unknown) => { const m = typeof v === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v); return m ? `#${m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1]}`.toLowerCase() : say(at, 'must be a color written as #RRGGBB, such as #ff0000'); };
  const extra = (at: string, b: Bag, allowed: readonly string[]) => { for (const k of Object.keys(b)) if (!allowed.includes(k)) say(at ? `${at}.${k}` : k, `can't be set. ${at ? `${at} has` : 'A style has'} ${allowed.join(', ')}`); };
  /** One value, or one that follows something. */
  const scaled = (at: string, v: unknown, by: By[] | undefined, usual: Partial<Record<By, Array<[number, unknown]>>>, one: (at: string, v: unknown) => unknown) => {
    if (!isBag(v)) return one(at, v);
    if (!by) return say(at, 'can only be one value: nothing it could follow is known for this kind');
    extra(at, v, ['by', 'stops']); if (!oneOf(`${at}.by`, v.by, by)) return undefined;
    if (v.stops === undefined) return { by: v.by, stops: structuredClone(usual[v.by as By]) };
    const s = v.stops, shape = `must be 2 to 12 pairs of [${v.by}, value], the lowest ${v.by} first, such as ${JSON.stringify(usual[v.by as By]!.slice(0, 2))}`;
    if (!Array.isArray(s) || s.length < 2 || s.length > 12 || !s.every((p, i) => Array.isArray(p) && p.length === 2 && Number.isFinite(p[0]) && (!i || p[0] > s[i - 1][0]))) return say(`${at}.stops`, shape);
    return { by: v.by, stops: s.map((p, i) => [p[0], one(`${at}.stops[${i}]`, p[1])]) };
  };
  const field = (kind: StyledKind, k: keyof KindStyle, v: unknown): unknown => {
    const at = `${kind}.${k}`;
    switch (k) {
      case 'color': return scaled(at, v, COLOR_BY[kind], COLORS, color);
      case 'shut_in_color': return color(at, v);
      case 'size': return scaled(at, v, SIZE_BY[kind], SIZES, (a, x) => number(a, x, LIMITS.size));
      case 'icon': return oneOf(at, v, ICON_NAMES);
      case 'labels': return typeof v === 'boolean' ? v : say(at, 'must be true or false');
      default: return number(at, v, LIMITS[k]);
    }
  };
  extra('', given, ['map_style', 'name', ...NAMES, 'map']);
  if (given.map_style !== undefined && given.map_style !== STYLE_VERSION) say('map_style', `must be ${STYLE_VERSION}, the only version there is`); else if (given.map_style) out.map_style = STYLE_VERSION;
  if (given.name !== undefined) { if (typeof given.name === 'string' && given.name.trim() && given.name.length <= 60) out.name = given.name.trim(); else say('name', 'must be 1 to 60 characters'); }
  for (const kind of NAMES) {
    const b = given[kind]; if (b === undefined) continue;
    if (!isBag(b)) { say(kind, `must be an object with any of ${FIELDS[kind].join(', ')}`); continue; }
    extra(kind, b, FIELDS[kind]);
    out[kind] = Object.fromEntries(FIELDS[kind].filter((k) => b[k] !== undefined).map((k) => [k, b[k] === null ? null : field(kind, k, b[k])]));
  }
  const m = given.map, settings = ['background', 'theme', 'legend', 'hide', 'depth_exaggeration'];
  if (m !== undefined && !isBag(m)) say('map', `must be an object with any of ${settings.join(', ')}`);
  if (isBag(m)) {
    extra('map', m, settings); const to: Bag = (out.map = {}), list = { background: BACKGROUNDS, theme: THEMES, legend: LEGENDS };
    for (const [k, of] of Object.entries(list)) if (m[k] !== undefined) to[k] = m[k] === null ? null : oneOf(`map.${k}`, m[k], of);
    if (m.depth_exaggeration !== undefined) to.depth_exaggeration = m.depth_exaggeration === null ? null : number('map.depth_exaggeration', m.depth_exaggeration, LIMITS.depth_exaggeration);
    if (m.hide !== undefined) to.hide = m.hide === null ? null : Array.isArray(m.hide) && m.hide.every((x) => NAMES.includes(x)) ? [...new Set(m.hide)] : say('map.hide', `must be a list of any of ${NAMES.join(', ')}`);
  }
  if (wrong.length) throw new StyleError(`nothing was changed. ${wrong.slice(0, 6).join('. ')}${wrong.length > 6 ? `. And ${wrong.length - 6} more` : ''}.`);
  return out as MapStyle;
}

/** Puts styles over one another, field by field, the last on top. Nulls take a field back to the built-in look. Null when nothing is set. */
export function layered(...styles: Array<MapStyle | null | undefined>): MapStyle | null {
  const out: Bag = {};
  for (const s of styles) for (const k of [...NAMES, 'map'] as const) if (s?.[k]) out[k] = { ...(out[k] as Bag), ...s[k] };
  for (const [k, v] of Object.entries(out)) { const left = Object.entries(v as Bag).filter(([, x]) => x !== null); if (left.length) out[k] = Object.fromEntries(left); else delete out[k]; }
  return Object.keys(out).length ? (out as MapStyle) : null;
}
/** The file as it is given out: its version first, then its name. */
export const styleFile = (s: MapStyle, name?: string): MapStyle => { const { map_style: _, name: own, ...rest } = s, called = name ?? own; return { map_style: STYLE_VERSION, ...(called ? { name: called } : {}), ...rest }; };

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
/** The colour at a value. The legend's bar runs between the same stops, in the same straight way. */
export function shade(x: number, stops: Array<[number, string]>): string {
  return `#${[0, 1, 2].map((i) => Math.round(ramp(x, stops.map(([v, c]) => [v, rgb(c)[i]]))).toString(16).padStart(2, '0')).join('')}`;
}
/** One colour to stand for a style: its own, or the middle of its gradient. */
export const middleOf = (c: string | Scaled<string>) => (typeof c === 'string' ? c : shade((c.stops[0][0] + c.stops.at(-1)![0]) / 2, c.stops));

/** An icon smaller than about 12 pixels can't be read, so wells given an icon and no size are all this big. */
export const ICON_SIZE = 9;
export const UNKNOWN_SIZE = 5, UNKNOWN_COLOR = '#8a8a8a';
/** The size rule in force. Undefined: the built-in one. */
export const sizeRule = (k: Kind, s: KindStyle | undefined) => s?.size ?? (k === 'well' && s?.icon && s.icon !== 'dot' ? ICON_SIZE : undefined);
const num = (v: unknown) => (typeof v === 'number' ? v : null);
const valueOf = (by: By, scene: Scene, t: Thing, rate: number | null) => (by === 'magnitude' ? num(t.facts.magnitude) : by === 'depth_km' ? num(t.facts.depth_km) : by === 'days_ago' ? (t.time === null ? null : (scene.period[1] - t.time) / DAY) : rate);

/** What a style adds to a mark. Empty for a kind it says nothing about, so that mark is the one there has always been. */
export interface Looks {
  size?: number; color?: string; alpha?: number; width?: number; icon?: StyleIcon; label?: string | null;
  /** Its colour or size follows a value that was guessed, or isn't known. Every engine then draws it as a dashed ring. */
  unsure?: 'guess' | 'unknown';
}
/** `rate`: what a well takes in this window. Null for one that has no rate at all, which then keeps its plain size. `idle`: it is shut in. */
export function looksOf(scene: Scene, t: Thing, rate: number | null, idle: boolean): Looks {
  const s = styleOf(scene.style, t.kind), out: Looks = {}; if (!s) return out;
  const size = sizeRule(t.kind, s), color = idle ? s.shut_in_color : s.color, follows: By[] = []; let missing = false;
  if (typeof size === 'number') out.size = size;
  else if (size) { const v = valueOf(size.by, scene, t, rate); follows.push(size.by); if (v !== null) out.size = ramp(v, size.stops); else if (t.kind === 'earthquake') { out.size = UNKNOWN_SIZE; missing = true; } }
  if (typeof color === 'string') out.color = color;
  else if (color && t.sheet) out.color = shade((Number(t.facts.top) + Number(t.facts.bottom)) / 2000, color.stops); // for its edge and its button: the sheet itself is coloured point by point
  else if (color) { const v = valueOf(color.by, scene, t, rate); follows.push(color.by); missing ||= v === null; out.color = v === null ? UNKNOWN_COLOR : shade(v, color.stops); }
  if (typeof s.opacity === 'number') out.alpha = s.opacity;
  if (typeof s.width === 'number') out.width = s.width;
  if (s.icon) out.icon = s.icon;
  if (typeof s.labels === 'boolean') out.label = !s.labels ? null : t.kind === 'earthquake' && num(t.facts.magnitude) !== null ? t.label.split(' ')[0] : t.label;
  // An outline can't be drawn hollow, so a guessed depth shows as a ring there too, whatever the icon means.
  if (t.kind === 'earthquake') { if (missing) out.unsure = 'unknown'; else if (t.facts.depth_set === true && (follows.includes('depth_km') || (s.icon && s.icon !== 'dot'))) out.unsure = 'guess'; }
  return out;
}
