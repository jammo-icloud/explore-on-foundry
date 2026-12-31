/**
 * Saves how high the ground is, for the region the earthquake catalog covers: data/ground.json (src/lib/ground.ts).
 * One request to USGS's elevation service, and only when someone runs this. Ground doesn't change.
 *
 *   node scripts/fetch-ground.mjs            asks USGS
 *   node scripts/fetch-ground.mjs grid.tif   uses a file already downloaded with the address below
 *
 * Heights are metres above NAVD 88, which is sea level to within about a metre or two. Public domain:
 * https://www.usgs.gov/faqs/are-there-any-costs-or-restrictions-usage-data-downloaded-national-map
 */
import { readFile, writeFile } from 'node:fs/promises';

const BOX = { west: -107, south: 29, east: -99, north: 35 }, COLUMNS = 400, ROWS = 300; // as usgs.ts REGION; about 2 km
const URL_ = `https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage?bbox=${BOX.west},${BOX.south},${BOX.east},${BOX.north}&bboxSR=4326&imageSR=4326&size=${COLUMNS},${ROWS}&format=tiff&pixelType=F32&interpolation=RSP_BilinearInterpolation&f=image`;

/** Just enough TIFF for this one answer: one band of 32-bit floats, not compressed. Anything else is refused. */
export function readTiff(b) {
  if (b.toString('latin1', 0, 2) !== 'II' || b.readUInt16LE(2) !== 42) throw new Error('not a little-endian TIFF');
  const at = b.readUInt32LE(4), size = { 1: 1, 2: 1, 3: 2, 4: 4, 12: 8 }, tags = new Map();
  for (let i = 0; i < b.readUInt16LE(at); i++) {
    const e = at + 2 + i * 12, type = b.readUInt16LE(e + 2), n = b.readUInt32LE(e + 4), w = size[type]; if (!w) continue;
    const p = w * n <= 4 ? e + 8 : b.readUInt32LE(e + 8);
    tags.set(b.readUInt16LE(e), type === 2 ? b.toString('latin1', p, p + n - 1) : Array.from({ length: n }, (_, k) => (type === 3 ? b.readUInt16LE(p + k * 2) : type === 4 ? b.readUInt32LE(p + k * 4) : type === 12 ? b.readDoubleLE(p + k * 8) : b[p + k])));
  }
  const one = (t, d) => tags.get(t)?.[0] ?? d, W = one(256), H = one(257);
  if (one(258) !== 32 || one(259, 1) !== 1 || one(277, 1) !== 1 || one(339, 1) !== 3) throw new Error('expected one uncompressed band of 32-bit floats');
  const tiled = tags.has(322), tw = tiled ? one(322) : W, th = tiled ? one(323) : one(278, H), offs = tags.get(tiled ? 324 : 273), across = Math.ceil(W / tw), px = new Float64Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) px[y * W + x] = b.readFloatLE(offs[Math.floor(y / th) * across + Math.floor(x / tw)] + ((y % th) * tw + (x % tw)) * 4);
  return { W, H, px, scale: tags.get(33550), tie: tags.get(33922), nodata: tags.has(42113) ? Number(tags.get(42113)) : null };
}

const file = process.argv[2];
let bytes;
if (file) bytes = await readFile(file);
else { const r = await fetch(URL_, { signal: AbortSignal.timeout(90_000) }); if (!r.ok || !/tiff/.test(r.headers.get('content-type') ?? '')) throw new Error(`USGS returned ${r.status} ${r.headers.get('content-type')}`); bytes = Buffer.from(await r.arrayBuffer()); }
const { W, H, px, scale, tie, nodata } = readTiff(bytes);
const dx = (BOX.east - BOX.west) / COLUMNS, dy = (BOX.north - BOX.south) / ROWS, near = (a, b) => Math.abs(a - b) < 1e-6;
if (W !== COLUMNS || H !== ROWS) throw new Error(`expected ${COLUMNS} by ${ROWS}, got ${W} by ${H}`);
if (!near(scale[0], dx) || !near(scale[1], dy) || !near(tie[3], BOX.west) || !near(tie[4], BOX.north)) throw new Error(`the picture covers somewhere else: ${scale} ${tie}`);
if (px.some((m) => m === nodata || !(m > -100 && m < 4500))) throw new Error('some heights are missing or impossible');
const grid = {
  source: 'USGS 3D Elevation Program. Data available from U.S. Geological Survey, National Geospatial Program.', datum: 'NAVD 88', fetched: new Date().toISOString().slice(0, 10),
  west: BOX.west + dx / 2, north: BOX.north - dy / 2, step_lon: dx, step_lat: dy, columns: W, rows: H, // the middle of the first cell
};
await writeFile(new URL('../data/ground.json', import.meta.url), `${JSON.stringify(grid).slice(0, -1)},"metres":[\n${Array.from({ length: H }, (_, j) => Array.from(px.subarray(j * W, (j + 1) * W), Math.round).join(',')).join(',\n')}\n]}\n`);
console.log(`${W} by ${H} heights, ${Math.round(Math.min(...px))} to ${Math.round(Math.max(...px))} m`);
