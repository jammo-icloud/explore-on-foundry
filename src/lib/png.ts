/**
 * Shrink a PNG for a vision call. Document Intelligence crops a figure at the scan's resolution
 * (page 46 of SWD-034's permit file comes back at 30 MB), more than a chat request allows and far
 * more than the model looks at: it scales an image to 2048 px on the long side itself.
 *
 * Box-averages by a whole factor, so no detail is invented. Pure JS (pngjs): no native module to
 * build for the Function's Linux host.
 */

import { PNG } from 'pngjs';

export function shrinkPng(png: Buffer, maxSide = 2048): Buffer {
  const src = PNG.sync.read(png);
  const k = Math.ceil(Math.max(src.width, src.height) / maxSide);
  if (k <= 1) return png;
  const w = Math.floor(src.width / k), h = Math.floor(src.height / k);
  const out = new PNG({ width: w, height: h });
  const n = k * k;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let dy = 0; dy < k; dy++) {
        let i = ((y * k + dy) * src.width + x * k) * 4;
        for (let dx = 0; dx < k; dx++, i += 4) { r += src.data[i]; g += src.data[i + 1]; b += src.data[i + 2]; a += src.data[i + 3]; }
      }
      const o = (y * w + x) * 4;
      out.data[o] = r / n; out.data[o + 1] = g / n; out.data[o + 2] = b / n; out.data[o + 3] = a / n;
    }
  }
  return PNG.sync.write(out);
}
