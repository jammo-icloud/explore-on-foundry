/** The background map: Azure Maps raster tiles. One place signs them, renews the token and remembers recent tiles. */
import type { MapView } from '../../../src/lib/map';
import type { MapSettings } from '../../../src/map/look';
import type { Theme } from '../../../src/map/style';
import type { Basemap } from '../renderers/contract';

export interface Access { token: string; expires_at: string }
const API = 'https://atlas.microsoft.com/map', VERSION = 'api-version=2024-04-01';
const SETS: Record<Theme, string> = { light: 'microsoft.base.road', dark: 'microsoft.base.darkgrey' };
type Background = NonNullable<MapSettings['background']>;
/** The tile sets a background is made of, the lowest first. Names and roads are see-through, so they go over the pictures. */
const setsOf = (b: Background, t: Theme): string[] => (b === 'satellite' ? ['microsoft.imagery'] : b === 'satellite-roads' ? ['microsoft.imagery', 'microsoft.base.hybrid.road'] : b === 'road' ? [SETS.light] : b === 'dark' ? [SETS.dark] : [SETS[t]]);
const KEEP = 256; // tiles, about 60 MB decoded at most

/** A short-lived token, asked for again in its last minute, once however many are waiting. If that fails the old one is used. */
export function renewing(first: Access, renew: () => Promise<Access | null>): () => Promise<string> {
  let access = first, asking: Promise<void> | null = null;
  return async () => {
    if (Date.parse(access.expires_at) - Date.now() <= 60_000) await (asking ??= renew().then((a) => { if (a) access = a; }, () => {}).finally(() => { asking = null; }));
    return access.token;
  };
}
export function azureBasemap(first: Access, renew: () => Promise<Access | null>, fetchFn: typeof fetch = (...a) => fetch(...a), background: Background = 'auto', credit?: string): Basemap {
  const token = renewing(first, renew);
  const tiles = new Map<string, Promise<ImageBitmap>>(), year = new Date().getUTCFullYear();
  return {
    attribution: credit ?? `© ${year} Microsoft Corporation, © ${year} TomTom`,
    tile(z, x, y, theme) {
      const size = (globalThis.devicePixelRatio || 1) > 1 ? 512 : 256, sets = setsOf(background, theme), key = `${sets.join()}/${size}/${z}/${x}/${y}`, had = tiles.get(key);
      if (had) { tiles.delete(key); tiles.set(key, had); return had; }
      const got = (async () => {
        const one = async (set: string, z: number, x: number, y: number) => {
          const r = await fetchFn(`${API}/tile?${VERSION}&tilesetId=${set}&zoom=${z}&x=${x}&y=${y}&tileSize=${size}&language=en-US`, { headers: { Authorization: `jwt-sas ${await token()}` } });
          if (!r.ok) throw new Error(`tile ${r.status}`);
          return createImageBitmap(await r.blob());
        };
        if (sets.length === 1 && (z > 0 || sets[0] !== 'microsoft.imagery')) return one(sets[0], z, x, y);
        // Several sets in one tile. The pictures start at zoom 1, and a globe asks for the whole world first: that is made of the four below it.
        const parts = await Promise.all(sets.flatMap((s) => (s === 'microsoft.imagery' && z === 0 ? [0, 1, 2, 3].map(async (i) => ({ img: await one(s, 1, i % 2, i >> 1), at: [i % 2, i >> 1, 0.5] })) : [one(s, z, x, y).then((img) => ({ img, at: [0, 0, 1] }))])));
        const c = document.createElement('canvas'), g = c.getContext('2d')!; c.width = c.height = size;
        for (const { img, at: [i, j, k] } of parts) g.drawImage(img, i * size * k, j * size * k, size * k, size * k);
        return createImageBitmap(c);
      })();
      tiles.set(key, got); got.catch(() => tiles.delete(key));
      if (tiles.size > KEEP) tiles.delete(tiles.keys().next().value!); // left to the collector: an engine may still be drawing it
      return got;
    },
  };
}
/** The background a map's style asks for, or none. Who made the satellite pictures differs by place, so that credit is asked for. */
export async function backgroundFor(v: MapView, renew: () => Promise<Access | null>, fetchFn: typeof fetch = (...a) => fetch(...a)): Promise<Basemap | null> {
  const b = v.style?.map?.background ?? 'auto'; if (!v.maps || b === 'none') return null;
  let credit: string | undefined;
  if (b.startsWith('satellite')) {
    const made = [`© ${new Date().getUTCFullYear()} Microsoft Corporation`];
    try {
      const r = await fetchFn(`${API}/attribution?${VERSION}&tilesetId=microsoft.imagery&zoom=10&bounds=${(v.bbox ?? [-180, -85, 180, 85]).join(',')}`, { headers: { Authorization: `jwt-sas ${v.maps.token}` }, signal: AbortSignal.timeout(5000) });
      // Each comes as a link. Only its words are kept: the credit is put on the page as markup.
      if (r.ok) for (const c of ((await r.json()) as { copyrights?: string[] }).copyrights ?? []) made.push(new DOMParser().parseFromString(c, 'text/html').body.textContent!.replace(/[<>&]/g, '').trim());
    } catch (err) { console.warn(`the picture credit: ${(err as Error).message}`); }
    credit = [...new Set(made.filter(Boolean))].join(', ');
  }
  return azureBasemap(v.maps, renew, fetchFn, b, credit);
}
