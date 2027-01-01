/**
 * One frame: exactly what to draw at this moment. Built here from the scene and the time window, so what is
 * hidden, how big it is and what it says can't differ between engines. A renderer only draws the marks. Pure.
 */
import { depthText } from '../lib/depths';
import { looksOf, type Looks } from './look';
import { isPlan, type Kind, type Position, type Scene, type Series, type Sheet, type Thing, type Wall } from './scene';
import { LAYERS, LINE_START, OPACITY, PLAIN_WELL, quakeSize, STROKES, TONES, wellSize, type Shape, type Stroke, type SymbolBook, type Theme, type Tone } from './style';
import { DAY } from './timeline';

/** `color`, `alpha`, `width`, `icon` and `unsure` are there only when a style sets them. Read them through the three functions below. */
export interface Mark extends Pick<Looks, 'color' | 'alpha' | 'width' | 'icon' | 'unsure'> {
  key: string; kind: Kind; at: Position; path: Position[] | null; wall?: Wall; sheet?: Sheet;
  size: number;            // radius, screen pixels. 0: no dot, only its path
  tone: Tone; focus: boolean;
  /** Its depth wasn't measured. An engine that shows depth draws it hollow. */
  guess: boolean;
  /** Always on screen beside the mark. The page draws it, over any engine. */
  label: string | null;
}
/** A mark's colour, how solid it is, its line and its shape: the style's, or the built-in ones. */
export const inkOf = (m: Mark, t: Theme): string => m.color ?? TONES[t][m.tone];
export const solidOf = (m: Mark): number => m.alpha ?? OPACITY[m.tone];
export const strokeOf = (m: Mark): Stroke => { const s = STROKES[m.kind]; return m.width === undefined && m.alpha === undefined ? s : { ...s, width: m.width ?? s.width, alpha: m.alpha ?? s.alpha }; };
export const shapeOf = (m: Mark, book: SymbolBook): Shape => (m.unsure ? { shape: 'ring', faint: m.unsure === 'guess' } : m.icon === 'dot' ? { shape: 'circle' } : m.icon ? { shape: 'icon', icon: m.icon } : book[m.kind]);
export interface Span { from: number; to: number }
export const keyOf = (t: Thing) => `${t.kind}:${t.id}`;

/** Mean daily volume over the months a window touches. Null without a series; 0 when none of it is in the window. */
export function rateIn(s: Series | undefined, w: Span): number | null {
  if (!s) return null;
  const p = s.points.filter((x) => x.t + 31 * DAY > w.from && x.t < w.to);
  return p.length ? p.reduce((sum, x) => sum + x.v, 0) / p.length / 30.4 : 0;
}
/** A well known only from the company's files: it has a place and a basis, but no rate or status. One scene can hold both kinds. */
const fromFiles = (scene: Scene, t: Thing) => t.kind === 'well' && (scene.about === 'subsurface' || t.facts.location_status !== undefined);
export const wellRate = (scene: Scene, t: Thing, w: Span) => rateIn(scene.series.get(t.id), w) ?? Number(t.facts.rate_bbl_per_day ?? 0);
export const shown = (t: Thing, w: Span) => t.time === null || (t.time >= w.from && t.time <= w.to);

export const toneOf = (t: Thing): Tone => (t.kind === 'fault' ? 'fault' : LAYERS[(t.sheet?.layer ?? 0) % LAYERS.length]);

/** Builds frames for one scene. A mark that hasn't changed is the same object as last time, so comparing is cheap. */
export class Frames {
  private kept = new Map<string, Mark>();
  constructor(readonly scene: Scene) {}
  at(w: Span): Mark[] {
    // A map of survey lines or surfaces is read by names, and so are the few wells on it. The page leaves out a name that has no room.
    const { scene } = this, out: Mark[] = [], named = scene.things.some((t) => t.kind === 'line' || t.sheet);
    for (const t of scene.things) {
      if (!shown(t, w)) continue;
      const key = keyOf(t), plan = isPlan(t.kind), usual = plan ? (t.kind === 'line' ? LINE_START : 0) : t.kind === 'earthquake' ? quakeSize(Number(t.facts.magnitude ?? 1)) : fromFiles(scene, t) ? PLAIN_WELL : wellSize(wellRate(scene, t, w)), old = this.kept.get(key);
      const idle = t.kind === 'well' && !fromFiles(scene, t) && t.facts.status !== 'injecting', { size = usual, label, ...looks } = scene.style ? looksOf(scene, t, t.kind === 'well' && !fromFiles(scene, t) ? wellRate(scene, t, w) : null, idle) : ({} as Looks);
      if (old && old.size === size) { out.push(old); continue; }
      const focus = t.id === scene.focus;
      const m: Mark = { ...looks, key, kind: t.kind, at: t.at, path: t.path, ...(t.wall ? { wall: t.wall } : {}), ...(t.sheet ? { sheet: t.sheet } : {}), size, focus, guess: t.facts.depth_set === true, label: label !== undefined ? label : focus || t.kind === 'line' || t.kind === 'area' || (named && t.kind === 'well') ? t.label : null, tone: t.sheet ? toneOf(t) : plan ? (t.kind === 'area' ? 'idle' : 'survey') : t.kind === 'earthquake' ? 'quake' : fromFiles(scene, t) || t.facts.status === 'injecting' ? 'well' : 'idle' };
      this.kept.set(key, m); out.push(m);
    }
    return out;
  }
}

/** What changed between two frames. Renderers use this instead of each working out their own. */
export function changes(before: Map<string, Mark>, now: Mark[]): { add: Mark[]; change: Mark[]; remove: string[]; next: Map<string, Mark> } {
  const next = new Map(now.map((m) => [m.key, m])), add: Mark[] = [], change: Mark[] = [];
  for (const m of now) { const old = before.get(m.key); if (!old) add.push(m); else if (old !== m) change.push(m); }
  return { add, change, remove: [...before.keys()].filter((k) => !next.has(k)), next };
}

export function windowStats(scene: Scene, w: Span): string {
  const q = scene.things.filter((t) => t.kind === 'earthquake' && shown(t, w)), from = scene.drawn_from_magnitude;
  const top = q.reduce<Thing | null>((m, t) => (!m || Number(t.facts.magnitude ?? -9) > Number(m.facts.magnitude ?? -9) ? t : m), null);
  return `${q.length} earthquake${q.length === 1 ? '' : 's'}${from == null ? '' : ` ≥ M${from}`} in window${top ? ` · largest ${top.label.split(' ')[0]} on ${new Date(top.time!).toISOString().slice(0, 10)}` : ''}`;
}

const km = (m: number) => `${Math.round(m / 100) / 10} km`;
const deep = (m: number) => `${Math.round(m).toLocaleString('en-US')} m`;
/** What a popup says about a line, a section, an area or a surface. */
function planned(t: Thing, here: string[]): { title: string; lines: string[] } {
  const f = t.facts, from = f.source ? [`Source: ${f.source}`] : [], long = typeof f.length_km === 'number' ? `, ${f.length_km} km` : '', shots = f.first_shot === null ? '' : `, shots ${f.first_shot} to ${f.last_shot}`;
  if (t.kind === 'line') return { title: t.label, lines: [`Survey line${long}${shots}`, `${f.location_status}: ${f.basis}`, ...from] };
  if (t.kind === 'area') return { title: t.label, lines: [`Area (from ${f.source_crs})`, `${f.location_status}: ${f.basis}`, ...from] };
  if (t.sheet) return { title: t.label, lines: [...here, `${t.kind === 'fault' ? 'Interpreted faults' : 'Interpreted surface'} from a 3D model, ${deep(Number(f.top))} to ${deep(Number(f.bottom))} below sea level`, `${f.location_status}: ${f.basis}`, ...from] };
  return {
    title: t.label, lines: [
      `Interpreted section${long} of ${f.line}${shots}`,
      f.unit === 'm' ? `${km(Number(f.top))} to ${km(Number(f.bottom))} below sea level` : `${f.top} to ${f.bottom} s of two-way travel time, so its depth is not known`,
      `Placed from the numbers read along its top, to within ${f.within_km} km`, ...(f.doubts ? [`Doubt: ${f.doubts}`] : []), ...from],
  };
}

/** What lies under the point picked on a surface: that one first, then the others there, from the top down. `m`: metres below sea level. */
export const depthsHere = (picked: number, others: Array<{ label: string; m: number }>) => [`Here: ${deep(picked)} below sea level`, ...(others.length ? [`Also here: ${[...others].sort((a, b) => a.m - b.m).map((o) => `${o.label} at ${deep(o.m)}`).join(', ')}`] : [])];
/** What a popup says, as text. The page builds the elements, so a name from a file can never become markup. */
export function popup(scene: Scene, t: Thing, w: Span, here: string[] = []): { title: string; lines: string[] } {
  if (isPlan(t.kind)) return planned(t, here);
  const f = t.facts, near = t.at.accuracy_m ? `, within ${t.at.accuracy_m} m` : '';
  if (fromFiles(scene, t)) return { title: t.label, lines: [`${t.at.lat.toFixed(5)}, ${t.at.lon.toFixed(5)}${near} (from ${t.at.given_in})`, `${f.location_status}: ${f.basis}`, ...(f.source ? [`Source: ${f.source}`] : [])] };
  if (t.kind === 'well') return { title: t.id, lines: [`${f.status}, ${f.rate_bbl_per_day} bbl/day now`, `${Math.round(wellRate(scene, t, w))} bbl/day in window`] };
  return { title: t.label, lines: [`${new Date(t.time!).toISOString().slice(0, 16).replace('T', ' ')} UTC`, depthText(typeof f.depth_km === 'number' ? Math.round(f.depth_km * 10) / 10 : null, f.depth_set, f.ground_m)] };
}

type XY = { x: number; y: number };
/** How far a point is from a line on screen. */
function off(line: XY[], p: XY): number {
  let best = Infinity;
  for (let i = 1; i < line.length; i++) { const a = line[i - 1], b = line[i], dx = b.x - a.x, dy = b.y - a.y, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1))); best = Math.min(best, Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y)); }
  return best;
}
/**
 * The mark under a point on a flat map, or the nearest within reach: a finger is wider than a small earthquake. A dot
 * comes before a path, since it is the smaller target, and a section before the line it runs along. `at` gives pixels.
 */
export function nearestMark(marks: Iterable<Mark>, at: (p: Position) => XY, p: XY, reach: number): string | null {
  const dots: Array<[number, number, string]> = [], paths: typeof dots = [];
  for (const m of marks) {
    if (m.size) { const q = at(m.at), d = Math.hypot(q.x - p.x, q.y - p.y); dots.push([Math.max(0, d - m.size), d, m.key]); }
    if (m.path && isPlan(m.kind)) { const d = off(m.path.map(at), p), half = strokeOf(m).width / 2; paths.push([Math.max(0, d - half), m.kind === 'section' ? -1 : d, m.key]); }
  }
  for (const list of [dots, paths]) { const best = list.filter((x) => x[0] <= reach).sort((a, b) => a[0] - b[0] || a[1] - b[1])[0]; if (best) return best[2]; }
  return null;
}
