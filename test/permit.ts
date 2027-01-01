// A made-up permit for SWD-034 with one figure, and a model's answer about that figure. The well's numbers are real.
import type { Access } from '../src/core/types';
import type { AnalyzeResult } from '../src/lib/documents';
import { importPermit } from '../src/lib/ingest';
import type { PermitStore } from '../src/lib/permit-store';

const poly = (x0: number, y0: number, x1: number, y1: number) => [x0, y0, x1, y0, x1, y1, x0, y1];
const LINES = ['RAILROAD COMMISSION OF TEXAS', 'PERMIT TO DISPOSE OF OIL AND GAS WASTE BY INJECTION (Form W-14)', 'Permit No. 13285', 'API No. 42-109-32395', 'Maximum surface injection pressure: 6,000 psig'];
export const permitReading = (): AnalyzeResult => ({
  content: LINES.join('\n'),
  pages: [{ pageNumber: 1, width: 8.5, height: 11, unit: 'inch', lines: [...LINES.map((content, i) => ({ content, polygon: poly(1, 0.5 + i / 2, 7, 0.7 + i / 2) })), { content: 'Radius 2640 ft', polygon: poly(3, 6, 5, 6.2) }] }],
  paragraphs: LINES.map((content, i) => ({ content, boundingRegions: [{ pageNumber: 1, polygon: poly(1, 0.5 + i / 2, 7, 0.7 + i / 2) }] })),
  figures: [{ id: '1.1', boundingRegions: [{ pageNumber: 1, polygon: poly(2, 4, 6, 8) }], caption: { content: 'Area of review' } }],
});
/** 2640 is printed on the figure. 777 is the model's own. */
export const LOOKED = { text: JSON.stringify({ kind: 'map', description: 'A map of 777 wells inside a circle of 2640 ft.', labels: [{ name: 'Radius', value: '2640 ft' }, { name: 'Wells', value: '777' }] }), model: 'm', tokens: 1 };
/** One file's bytes give one id for each owner, as in the core. */
export const putPermit = (permits: PermitStore, access: Access, name = 'hidden.pdf') => importPermit(permits, { name, bytes: Buffer.from('%PDF permit'), access, source_url: null }, { result: permitReading(), resultId: '' });
