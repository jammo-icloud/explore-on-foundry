/**
 * The background under a map in a report, as one PNG for exactly the area drawn. An install chooses the source with
 * REPORT_BACKGROUND, because a report is saved and forwarded, which most map licences don't allow:
 * - none, or not set: nothing is asked for, and the map has a plain grid.
 * - usgs (what scripts/up.sh sets unless told otherwise): USGS National Map, the United States only. Public domain. USGS sees which area is asked for.
 * Azure Maps isn't here on purpose. Its terms forbid saving its tiles "under any circumstances", and altering a print
 * except to resize it: https://www.microsoft.com/licensing/terms/productoffering/MicrosoftAzure/MCA (Azure Maps, Print Rights).
 */
import { PNG } from 'pngjs';
import { toLonLat, type Area } from '../report/scene';

export interface Background {
  name: string;
  /** On the picture, and in full in the caption. */
  credit: string; caption: string;
  covers(a: Area): boolean;
  url(a: Area): string;
}
const HALF = Math.PI * 6378137, SECONDS = 6, MOST = 2_000_000;
/** West, south, east, north: the lower 48 states, Alaska, Hawaii, Puerto Rico. Beyond them USGS has only a coarse world map. */
const US = [[-125, 24.3, -66.5, 49.5], [-172, 51, -129.9, 71.5], [-160.6, 18.8, -154.7, 22.3], [-67.4, 17.8, -65.1, 18.6]];

export const SOURCES: Record<string, Background> = {
  usgs: {
    name: 'USGS', credit: 'USGS The National Map', caption: 'Background: map services and data available from U.S. Geological Survey, National Geospatial Program.',
    covers(a) { const [lon, lat] = toLonLat(a.x + a.w / 2, a.y + a.h / 2, a.z); return a.z >= 3 && US.some(([w, s, e, n]) => lon >= w && lon <= e && lat >= s && lat <= n); },
    url(a) {
      const m = (2 * HALF) / (256 * 2 ** a.z), box = [a.x * m - HALF, HALF - (a.y + a.h) * m, (a.x + a.w) * m - HALF, HALF - a.y * m];
      return `https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/export?bbox=${box.map((v) => v.toFixed(3)).join(',')}&bboxSR=3857&imageSR=3857&size=${a.w},${a.h}&format=png8&dpi=96&f=image`;
    },
  },
};
export const backgroundOf = (name = process.env.REPORT_BACKGROUND): Background | null => (Object.hasOwn(SOURCES, name ?? '') ? SOURCES[name!] : null);

/** One request, once, with a limit on time and size. It never throws: a report without a background is still a report. */
export async function backgroundPng(source: Background, a: Area, fetchFn: typeof fetch = fetch): Promise<Buffer | null> {
  try {
    const r = await fetchFn(source.url(a), { signal: AbortSignal.timeout(SECONDS * 1000), redirect: 'error' });
    if (!r.ok || !r.body || !/^image\/png/i.test(r.headers.get('content-type') ?? '')) return null;
    const parts: Uint8Array[] = []; let size = 0;
    for await (const p of r.body as unknown as AsyncIterable<Uint8Array>) { size += p.length; if (size > MOST) return null; parts.push(p); }
    const b = Buffer.concat(parts);
    // The size is read from the header first, so a small file can't unpack into a huge picture.
    if (b.length < 33 || b.readUInt32BE(16) !== a.w || b.readUInt32BE(20) !== a.h) return null;
    PNG.sync.read(b);
    return b;
  } catch { return null; }
}
