/** The live map for the HTML file: the shared page's markup, styles and script, as widget/build.mjs leaves them. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface LiveParts { app: string; css: string; js: string }
const FILE = join(__dirname, '..', '..', 'widget', 'report.json'); // dist/src/report -> dist/widget
let kept: LiveParts | null = null;
/** Null until the widget is built: the report then has its picture only. */
export function liveParts(): LiveParts | null {
  try { return (kept ??= JSON.parse(readFileSync(FILE, 'utf8')) as LiveParts); } catch { return null; }
}
