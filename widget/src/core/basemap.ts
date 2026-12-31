/** The background map: Azure Maps raster tiles. One place signs them, renews the token and remembers recent tiles. */
import type { Theme } from '../../../src/map/style';
import type { Basemap } from '../renderers/contract';

export interface Access { token: string; expires_at: string }
const URL_ = 'https://atlas.microsoft.com/map/tile?api-version=2024-04-01';
const SETS: Record<Theme, string> = { light: 'microsoft.base.road', dark: 'microsoft.base.darkgrey' };
const KEEP = 256; // tiles, about 60 MB decoded at most

/** `renew` asks the host for a new token. The old page kept its first one, so its map went grey after half an hour. */
export function azureBasemap(first: Access, renew: () => Promise<Access | null>, fetchFn: typeof fetch = (...a) => fetch(...a)): Basemap {
  let access = first, asking: Promise<void> | null = null;
  const tiles = new Map<string, Promise<ImageBitmap>>(), year = new Date().getUTCFullYear();
  const fresh = async () => {
    if (Date.parse(access.expires_at) - Date.now() > 60_000) return;
    asking ??= renew().then((a) => { if (a) access = a; }).finally(() => { asking = null; });
    await asking;
  };
  return {
    attribution: `© ${year} Microsoft Corporation, © ${year} TomTom`,
    tile(z, x, y, theme) {
      const size = (globalThis.devicePixelRatio || 1) > 1 ? 512 : 256, key = `${theme}/${size}/${z}/${x}/${y}`, had = tiles.get(key);
      if (had) { tiles.delete(key); tiles.set(key, had); return had; }
      const got = (async () => {
        await fresh();
        const r = await fetchFn(`${URL_}&tilesetId=${SETS[theme]}&zoom=${z}&x=${x}&y=${y}&tileSize=${size}&language=en-US`, { headers: { Authorization: `jwt-sas ${access.token}` } });
        if (!r.ok) throw new Error(`tile ${r.status}`);
        return createImageBitmap(await r.blob());
      })();
      tiles.set(key, got); got.catch(() => tiles.delete(key));
      if (tiles.size > KEEP) tiles.delete(tiles.keys().next().value!); // left to the collector: an engine may still be drawing it
      return got;
    },
  };
}
