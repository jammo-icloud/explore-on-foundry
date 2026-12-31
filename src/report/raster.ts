/**
 * A drawing as a PNG. Word shows the SVG; this is what programs that can't read SVG inside a Word file show
 * instead. Pure JS, so the Function needs no native module. Text uses a small public-domain 5x7 pixel font.
 */
import { PNG } from 'pngjs';
import type { Drawing, Mark } from './model';

const FONT = Buffer.from(
  '0000000000' + '00005f0000' + '0007000700' + '147f147f14' + '242a7f2a12' + '2313086462' + '3649562050' + '0008070300' + '001c224100' + '0041221c00' + '2a1c7f1c2a' + '08083e0808' + '0080703000' + '0808080808' + '0000606000' + '2010080402' +
  '3e5149453e' + '00427f4000' + '7249494946' + '2141494d33' + '1814127f10' + '2745454539' + '3c4a494931' + '4121110907' + '3649494936' + '464949291e' + '0000140000' + '0040340000' + '0008142241' + '1414141414' + '0041221408' + '0201590906' + '3e415d594e' +
  '7c1211127c' + '7f49494936' + '3e41414122' + '7f4141413e' + '7f49494941' + '7f09090901' + '3e41415173' + '7f0808087f' + '00417f4100' + '2040413f01' + '7f08142241' + '7f40404040' + '7f021c027f' + '7f0408107f' + '3e4141413e' + '7f09090906' + '3e4151215e' + '7f09192946' + '2649494932' + '03017f0103' + '3f4040403f' + '1f2040201f' + '3f4038403f' + '6314081463' + '0304780403' + '6159494d43' +
  '007f414141' + '0204081020' + '004141417f' + '0402010204' + '4040404040' + '0003070800' + '2054547840' + '7f28444438' + '3844444428' + '384444287f' + '3854545418' + '00087e0902' + '18a4a49c78' + '7f08040478' + '00447d4000' + '2040403d00' + '7f10284400' + '00417f4000' + '7c04780478' + '7c08040478' + '3844444438' + 'fc18242418' + '18242418fc' + '7c08040408' + '4854545424' + '04043f4424' + '3c4040207c' + '1c2040201c' + '3c4030403c' + '4428102844' + '4c9090907c' + '4464544c44' + '0008364100' + '0000770000' + '0041360800' + '0201020402', 'hex');

export function png(d: Drawing, scale = 3): Buffer {
  const W = Math.round(d.width * scale), H = Math.round(d.height * scale), out = new PNG({ width: W, height: H });
  out.data.fill(255);
  const paint = (x: number, y: number, ink: string, a: number) => {
    if (x < 0 || y < 0 || x >= W || y >= H || a <= 0) return;
    const i = (y * W + x) * 4, c = parseInt(ink.slice(1), 16), k = Math.min(1, a);
    [c >> 16, (c >> 8) & 255, c & 255].forEach((v, j) => { out.data[i + j] = Math.round(out.data[i + j] * (1 - k) + v * k); });
  };
  /** Everything within r of the segment, softened over one pixel. A circle is a segment of no length. */
  const stroke = (x1: number, y1: number, x2: number, y2: number, r: number, ink: string, opacity = 1) => {
    const dx = x2 - x1, dy = y2 - y1, len = dx * dx + dy * dy;
    for (let y = Math.max(0, Math.floor(Math.min(y1, y2) - r - 1)); y <= Math.min(H - 1, Math.max(y1, y2) + r + 1); y++)
      for (let x = Math.max(0, Math.floor(Math.min(x1, x2) - r - 1)); x <= Math.min(W - 1, Math.max(x1, x2) + r + 1); x++) {
        const px = x + 0.5 - x1, py = y + 0.5 - y1, t = len ? Math.max(0, Math.min(1, (px * dx + py * dy) / len)) : 0;
        paint(x, y, ink, Math.min(1, r + 0.5 - Math.hypot(px - t * dx, py - t * dy)) * opacity);
      }
  };
  /** A picture, scaled smoothly to its place. */
  const image = (m: Extract<Mark, { kind: 'image' }>) => {
    const src = PNG.sync.read(m.png), x0 = Math.round(m.x * scale), y0 = Math.round(m.y * scale), w = Math.round(m.w * scale), h = Math.round(m.h * scale);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const u = Math.max(0, Math.min(src.width - 1, ((i + 0.5) / w) * src.width - 0.5)), v = Math.max(0, Math.min(src.height - 1, ((j + 0.5) / h) * src.height - 0.5));
      const a = Math.floor(u), b = Math.floor(v), a1 = Math.min(a + 1, src.width - 1), b1 = Math.min(b + 1, src.height - 1), fu = u - a, fv = v - b, to = ((y0 + j) * W + x0 + i) * 4;
      if (x0 + i < 0 || x0 + i >= W || y0 + j < 0 || y0 + j >= H) continue;
      const at = (x: number, y: number, c: number) => src.data[(y * src.width + x) * 4 + c];
      for (let c = 0; c < 3; c++) out.data[to + c] = Math.round((at(a, b, c) * (1 - fu) + at(a1, b, c) * fu) * (1 - fv) + (at(a, b1, c) * (1 - fu) + at(a1, b1, c) * fu) * fv);
    }
  };
  const ring = (x: number, y: number, r: number, wide: number, ink: string) => { for (let j = Math.floor(y - r - wide - 1); j <= y + r + wide + 1; j++) for (let i = Math.floor(x - r - wide - 1); i <= x + r + wide + 1; i++) paint(i, j, ink, wide / 2 + 0.5 - Math.abs(Math.hypot(i + 0.5 - x, j + 0.5 - y) - r)); };
  const box = (x: number, y: number, w: number, h: number, ink: string) => { for (let j = Math.round(y); j < Math.round(y + h); j++) for (let i = Math.round(x); i < Math.round(x + w); i++) paint(i, j, ink, 1); };
  for (const m of d.marks) {
    if (m.kind === 'line') {
      const len = Math.hypot(m.x2 - m.x1, m.y2 - m.y1), at = (t: number) => [(m.x1 + ((m.x2 - m.x1) * t) / (len || 1)) * scale, (m.y1 + ((m.y2 - m.y1) * t) / (len || 1)) * scale] as const;
      for (let t = 0; t < (len || 1); t += m.dash ? 10 : len || 1) stroke(...at(t), ...at(Math.min(len, t + (m.dash ? 6 : len))), (m.width * scale) / 2, m.stroke);
    } else if (m.kind === 'poly') m.points.slice(1).forEach(([x, y], i) => stroke(m.points[i][0] * scale, m.points[i][1] * scale, x * scale, y * scale, (m.width * scale) / 2, m.stroke));
    else if (m.kind === 'rect') box(m.x * scale, m.y * scale, m.w * scale, m.h * scale, m.fill);
    else if (m.kind === 'image') image(m);
    else if (m.kind === 'circle') { stroke(m.x * scale, m.y * scale, m.x * scale, m.y * scale, m.r * scale, m.fill, m.opacity); if (m.edge) ring(m.x * scale, m.y * scale, m.r * scale, (m.edge_width ?? 1) * scale, m.edge); }
    else {
      const px = Math.max(1, Math.round((m.size * scale) / 10)), s = m.text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[–—]/g, '-').replace(/°/g, '').replace(/[^\x20-\x7e]/g, '?'), wide = s.length * 6 * px;
      const x0 = m.x * scale - (m.anchor === 'middle' ? wide / 2 : m.anchor === 'end' ? wide : 0), y0 = m.y * scale - 7 * px;
      [...s].forEach((ch, i) => { for (let c = 0; c < 5; c++) { const bits = FONT[(ch.charCodeAt(0) - 32) * 5 + c]; for (let r = 0; r < 8; r++) if (bits & (1 << r)) box(x0 + (i * 6 + c) * px, y0 + r * px, px + (m.bold ? 1 : 0), px, m.ink); } });
    }
  }
  return PNG.sync.write(out);
}
