/**
 * The page inside a report's HTML file. Everything it shows is already in the file: it asks for nothing, and the
 * file's policy wouldn't let it. The picture stays until the live map is up, and stays for good if it can't start.
 */
import { overlaps, reportScene, tileArea, zoomed, type Area, type PageMap } from '../../../src/report/scene';
import { page } from '../core/page';
import type { Basemap } from '../renderers/contract';
import leaflet from '../renderers/leaflet';

const bitmap = (base64: string) => createImageBitmap(new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type: 'image/png' }));

/**
 * Tiles cut from the pictures in the file, given widest first. The sharpest goes on top, until the view is further
 * out than it was made for: then the widest does, so no edge shows. Outside them there is nothing.
 */
function savedBasemap(layers: Array<{ area: Area; image: ImageBitmap }>, attribution: string): Basemap {
  const sharp = Math.max(...layers.map((l) => l.area.z));
  return {
    attribution,
    async tile(z, x, y) {
      const t = tileArea(z, x, y), use = layers.filter((l) => overlaps(l.area, t));
      if (!use.length) throw new Error('outside the saved background');
      const size = 256 * Math.min(2, Math.ceil(window.devicePixelRatio || 1)), k = size / 256, c = document.createElement('canvas'), g = c.getContext('2d')!;
      c.width = c.height = size; g.imageSmoothingQuality = 'high';
      for (const l of z < sharp ? use.reverse() : use) { const a = zoomed(l.area, z); g.drawImage(l.image, (a.x - t.x) * k, (a.y - t.y) * k, a.w * k, a.h * k); }
      return createImageBitmap(c);
    },
  };
}

async function start() {
  const box = document.querySelector<HTMLElement>('.live')!, picture = box.parentElement!.querySelector<SVGElement>(':scope > svg')!;
  const m = JSON.parse(document.getElementById('report-map')!.textContent!) as PageMap, close = picture.querySelector('image')?.getAttribute('xlink:href')?.split(',')[1];
  const swap = (live: boolean) => { box.toggleAttribute('hidden', !live); picture.toggleAttribute('hidden', live); };
  try {
    const layers = await Promise.all([...m.around, ...(close ? [{ area: m.area, png: close }] : [])].map(async (l) => ({ area: l.area, image: await bitmap(l.png) })));
    swap(true); // first: the map measures its box as it starts
    const p = page([leaflet]); p.theme('light');
    await p.show(reportScene(m), layers.length ? savedBasemap(layers, m.credit ?? '') : null);
    if (!p.state().engine) throw new Error('no engine');
    document.getElementById('nomap')!.textContent = ''; // the caption says why there is no background
    Object.assign(window, { exploreMap: p }); // for our own checks
  } catch (err) { console.warn(`The live map can't start: ${(err as Error).message}`); swap(false); }
}
void start();
