/**
 * A report, before it is any particular file. It is built once (build.ts) and rendered four ways, so the
 * Markdown, Word, PDF and HTML can't disagree. Pure data.
 */
import type { Open } from './explore';
import type { ReportMap } from './scene';

export type Ink = string; // #rrggbb
export type Mark =
  | { kind: 'line'; x1: number; y1: number; x2: number; y2: number; stroke: Ink; width: number; dash?: boolean }
  | { kind: 'poly'; points: Array<[number, number]>; stroke: Ink; width: number }
  | { kind: 'rect'; x: number; y: number; w: number; h: number; fill: Ink; title?: string }
  | { kind: 'circle'; x: number; y: number; r: number; fill: Ink; title?: string; opacity?: number; edge?: Ink; edge_width?: number }
  | { kind: 'image'; x: number; y: number; w: number; h: number; png: Buffer }
  | { kind: 'text'; x: number; y: number; text: string; size: number; ink: Ink; bold?: boolean; anchor?: 'start' | 'middle' | 'end' };

/** A figure as a few simple marks, so every format draws the same one. Units are points; y goes down. */
export interface Drawing { width: number; height: number; marks: Mark[] }
export interface Figure { n: number; title: string; caption: string; alt: string; cites: number[]; drawing: Drawing; map?: ReportMap; open?: Open }

export interface Source {
  n: number;
  name: string;
  where: string;            // "page 1", "curve GR, 1500 to 2100 m"
  quote: string;
  url: string | null;       // https only
  private: boolean;
  notes: string[];          // checks against the regulator, and what isn't established
}
export interface Finding {
  text: string;
  cites: number[];
  /** Said in the report beside the finding: no source, a source that's gone, numbers its sources don't have. */
  flags: string[];
}
export interface Report {
  title: string;
  made_at: string;          // ISO
  notices: string[];
  sections: Array<{ heading: string; findings: Finding[] }>;
  figures: Figure[];
  sources: Source[];
  method: string;
}
export interface File { name: string; type: string; bytes: Buffer }
export const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
/** Characters XML 1.0 forbids would make a Word file unreadable; control characters help no format. */
export const clean = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ufffe\uffff]/g, '').replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '');
export const esc = (s: string) => clean(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
