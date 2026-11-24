// Fetch a fixed sample of real saltwater disposal well locations in the Delaware
// Basin from the Texas Railroad Commission's UIC dataset, and write
// data/permian-swd.json. Run once; the output is committed so builds don't
// depend on data.texas.gov.
//
//   node scripts/fetch-wells.mjs [count]      default 300
//
// Source: RRC-UIC well location, https://data.texas.gov/d/givw-z9t4 (monthly).
// Filter: district 08, injection type 1 (disposal into a nonproductive zone,
// W-14), not plugged, with coordinates inside the Delaware Basin box below.
// Only location and permit fields are kept. Operator and lease names are
// dropped: the demo's operator is fictional (see src/lib/wells.ts).
//
// Data courtesy of the Railroad Commission of Texas, https://www.rrc.texas.gov/.
// RRC permits copying for noncommercial use with acknowledgment; the data is
// provided as is.

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const count = Number(process.argv[2] ?? 300);
const box = { south: 31.0, north: 32.6, west: -104.6, east: -102.8 };

const where = [
  "district_code='08'",
  "uic_type_injection='1'",
  'w3_plugged_date IS NULL',
  `latitude_nad83 between ${box.south} and ${box.north}`,
  `longitude_nad83 between ${box.west} and ${box.east}`,
].join(' AND ');
const url = `https://data.texas.gov/resource/givw-z9t4.json?$where=${encodeURIComponent(where)}&$order=uic_number&$limit=5000`;

const res = await fetch(url);
if (!res.ok) throw new Error(`data.texas.gov ${res.status}: ${await res.text()}`);
const rows = (await res.json()).filter((r) => Number(r.latitude_nad83) && Number(r.longitude_nad83) && Number(r.bbl_vol_inj) > 0);

// Evenly spaced picks over the uic_number order: deterministic for a given extract.
const step = rows.length / count;
const picked = Array.from({ length: Math.min(count, rows.length) }, (_, i) => rows[Math.floor(i * step)]);

const wells = picked.map((r) => ({
  uic_number: r.uic_number,
  api_no: r.api_no,
  latitude: Number(Number(r.latitude_nad83).toFixed(6)),
  longitude: Number(Number(r.longitude_nad83).toFixed(6)),
  top_inj_zone_ft: Number(r.top_inj_zone) || null,
  bottom_inj_zone_ft: Number(r.bot_inj_zone) || null,
  max_injection_pressure_psi: Number(r.max_liq_inj_pressure) || null,
  permitted_bbl_per_day: Number(r.bbl_vol_inj),
}));

mkdirSync(join(root, 'data'), { recursive: true });
writeFileSync(join(root, 'data/permian-swd.json'), JSON.stringify({
  source: 'RRC-UIC well location, https://data.texas.gov/d/givw-z9t4. Data courtesy of the Railroad Commission of Texas (https://www.rrc.texas.gov/); noncommercial use, provided as is.',
  fetched: new Date().toISOString().slice(0, 10),
  filter: { district: '08', uic_type_injection: '1', plugged: false, box },
  matched: rows.length,
  wells,
}, null, 1) + '\n');
console.log(`${rows.length} matching wells; wrote ${wells.length} to data/permian-swd.json`);
