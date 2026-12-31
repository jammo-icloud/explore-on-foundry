/**
 * The report as a PDF: selectable text, vector figures, links from each citation to its source and on to the
 * original. It uses Helvetica, which every PDF reader has, so no font is embedded; that covers western
 * European letters. A character outside them prints as "?", and the PDF says so.
 */
import { deflateSync } from 'node:zlib';
import { PNG } from 'pngjs';
import { OPEN, openText } from './explore';
import { clean, day, type Drawing, type Report } from './model';

const REG = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const BOLD = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];
// Windows-1252 where it differs from Latin-1, with Helvetica's widths (regular, bold).
const EXTRA: Record<string, [number, number, number]> = { '€': [0x80, 556, 556], '…': [0x85, 1000, 1000], '‘': [0x91, 222, 278], '’': [0x92, 222, 278], '“': [0x93, 333, 500], '”': [0x94, 333, 500], '•': [0x95, 350, 350], '–': [0x96, 556, 556], '—': [0x97, 1000, 1000], '™': [0x99, 1000, 1000] };
const LATIN: Record<string, number> = { '°': 400, '±': 584, '×': 584, '÷': 584, '²': 333, '³': 333, '¹': 333, '·': 278, 'µ': 556, '½': 834, '¼': 834, '¾': 834, '§': 556, '©': 737, '®': 737, 'ß': 611, 'æ': 889, 'Æ': 1000, 'ø': 611, 'Ø': 778, 'ð': 556, 'Ð': 722, 'þ': 556, 'Þ': 667, '£': 556, '¢': 556 };
const SWAP: Record<string, string> = { '≥': '>=', '≤': '<=', '≈': '~', '→': '->', '−': '-', '‑': '-', '‐': '-', '′': "'", '″': '"', '\u00a0': ' ', '\u202f': ' ', '\u2009': ' ', '\t': ' ', 'Δ': 'Delta', 'μ': 'µ', 'ﬁ': 'fi', 'ﬂ': 'fl' };

const known = (c: string) => (c >= ' ' && c <= '~') || (c >= '\u00a1' && c <= '\u00ff') || c in EXTRA;
/** Only characters Helvetica has. `lost` counts the ones it doesn't. */
export function latin(s: string, lost = { n: 0 }): string {
  return [...clean(s).normalize('NFC')].map((c) => c === '\n' ? c : known(c) ? c : SWAP[c] ?? (([base] = c.normalize('NFD')) => base !== c && known(base) ? base : (lost.n++, '?'))()).join('');
}
export function width(s: string, size: number, bold = false): number {
  const t = bold ? BOLD : REG; let w = 0;
  for (const c of s) { const k = c.charCodeAt(0); w += k >= 32 && k <= 126 ? t[k - 32] : EXTRA[c]?.[bold ? 2 : 1] ?? LATIN[c] ?? t[c.normalize('NFD').charCodeAt(0) - 32] ?? 600; }
  return (w * size) / 1000;
}
const bytesOf = (s: string) => Buffer.from([...s].map((c) => EXTRA[c]?.[0] ?? c.charCodeAt(0)));
const str = (s: string) => `(${bytesOf(s).toString('latin1').replace(/[\\()]/g, '\\$&')})`;
const f2 = (v: number) => String(Math.round(v * 100) / 100);
const rgb = (h: string) => [1, 3, 5].map((i) => f2(parseInt(h.slice(i, i + 2), 16) / 255)).join(' ');

/** A PNG as a PDF image. With 256 colours or fewer it keeps a colour table, which is a third of the size. */
function picture(bytes: Buffer): Buffer {
  const p = PNG.sync.read(bytes), n = p.width * p.height, index = Buffer.alloc(n), full = Buffer.alloc(n * 3), seen = new Map<number, number>();
  for (let i = 0; i < n; i++) { const c = p.data.readUInt32BE(i * 4) >>> 8; full.writeUIntBE(c, i * 3, 3); if (seen.size <= 256) { if (!seen.has(c)) seen.set(c, seen.size); index[i] = seen.get(c)! & 255; } }
  const few = seen.size <= 256, z = deflateSync(few ? index : full);
  const space = few ? `[/Indexed/DeviceRGB ${seen.size - 1}<${[...seen.keys()].map((c) => c.toString(16).padStart(6, '0')).join('')}>]` : '/DeviceRGB';
  return Buffer.concat([Buffer.from(`<</Type/XObject/Subtype/Image/Width ${p.width}/Height ${p.height}/BitsPerComponent 8/ColorSpace${space}/Filter/FlateDecode/Length ${z.length}>>stream\n`), z, Buffer.from('\nendstream')]);
}

interface Bit { text: string; bold?: boolean; ink?: string; to?: number | string } // to: a source number, or an address
const INK = '#191919', SOFT = '#5f5f5f', LINK = '#1f63b5';
const W = 612, H = 792, M = 64, FOOT = 60;

export function pdf(r: Report): Buffer {
  const lost = { n: 0 }, L = (s: string) => latin(s, lost);
  type Page = { ops: string[]; links: Array<{ box: number[]; to: number | string }> };
  const pages: Page[] = [], spots = new Map<number, { page: number; y: number }>(), marks: Array<{ title: string; page: number; y: number }> = [];
  const images: Buffer[] = [], clear: number[] = []; // pictures, and the opacities circles use
  let page!: Page, y = 0;
  const turn = () => { page = { ops: [], links: [] }; pages.push(page); y = H - M; };
  const room = (h: number) => { if (y - h < FOOT) turn(); };
  turn();
  const put = (x: number, yy: number, s: string, size: number, ink = INK, bold = false) => page.ops.push(`BT ${rgb(ink)} rg /F${bold ? 2 : 1} ${size} Tf ${f2(x)} ${f2(yy)} Td ${str(s)} Tj ET`);

  /** Words onto lines. A word too long for a line (an address, a table row) is cut to fit. */
  function lines(bits: Bit[], size: number, wide: number): Array<Array<Bit & { w: number }>> {
    const out: Array<Array<Bit & { w: number }>> = [[]]; let x = 0;
    for (const b of bits) for (let word of L(b.text).split(/(\n| +)/)) {
      if (!word) continue;
      if (word === '\n') { out.push([]); x = 0; continue; }
      let w = width(word, size, b.bold);
      if (/^ +$/.test(word)) { if (x) { out.at(-1)!.push({ ...b, text: word, w }); x += w; } continue; }
      if (x + w > wide && x) { out.push([]); x = 0; }
      while (w > wide) { let k = word.length - 1; while (k > 1 && width(word.slice(0, k), size, b.bold) > wide) k--; out.at(-1)!.push({ ...b, text: word.slice(0, k), w: width(word.slice(0, k), size, b.bold) }); out.push([]); word = word.slice(k); w = width(word, size, b.bold); }
      out.at(-1)!.push({ ...b, text: word, w }); x += w;
    }
    return out;
  }
  function para(bits: Bit[], o: { size?: number; ink?: string; indent?: number; after?: number; bar?: string; fill?: string } = {}) {
    const size = o.size ?? 10.5, lead = size * 1.42, left = M + (o.indent ?? 0);
    for (const line of lines(bits, size, W - M - left)) {
      room(lead); y -= lead;
      if (o.fill) page.ops.push(`${rgb(o.fill)} rg ${f2(left - 10)} ${f2(y - size * 0.4)} ${f2(W - M - left + 10)} ${f2(lead)} re f`);
      if (o.bar) page.ops.push(`${rgb(o.bar)} rg ${f2(left - 10)} ${f2(y - size * 0.4)} 2.5 ${f2(lead)} re f`);
      let x = left;
      for (let i = 0; i < line.length;) { // neighbouring words of one kind go out together, so text copies cleanly
        const b = line[i]; let s = '', w = 0; const at = x;
        while (i < line.length && line[i].to === b.to && line[i].bold === b.bold && line[i].ink === b.ink) { s += line[i].text; w += line[i].w; i++; }
        put(at, y, s, size, b.to !== undefined ? LINK : b.ink ?? o.ink ?? INK, b.bold); x += w;
        if (b.to !== undefined && s.trim()) page.links.push({ box: [at, y - size * 0.25, at + w, y + size * 0.8], to: b.to });
      }
    }
    y -= o.after ?? 7;
  }
  /** A heading stays with what follows it. */
  const heading = (s: string, next = 46) => { room(34 + next); y -= 14; marks.push({ title: s, page: pages.length - 1, y: y + 2 }); para([{ text: s, bold: true }], { size: 14, after: 4 }); };
  const cite = (ns: number[]): Bit[] => ns.flatMap((n) => [{ text: ' ' }, { text: `[${n}]`, to: n }]);

  function draw(d: Drawing) {
    const k = Math.min(1, (W - 2 * M) / d.width), h = d.height * k;
    room(h + 50); y -= h;
    const X = (v: number) => f2(M + v * k), Y = (v: number) => f2(y + h - v * k);
    for (const m of d.marks) {
      if (m.kind === 'line') page.ops.push(`q ${rgb(m.stroke)} RG ${f2(m.width * k)} w ${m.dash ? '[6 4] 0 d ' : ''}${X(m.x1)} ${Y(m.y1)} m ${X(m.x2)} ${Y(m.y2)} l S Q`);
      else if (m.kind === 'poly' && m.points.length > 1) page.ops.push(`q ${rgb(m.stroke)} RG ${f2(m.width * k)} w 1 j 1 J ${m.points.map(([a, b], i) => `${X(a)} ${Y(b)} ${i ? 'l' : 'm'}`).join(' ')} S Q`);
      else if (m.kind === 'rect') page.ops.push(`${rgb(m.fill)} rg ${X(m.x)} ${Y(m.y + m.h)} ${f2(m.w * k)} ${f2(m.h * k)} re f`);
      else if (m.kind === 'circle') { // four curves
        const c = 0.5523 * m.r, q = (a: number, b: number) => `${X(m.x + a)} ${Y(m.y + b)}`, R = m.r;
        if (m.opacity !== undefined && !clear.includes(m.opacity)) clear.push(m.opacity);
        page.ops.push(`q ${m.opacity === undefined ? '' : `/G${clear.indexOf(m.opacity)} gs `}${m.edge ? `${rgb(m.edge)} RG ${f2((m.edge_width ?? 1) * k)} w ` : ''}${rgb(m.fill)} rg ${q(R, 0)} m ${q(R, c)} ${q(c, R)} ${q(0, R)} c ${q(-c, R)} ${q(-R, c)} ${q(-R, 0)} c ${q(-R, -c)} ${q(-c, -R)} ${q(0, -R)} c ${q(c, -R)} ${q(R, -c)} ${q(R, 0)} c h ${m.edge ? 'B' : 'f'} Q`);
      } else if (m.kind === 'image') {
        images.push(m.png); page.ops.push(`q ${f2(m.w * k)} 0 0 ${f2(m.h * k)} ${X(m.x)} ${Y(m.y + m.h)} cm /I${images.length - 1} Do Q`);
      } else if (m.kind === 'text') { const s = L(m.text), w = width(s, m.size, m.bold); put(M + (m.x - (m.anchor === 'middle' ? w / 2 : m.anchor === 'end' ? w : 0)) * k, y + h - m.y * k, s, Math.round(m.size * k * 100) / 100, m.ink, m.bold); }
    }
    y -= 4;
  }

  para([{ text: r.title, bold: true }], { size: 22, after: 2 });
  para([{ text: day(r.made_at) }], { ink: SOFT, after: 12 });
  r.notices.forEach((x) => para([{ text: x }], { indent: 12, bar: '#f2a600', fill: '#fff6e5', after: 0 }));
  if (r.notices.length) y -= 8;
  for (const s of r.sections) {
    heading(s.heading);
    for (const f of s.findings) { para([{ text: f.text }, ...cite(f.cites)], { after: f.flags.length ? 0 : 7 }); f.flags.forEach((x, i) => para([{ text: x }], { size: 9.5, ink: SOFT, after: i === f.flags.length - 1 ? 7 : 0 })); }
  }
  if (r.figures.length) heading('Figures', r.figures[0].drawing.height + 60);
  for (const g of r.figures) { draw(g.drawing); para([{ text: `Figure ${g.n}. ${g.title}.`, bold: true }, { text: ` ${g.caption}` }, ...cite(g.cites)], { size: 9.5, ink: SOFT, after: g.open ? 3 : 18 }); if (g.open) para([{ text: OPEN, to: g.open.url }, { text: openText(g.open) }], { size: 9.5, ink: SOFT, after: 18 }); }
  if (r.sources.length) heading('Sources');
  for (const s of r.sources) {
    room(48); spots.set(s.n, { page: pages.length - 1, y });
    para([{ text: `[${s.n}] `, bold: true }, s.url ? { text: s.name, to: s.url } : { text: s.name, bold: true }, { text: `, ${s.where}${s.private ? ' (private to the author)' : ''}` }], { after: 2 });
    para([{ text: s.quote }], { size: 9.5, indent: 14, bar: '#dcdcdc', after: s.notes.length ? 2 : 10 });
    s.notes.forEach((x, i) => para([{ text: x }], { size: 9.5, ink: SOFT, after: i === s.notes.length - 1 ? 10 : 0 }));
  }
  heading('How this was made');
  para([{ text: r.method }], { size: 9.5, ink: SOFT });
  if (lost.n) para([{ text: `${lost.n} characters outside the western European alphabet are shown as "?" in this PDF. The Word, HTML and Markdown versions have them.` }], { size: 9.5, ink: SOFT });

  // Objects: 1 catalog, 2 page tree, 3 and 4 fonts, 5 information, 6 outline, then the rest.
  const objs: Buffer[] = []; const add = (b: string | Buffer) => { objs.push(Buffer.isBuffer(b) ? b : Buffer.from(b, 'latin1')); return objs.length; };
  for (let i = 0; i < 6; i++) add('');
  const pics = images.map((b, i) => `/I${i} ${add(picture(b))} 0 R`).join(''), extra = `${pics && `/XObject<<${pics}>>`}${clear.length ? `/ExtGState<<${clear.map((a, i) => `/G${i}<</ca ${a}>>`).join('')}>>` : ''}`;
  const first = objs.length + 1, pageId = (i: number) => first + i * 2;
  const uri = (u: string) => u.replace(/[^\x21-\x7e]/g, encodeURIComponent).replace(/[\\()]/g, '\\$&');
  pages.forEach((p, i) => {
    page = p; put(W - M - width(`${i + 1} of ${pages.length}`, 9), 34, `${i + 1} of ${pages.length}`, 9, SOFT);
    const annots = p.links.flatMap((l) => {
      const spot = typeof l.to === 'number' ? spots.get(l.to) : null;
      if (typeof l.to === 'number' && !spot) return [];
      return [`<</Type/Annot/Subtype/Link/Border[0 0 0]/Rect[${l.box.map(f2).join(' ')}]${spot ? `/Dest[${pageId(spot.page)} 0 R/XYZ 0 ${f2(spot.y)} null]` : `/A<</S/URI/URI(${uri(String(l.to))})>>`}>>`];
    });
    add(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${W} ${H}]/Resources<</Font<</F1 3 0 R/F2 4 0 R>>${extra}>>/Contents ${pageId(i) + 1} 0 R/Annots[${annots.join('')}]>>`);
    const z = deflateSync(Buffer.from(p.ops.join('\n'), 'latin1'));
    add(Buffer.concat([Buffer.from(`<</Length ${z.length}/Filter/FlateDecode>>stream\n`), z, Buffer.from('\nendstream')]));
  });
  const o0 = objs.length + 1;
  marks.forEach((m, i) => add(`<</Title${str(L(m.title))}/Parent 6 0 R${i ? `/Prev ${o0 + i - 1} 0 R` : ''}${i < marks.length - 1 ? `/Next ${o0 + i + 1} 0 R` : ''}/Dest[${pageId(m.page)} 0 R/XYZ 0 ${f2(m.y)} null]>>`));
  const set = (i: number, s: string) => { objs[i - 1] = Buffer.from(s, 'latin1'); };
  set(1, '<</Type/Catalog/Pages 2 0 R/Outlines 6 0 R/Lang(en)/ViewerPreferences<</DisplayDocTitle true>>>>');
  set(2, `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${pageId(i)} 0 R`).join(' ')}]>>`);
  set(3, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>');
  set(4, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica-Bold/Encoding/WinAnsiEncoding>>');
  set(5, `<</Title${str(L(r.title))}/Creator(Explore)/CreationDate(D:${r.made_at.replace(/\D/g, '').slice(0, 14)}Z)>>`);
  set(6, `<</Type/Outlines/First ${o0} 0 R/Last ${o0 + marks.length - 1} 0 R/Count ${marks.length}>>`);
  const out: Buffer[] = [Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n', 'latin1')], at: number[] = []; let pos = out[0].length;
  objs.forEach((b, i) => { at.push(pos); const o = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), b, Buffer.from('\nendobj\n')]); out.push(o); pos += o.length; });
  out.push(Buffer.from(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size ${objs.length + 1}/Root 1 0 R/Info 5 0 R>>\nstartxref\n${pos}\n%%EOF\n`));
  return Buffer.concat(out);
}
