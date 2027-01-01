/** Reads a PDF and looks at its figures. The only part of this component that calls anything. */
import type { AnalyzeResult } from '../../lib/documents';
import { enlarged, findPlots } from '../../lib/plot';
import { shrinkPng } from '../../lib/png';
import { figuresIn, LOOK, said, type Look, type Reading } from './figures';

export interface Services {
  analyze(pdf: Buffer): Promise<{ result: AnalyzeResult; resultId: string }>;
  /** One figure's picture. Left out: figures are found, and searchable by their words only. */
  crop?(resultId: string, figure: string): Promise<Buffer>;
  /** A model that sees. Left out: nobody says what a figure shows. */
  ask?(messages: unknown[]): Promise<{ text: string; model: string }>;
  /** Plain text reading of a picture: each word or number and its middle, in pixels. Left out: small print stays unread. */
  words?(png: Buffer): Promise<Array<{ text: string; x: number; y: number }>>;
  /** The same for a few pages of the file at high resolution, in inches: its own pictures are often sharper than the cut-out ones. */
  sharp?(pdf: Buffer, pages: number[]): Promise<Array<{ text: string; x: number; y: number; page: number }>>;
}
const url = (png: Buffer) => ({ type: 'image_url', image_url: { url: `data:image/png;base64,${png.toString('base64')}`, detail: 'high' } });

export const readPdf = (s: Services, atOnce = 2) => async (pdf: Buffer, keep?: (name: string, png: Buffer) => Promise<void>): Promise<Reading> => {
  const { result, resultId } = await s.analyze(pdf), looks: Record<string, Look> = {}, todo = figuresIn(result).figures;
  const look = async (f: (typeof todo)[number]) => {
    const png = await s.crop!(resultId, f.id); await keep?.(f.id, png);
    const plots = findPlots(png), out: Look = { plots, said: null, along: [], model: null }; looks[f.id] = out;
    if (!s.ask) return;
    const words = f.words.map((w) => w.text).join('\n').slice(0, 2500), a = await s.ask([{ role: 'system', content: LOOK }, { role: 'user', content: [{ type: 'text', text: `Caption: ${f.caption ?? '(none)'}\nText read from the figure:\n${words || '(none)'}` }, url(shrinkPng(png))] }]);
    out.said = said(a.text); out.model = a.model;
    const top = plots.plots[0]?.lines[0] ?? 0;
    if (!s.words || out.said?.kind !== 'seismic_section' || out.said.panels > 1 || plots.plots.length !== 1 || top < 8) return;
    // Shot numbers are often a few pixels high. The strip above the plot, cut in rows and enlarged, several ways: what blurs in one is read in another.
    const up = Math.max(16, Math.round(plots.width * 0.011)), y = Math.max(0, Math.floor(top) - up), high = up - 3; // above the ticks' feet
    for (const [rows, by] of [[8, 3], [4, 4], [4, 5], [6, 5], [6, 8]]) {
      const wide = Math.ceil(plots.width / rows), parts = Array.from({ length: rows }, (_, i) => ({ x: i * wide, y, w: wide + 14, h: high }));
      for (const w of await s.words(enlarged(png, parts, by))) { const row = Math.floor(w.y / (high * by + 12)); if (row < rows) out.along.push({ text: w.text, x: (row * wide + w.x / by) / plots.width, y: y / plots.height }); }
    }
  };
  // A figure that can't be fetched or described is still found by its caption, so it doesn't stop the file.
  if (s.crop) { const queue = [...todo]; await Promise.all(Array.from({ length: atOnce }, async () => { for (let f = queue.shift(); f; f = queue.shift()) try { await look(f); } catch (err) { console.warn(`figure ${f.id}: ${(err as Error).message}`); } })); }
  const sections = todo.filter((f) => looks[f.id]?.said?.kind === 'seismic_section' && looks[f.id].said!.panels === 1 && looks[f.id].plots.plots.length === 1);
  if (s.sharp && sections.length) try {
    const words = await s.sharp(pdf, [...new Set(sections.map((f) => f.page))].sort((a, b) => a - b));
    for (const f of sections) for (const w of words) { const x = (w.x - f.box.x0) / (f.box.x1 - f.box.x0), y = (w.y - f.box.y0) / (f.box.y1 - f.box.y0); if (w.page === f.page && x >= 0 && x <= 1 && y >= 0 && y <= 1) looks[f.id].along.push({ text: w.text, x, y }); }
  } catch (err) { console.warn(`its small print was not read again: ${(err as Error).message}`); }
  return { ...result, looks };
};
