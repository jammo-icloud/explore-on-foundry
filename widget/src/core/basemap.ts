/** The background map: Azure Maps raster tiles. One place signs them, renews the token and remembers recent tiles. */
import type { Theme } from '../../../src/map/style';
import type { Basemap } from '../renderers/contract';

export interface Access { token: string; expires_at: string }
const URL_ = 'https://atlas.microsoft.com/map/tile?api-version=2024-04-01';
const SETS: Record<Theme, string> = { light: 'microsoft.base.road', dark: 'microsoft.base.darkgrey' };
const KEEP = 256; // tiles, about 60 MB decoded at most

/** A short-lived token, asked for again in its last minute, once however many are waiting. If that fails the old one is used. */
export function renewing(first: Access, renew: () => Promise<Access | null>): () => Promise<string> {
  let access = first, asking: Promise<void> | null = null;
  return async () => {
    if (Date.parse(access.expires_at) - Date.now() <= 60_000) await (asking ??= renew().then((a) => { if (a) access = a; }, () => {}).finally(() => { asking = null; }));
    return access.token;
  };
}
export function azureBasemap(first: Access, renew: () => Promise<Access | null>, fetchFn: typeof fetch = (...a) => fetch(...a)): Basemap {
  const token = renewing(first, renew);
  const tiles = new Map<string, Promise<ImageBitmap>>(), year = new Date().getUTCFullYear();
  return {
    attribution: `© ${year} Microsoft Corporation, © ${year} TomTom`,
    tile(z, x, y, theme) {
      const size = (globalThis.devicePixelRatio || 1) > 1 ? 512 : 256, key = `${theme}/${size}/${z}/${x}/${y}`, had = tiles.get(key);
      if (had) { tiles.delete(key); tiles.set(key, had); return had; }
      const got = (async () => {
        const r = await fetchFn(`${URL_}&tilesetId=${SETS[theme]}&zoom=${z}&x=${x}&y=${y}&tileSize=${size}&language=en-US`, { headers: { Authorization: `jwt-sas ${await token()}` } });
        if (!r.ok) throw new Error(`tile ${r.status}`);
        return createImageBitmap(await r.blob());
      })();
      tiles.set(key, got); got.catch(() => tiles.delete(key));
      if (tiles.size > KEEP) tiles.delete(tiles.keys().next().value!); // left to the collector: an engine may still be drawing it
      return got;
    },
  };
}
