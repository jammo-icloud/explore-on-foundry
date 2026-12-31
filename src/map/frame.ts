/**
 * One frame: exactly what to draw at this moment. Built here from the scene and the time window, so what is
 * hidden, how big it is and what it says can't differ between engines. A renderer only draws the marks. Pure.
 */
import { depthText } from '../lib/depths';
import type { Kind, Position, Scene, Series, Thing } from './scene';
import { PLAIN_WELL, quakeSize, wellSize, type Tone } from './style';
import { DAY } from './timeline';

export interface Mark {
  key: string; kind: Kind; at: Position; path: Position[] | null;
  size: number;            // radius, screen pixels
  tone: Tone; focus: boolean;
  /** Its depth wasn't measured. An engine that shows depth draws it hollow. */
  guess: boolean;
  /** Always on screen beside the mark. The page draws it, over any engine. */
  label: string | null;
}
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

/** Builds frames for one scene. A mark that hasn't changed is the same object as last time, so comparing is cheap. */
export class Frames {
  private kept = new Map<string, Mark>();
  constructor(readonly scene: Scene) {}
  at(w: Span): Mark[] {
    const { scene } = this, out: Mark[] = [];
    for (const t of scene.things) {
      if (!shown(t, w)) continue;
      const key = keyOf(t), size = t.kind === 'earthquake' ? quakeSize(Number(t.facts.magnitude ?? 1)) : fromFiles(scene, t) ? PLAIN_WELL : wellSize(wellRate(scene, t, w)), old = this.kept.get(key);
      if (old && old.size === size) { out.push(old); continue; }
      const focus = t.id === scene.focus;
      const m: Mark = { key, kind: t.kind, at: t.at, path: t.path, size, focus, guess: t.facts.depth_set === true, label: focus ? t.label : null, tone: t.kind === 'earthquake' ? 'quake' : fromFiles(scene, t) || t.facts.status === 'injecting' ? 'well' : 'idle' };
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

/** What a popup says, as text. The page builds the elements, so a name from a file can never become markup. */
export function popup(scene: Scene, t: Thing, w: Span): { title: string; lines: string[] } {
  const f = t.facts, near = t.at.accuracy_m ? `, within ${t.at.accuracy_m} m` : '';
  if (fromFiles(scene, t)) return { title: t.label, lines: [`${t.at.lat.toFixed(5)}, ${t.at.lon.toFixed(5)}${near} (from ${t.at.given_in})`, `${f.location_status}: ${f.basis}`] };
  if (t.kind === 'well') return { title: t.id, lines: [`${f.status}, ${f.rate_bbl_per_day} bbl/day now`, `${Math.round(wellRate(scene, t, w))} bbl/day in window`] };
  return { title: t.label, lines: [`${new Date(t.time!).toISOString().slice(0, 16).replace('T', ' ')} UTC`, depthText(typeof f.depth_km === 'number' ? Math.round(f.depth_km * 10) / 10 : null, f.depth_set, f.ground_m)] };
}
