/** Reads a PDF, keeps its figures' pictures, and later looks at each. The only part of this component that calls anything. */
import type { Later } from '../../core/component';
import { Lasting } from '../../core/later';
import type { AnalyzeResult } from '../../lib/documents';
import { enlarged, findPlots } from '../../lib/plot';
import { shrinkPng } from '../../lib/png';
import { figuresIn, LOOK, said, type Look, type Reading, type Word } from './figures';

export interface Services {
  analyze(pdf: Buffer): Promise<{ result: AnalyzeResult; resultId: string }>;
  /** One figure's picture. The reader keeps them for a day, so they are fetched at once. */
  crop(resultId: string, figure: string): Promise<Buffer>;
  /** A model that sees. */
  ask(messages: unknown[]): Promise<{ text: string; model: string }>;
  /** Plain text reading of a picture: each word or number and its middle, in pixels. Left out: small print stays unread. */
  words?(png: Buffer): Promise<Array<{ text: string; x: number; y: number }>>;
  /** The same for a few pages of the file at high resolution, in inches: its own pictures are often sharper than the cut-out ones. */
  sharp?(pdf: Buffer, pages: number[]): Promise<Array<{ text: string; x: number; y: number; page: number }>>;
}
const url = (png: Buffer) => ({ type: 'image_url', image_url: { url: `data:image/png;base64,${png.toString('base64')}`, detail: 'high' } });
/** At most this many are looked at in one file, so a single long one can't run up the bill. */
export const MAX_LOOKS = 200;
const SMALL_PRINT = 'small print', look = (id: string) => `look ${id}`;

export const readPdf = (s: Pick<Services, 'analyze'>) => async (pdf: Buffer): Promise<Reading> => { const { result, resultId } = await s.analyze(pdf); return { ...result, result_id: resultId }; };

/** A figure whose picture can't be fetched is still found by its caption, so it doesn't stop the file. */
export const keepPictures = (s: Pick<Services, 'crop'>, atOnce = 2, pause = 2000) => async (r: Reading, keep: (name: string, png: Buffer) => Promise<void>) => {
  if (!r.result_id) return;
  const queue = figuresIn(r).figures.slice(0, MAX_LOOKS), fetchOne = async (id: string) => { for (let i = 1; ; i++) try { return await s.crop(r.result_id!, id); } catch (err) { if (i === 3) throw err; await new Promise((ok) => setTimeout(ok, pause * i)); } };
  await Promise.all(Array.from({ length: atOnce }, async () => { for (let f = queue.shift(); f; f = queue.shift()) { let png: Buffer; try { png = await fetchOne(f.id); } catch (err) { console.warn(`figure ${f.id}: no picture: ${(err as Error).message}`); continue; } await keep(f.id, png); } }));
};

const lookOf = (v: unknown): Look | null => (v && !(v as { failed?: string }).failed ? v as Look : null);
/** Sections that could be given a scale: one plot, clearly found. */
const clear = (l: Look | null) => l?.said?.kind === 'seismic_section' && l.said.panels === 1 && l.plots.plots.length === 1;

export const lookLater = (s: Services): Later<Reading> => {
  const figures = (r: Reading) => figuresIn(r).figures.slice(0, MAX_LOOKS);
  const todo: Later<Reading>['todo'] = (r, learned) => {
    if (r.looks) return []; // a reading that came with its looks
    const all = figures(r), left = all.filter((f) => !(look(f.id) in learned)).map((f) => look(f.id));
    return left.length || !s.sharp || SMALL_PRINT in learned || !all.some((f) => clear(lookOf(learned[look(f.id)]))) ? left : [SMALL_PRINT];
  };
  return {
    todo,
    async step(name, { reading, learned, picture, original }) {
      if (name === SMALL_PRINT) {
        const sections = figures(reading).filter((f) => clear(lookOf(learned[look(f.id)]))), pdf = await original(), out: Record<string, Word[]> = {}; if (!pdf) throw new Lasting('the original is missing');
        const words = await s.sharp!(pdf, [...new Set(sections.map((f) => f.page))].sort((a, b) => a - b));
        for (const f of sections) for (const w of words) { const x = (w.x - f.box.x0) / (f.box.x1 - f.box.x0), y = (w.y - f.box.y0) / (f.box.y1 - f.box.y0); if (w.page === f.page && x >= 0 && x <= 1 && y >= 0 && y <= 1) (out[f.id] ??= []).push({ text: w.text, x, y }); }
        return out;
      }
      const f = figures(reading).find((x) => look(x.id) === name)!, png = await picture(f.id); if (!png) throw new Lasting('its picture was not kept');
      const plots = findPlots(png), out: Look = { plots, said: null, along: [], model: null };
      const words = f.words.map((w) => w.text).join('\n').slice(0, 2500), a = await s.ask([{ role: 'system', content: LOOK }, { role: 'user', content: [{ type: 'text', text: `Caption: ${f.caption ?? '(none)'}\nText read from the figure:\n${words || '(none)'}` }, url(shrinkPng(png))] }]);
      out.said = said(a.text); out.model = a.model;
      const top = plots.plots[0]?.lines[0] ?? 0;
      if (!s.words || !clear(out) || top < 8) return out;
      // Shot numbers are often a few pixels high. The strip above the plot, cut in rows and enlarged, several ways: what blurs in one is read in another.
      const up = Math.max(16, Math.round(plots.width * 0.011)), y = Math.max(0, Math.floor(top) - up), high = up - 3; // above the ticks' feet
      try {
        for (const [rows, by] of [[8, 3], [4, 4], [4, 5], [6, 5], [6, 8]]) {
          const wide = Math.ceil(plots.width / rows), parts = Array.from({ length: rows }, (_, i) => ({ x: i * wide, y, w: wide + 14, h: high }));
          for (const w of await s.words(enlarged(png, parts, by))) { const row = Math.floor(w.y / (high * by + 12)); if (row < rows) out.along.push({ text: w.text, x: (row * wide + w.x / by) / plots.width, y: y / plots.height }); }
        }
      } catch (err) { if (!(err instanceof Lasting)) throw err; } // its description still counts
      return out;
    },
    merge(r, learned) {
      if (r.looks) return r;
      const looks: Record<string, Look> = {}, small = (learned[SMALL_PRINT] ?? {}) as Record<string, Word[]>;
      for (const f of figures(r)) { const l = lookOf(learned[look(f.id)]); if (l) looks[f.id] = { ...l, along: [...l.along, ...(Array.isArray(small[f.id]) ? small[f.id] : [])] }; }
      return { ...r, looks, unfinished: todo(r, learned).length > 0 };
    },
  };
};
