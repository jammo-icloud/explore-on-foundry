/**
 * How things look, for every engine and for reports. Two halves:
 * - what a mark MEANS (its tone, size and emphasis) is decided here, once;
 * - what SHAPE an engine gives each kind (circle, icon, column) is that engine's SymbolBook. The legend is
 *   drawn from the same book, so it can't disagree with the map. Pure.
 */
import { LUCIDE } from './icons';
import type { Kind } from './scene';

export type Theme = 'light' | 'dark';
/** A surface's tone is its place in the pile, from the top down. Its name is always beside its colour. */
export const LAYERS = ['layer1', 'layer2', 'layer3', 'layer4', 'layer5', 'layer6', 'layer7', 'layer8'] as const;
export type Tone = 'well' | 'idle' | 'quake' | 'survey' | 'fault' | (typeof LAYERS)[number];
export const TONES: Record<Theme, Record<Tone, string>> = {
  light: { well: '#2e7d32', idle: '#999999', quake: '#d1495b', survey: '#5b4bc4', fault: '#d8312f', layer1: '#257de0', layer2: '#00b894', layer3: '#f2a600', layer4: '#ee7fac', layer5: '#008a17', layer6: '#f47230', layer7: '#9a6a3a', layer8: '#7d8794' },
  dark: { well: '#6cc070', idle: '#999999', quake: '#ff6b7d', survey: '#a79bf5', fault: '#ef6a66', layer1: '#338ced', layer2: '#00a888', layer3: '#d28e05', layer4: '#e24d8b', layer5: '#0aac23', layer6: '#e76624', layer7: '#b98a58', layer8: '#96a0ad' },
};
/** How solid a dot or a sheet is. A surface is see-through unless it is the lowest (SEE_THROUGH), so what is under it shows. */
export const OPACITY: Record<Tone, number> = { well: 0.55, idle: 0.55, quake: 0.8, survey: 0.8, fault: 1, layer1: 1, layer2: 1, layer3: 1, layer4: 1, layer5: 1, layer6: 1, layer7: 1, layer8: 1 };
export const SEE_THROUGH = 0.3;
/** How a path is drawn on a map, in screen pixels. A section is a broad band under its own line, so both are seen. `casing`: a thin edge that sets it off from the background. */
export interface Stroke { width: number; alpha: number; casing: boolean; /** A dot where it ends. */ end: boolean; /** How opaque its inside is: 0 is none. */ fill: number }
export const STROKES: Record<Kind, Stroke> = {
  well: { width: 2, alpha: 1, casing: true, end: true, fill: 0 }, earthquake: { width: 2, alpha: 1, casing: true, end: true, fill: 0 },
  line: { width: 2, alpha: 1, casing: true, end: false, fill: 0 }, section: { width: 10, alpha: 0.4, casing: false, end: false, fill: 0 }, area: { width: 2, alpha: 1, casing: true, end: false, fill: 0.06 },
  surface: { width: 2, alpha: 1, casing: true, end: false, fill: 0 }, fault: { width: 2, alpha: 1, casing: true, end: false, fill: 0 },
};
/** The block of ground (block.ts): its top and the lines on it, and its sides. See-through, so the map and the marks stay readable. */
export const EARTH: Record<Theme, { top: string; line: string; side: string }> = { light: { top: '#639922', line: '#3b6d11', side: '#a8651a' }, dark: { top: '#97c459', line: '#c0dd97', side: '#ef9f27' } };
export const EDGE: Record<Theme, { plain: string; focus: string }> = { light: { plain: '#ffffff', focus: '#000000' }, dark: { plain: '#ffffff', focus: '#ffffff' } };

/** Simple outlines on a 24 by 24 grid. Any engine can turn one into an image; the legend draws them as they are. */
export const ICONS = {
  'disposal-well': 'M12 2v13M7 10l5 6 5-6M4 21h16',
  derrick: 'M12 2 5 22M12 2l7 20M8.5 12h7M7 17h10M10 7h4',
  burst: 'M12 2l2.2 6.4L21 7l-4.6 5L21 17l-6.8-1.4L12 22l-2.2-6.4L3 17l4.6-5L3 7l6.8 1.4z',
  ...LUCIDE,
} as const;
export type IconName = keyof typeof ICONS;
/** 'ring': dashed, for a mark whose value was guessed (`faint`: a little fill) or isn't known. */
export type Shape = { shape: 'circle' } | { shape: 'ring'; faint: boolean } | { shape: 'icon'; icon: IconName } | { shape: 'column' } | { shape: 'sphere' } | { shape: 'line' } | { shape: 'band' } | { shape: 'area' } | { shape: 'sheet' };
export type SymbolBook = Record<Kind, Shape>;
/** The same in every engine: they are where they are, and have no symbol to choose. */
export const PLANS: Pick<SymbolBook, 'line' | 'section' | 'area' | 'surface' | 'fault'> = { line: { shape: 'line' }, section: { shape: 'band' }, area: { shape: 'area' }, surface: { shape: 'sheet' }, fault: { shape: 'sheet' } };
export const CIRCLES: SymbolBook = { well: { shape: 'circle' }, earthquake: { shape: 'circle' }, ...PLANS };

/** Piecewise-linear between [x, y] stops, held at both ends. */
export function ramp(x: number, stops: Array<[number, number]>): number {
  if (x <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) { const [x0, y0] = stops[i - 1], [x1, y1] = stops[i]; if (x <= x1) return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0); }
  return stops[stops.length - 1][1];
}
/** Radii in screen pixels. An engine that draws in metres scales from these, so sizes always mean the same. */
export const RATE_SIZES: Array<[number, number]> = [[0, 3], [5000, 7], [20000, 13], [40000, 18]], MAGNITUDE_SIZES: Array<[number, number]> = [[1, 3], [3, 8], [5, 18]];
export const wellSize = (bblPerDay: number) => ramp(bblPerDay, RATE_SIZES);
export const quakeSize = (magnitude: number) => ramp(magnitude, MAGNITUDE_SIZES);
export const PLAIN_WELL = 6;
/** The dot at a survey line's first shot. */
export const LINE_START = 3.5;
