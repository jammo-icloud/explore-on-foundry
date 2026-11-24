// The regulator's structured data for the corpus wells: what extracted document facts are checked against.
//
//   node scripts/fetch-truth.mjs        writes corpus/truth.json
//
// For each well in corpus/wells.json, from data.texas.gov (Texas open data portal; Socrata API, no key):
// - permit fields from the RRC UIC well dataset (givw-z9t4): W-14 number and date, maximum liquid
//   injection pressure, injection zone, packer depth, permitted bbl/day;
// - monthly injection from the RRC H-10 Injection Monitoring dataset (qq2j-f2zm): liquid volume,
//   average and maximum pressure.
// Operator and lease names are left out, as in scripts/fetch-wells.mjs: the demo's operator is fictional.
// Data courtesy of the Railroad Commission of Texas; public information, noncommercial use, provided as is.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const wells = JSON.parse(readFileSync(join(root, 'corpus/wells.json'), 'utf8'));
const soql = async (dataset, params) => {
  const url = `https://data.texas.gov/resource/${dataset}.json?${new URLSearchParams(params)}`;
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`data.texas.gov ${dataset} ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
};
const num = (v) => (v === undefined || v === null || v === '' ? null : Number(v));

const out = [];
for (const w of wells) {
  const [p] = await soql('givw-z9t4', { uic_number: w.uic_no });
  const h10 = await soql('qq2j-f2zm', { $where: `uic_no='${w.uic_no}'`, $order: 'formatted_date', $limit: '1000', $select: 'formatted_date,vol_liq,inj_press_avg,inj_press_max' });
  out.push({
    ...w,
    permit: p ? {
      w14_number: p.w14_number ?? null, w14_date: p.w14_date ?? null,
      max_liquid_pressure_psi: num(p.max_liq_inj_pressure), permitted_bbl_per_day: num(p.bbl_vol_inj),
      top_injection_zone_ft: num(p.top_inj_zone), bottom_injection_zone_ft: num(p.bot_inj_zone), packer_depth_ft: num(p.prod_casing_pkr_depth),
    } : null,
    h10: h10.map((r) => ({ month: r.formatted_date.slice(0, 7), bbl: num(r.vol_liq), psi_avg: num(r.inj_press_avg), psi_max: num(r.inj_press_max) })),
  });
  process.stdout.write('.');
}
writeFileSync(join(root, 'corpus/truth.json'), JSON.stringify({
  source: 'Railroad Commission of Texas via data.texas.gov: givw-z9t4 (UIC wells), qq2j-f2zm (H-10 injection monitoring)',
  terms: 'Public information; noncommercial use, unaltered, with acknowledgment; provided as is.',
  fetched: new Date().toISOString().slice(0, 10),
  wells: out,
}, null, 1) + '\n');
console.log(`\n${out.length} wells; ${out.reduce((s, w) => s + w.h10.length, 0)} H-10 months; permits for ${out.filter((w) => w.permit).length}`);
