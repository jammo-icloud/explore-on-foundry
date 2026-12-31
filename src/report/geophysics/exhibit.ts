/**
 * What the geophysics pieces hand to a report: a figure, a table, or a refusal that says why. Each carries what a
 * geophysicist checks first: how it was made, its units, how wrong it may be, and its sources. Pure data.
 */
import type { Drawing, Mark } from '../model';

export interface Basis { method: string; units: string; uncertainty: string; cites: number[] }
export interface FigureExhibit extends Basis { kind: 'figure'; title: string; caption: string; alt: string; drawing: Drawing }
export interface TableExhibit extends Basis { kind: 'table'; title: string; caption: string; columns: Array<{ name: string; right?: boolean }>; rows: string[][] }
/** Asked for and not honest to give. The report says so, rather than leaving a gap nobody notices. */
export interface Refusal { kind: 'refused'; title: string; why: string; needs: string; cites: number[] }
export type Exhibit = FigureExhibit | TableExhibit | Refusal;

export const INK = '#191919', SOFT = '#5f5f5f', GRID = '#e4e4e4', BLUE = '#257de0', ORANGE = '#f47230', WASH = '#d3e5f9', WHITE = '#ffffff', W = 468;
export const text = (x: number, y: number, s: string, o: Partial<Extract<Mark, { kind: 'text' }>> = {}): Mark => ({ kind: 'text', x, y, text: s, size: 9, ink: SOFT, ...o });
export const line = (x1: number, y1: number, x2: number, y2: number, stroke = GRID, width = 1, dash = false): Mark => ({ kind: 'line', x1, y1, x2, y2, stroke, width, dash });
export const dot = (x: number, y: number, r: number, fill: string, title?: string): Mark => ({ kind: 'circle', x, y, r, fill, title });
export const whole = (v: number) => Math.round(v).toLocaleString('en-US');
export const plural = (n: number, one: string, many = `${one}s`) => `${whole(n)} ${n === 1 ? one : many}`;
export const FT_PER_KM = 3280.84;
