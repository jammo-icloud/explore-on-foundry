/**
 * How things look, for every engine and for reports. Two halves:
 * - what a mark MEANS (its tone, size and emphasis) is decided here, once;
 * - what SHAPE an engine gives each kind (circle, icon, column) is that engine's SymbolBook. The legend is
 *   drawn from the same book, so it can't disagree with the map. Pure.
 */
import type { Kind } from './scene';

export type Theme = 'light' | 'dark';
export type Tone = 'well' | 'idle' | 'quake' | 'survey';
export const TONES: Record<Theme, Record<Tone, string>> = {
  light: { well: '#2e7d32', idle: '#999999', quake: '#d1495b', survey: '#5b4bc4' },
  dark: { well: '#6cc070', idle: '#999999', quake: '#ff6b7d', survey: '#a79bf5' },
};
export const OPACITY: Record<Tone, number> = { well: 0.55, idle: 0.55, quake: 0.8, survey: 0.8 };
/** How a path is drawn on a map, in screen pixels. A section is a broad band under its own line, so both are seen. `casing`: a thin edge that sets it off from the background. */
export interface Stroke { width: number; alpha: number; casing: boolean; /** A dot where it ends. */ end: boolean; /** How opaque its inside is: 0 is none. */ fill: number }
export const STROKES: Record<Kind, Stroke> = {
  well: { width: 2, alpha: 1, casing: true, end: true, fill: 0 }, earthquake: { width: 2, alpha: 1, casing: true, end: true, fill: 0 },
  line: { width: 2, alpha: 1, casing: true, end: false, fill: 0 }, section: { width: 10, alpha: 0.4, casing: false, end: false, fill: 0 }, area: { width: 2, alpha: 1, casing: true, end: false, fill: 0.06 },
};
/** The block of ground (block.ts): its top and the lines on it, and its sides. See-through, so the map and the marks stay readable. */
export const EARTH: Record<Theme, { top: string; line: string; side: string }> = { light: { top: '#639922', line: '#3b6d11', side: '#a8651a' }, dark: { top: '#97c459', line: '#c0dd97', side: '#ef9f27' } };
export const EDGE: Record<Theme, { plain: string; focus: string }> = { light: { plain: '#ffffff', focus: '#000000' }, dark: { plain: '#ffffff', focus: '#ffffff' } };

/** Simple outlines on a 24 by 24 grid. Any engine can turn one into an image; the legend draws them as they are. */
export const ICONS = {
  'disposal-well': 'M12 2v13M7 10l5 6 5-6M4 21h16',
  derrick: 'M12 2 5 22M12 2l7 20M8.5 12h7M7 17h10M10 7h4',
  burst: 'M12 2l2.2 6.4L21 7l-4.6 5L21 17l-6.8-1.4L12 22l-2.2-6.4L3 17l4.6-5L3 7l6.8 1.4z',
} as const;
export type IconName = keyof typeof ICONS;
export type Shape = { shape: 'circle' } | { shape: 'icon'; icon: IconName } | { shape: 'column' } | { shape: 'sphere' } | { shape: 'line' } | { shape: 'band' } | { shape: 'area' };
export type SymbolBook = Record<Kind, Shape>;
/** The same in every engine: they are where they are, and have no symbol to choose. */
export const PLANS: Pick<SymbolBook, 'line' | 'section' | 'area'> = { line: { shape: 'line' }, section: { shape: 'band' }, area: { shape: 'area' } };
export const CIRCLES: SymbolBook = { well: { shape: 'circle' }, earthquake: { shape: 'circle' }, ...PLANS };

/** Piecewise-linear between [x, y] stops, held at both ends. */
export function ramp(x: number, stops: Array<[number, number]>): number {
  if (x <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) { const [x0, y0] = stops[i - 1], [x1, y1] = stops[i]; if (x <= x1) return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0); }
  return stops[stops.length - 1][1];
}
/** Radii in screen pixels. An engine that draws in metres scales from these, so sizes always mean the same. */
export const wellSize = (bblPerDay: number) => ramp(bblPerDay, [[0, 3], [5000, 7], [20000, 13], [40000, 18]]);
export const quakeSize = (magnitude: number) => ramp(magnitude, [[1, 3], [3, 8], [5, 18]]);
export const PLAIN_WELL = 6;
/** The dot at a survey line's first shot. */
export const LINE_START = 3.5;
