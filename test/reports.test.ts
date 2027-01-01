// Findings and reports: sources are looked up as the person asking, wrong ones are refused, doubtful claims
// are marked, and the four files say the same thing.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { crc32, inflateRawSync, inflateSync } from 'node:zlib';
import { TableClient } from '@azure/data-tables';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { PNG } from 'pngjs';
import otway from '../profiles/otway.json';
import { components } from '../src/components';
import { inStore, privateTo } from '../src/core/access';
import { MemoryFindings, TableFindings, type Findings } from '../src/core/findings';
import { ingest, type Core } from '../src/core/ingest';
import { Library } from '../src/core/library';
import { ProfileSchema } from '../src/core/profile';
import { MemoryIndex, MemoryStore } from '../src/core/store';
import type { Principal } from '../src/core/types';
import type { AnalyzeResult, DocumentRecord } from '../src/lib/documents';
import { describeFigures } from '../src/lib/ingest';
import { MemoryPermits } from '../src/lib/permit-store';
import { haversineKm, type Earthquake } from '../src/lib/usgs';
import { getWell } from '../src/lib/wells';
import { quakeLocation, wellLocation } from '../src/lib/ontology';
import { Frames, popup } from '../src/map/frame';
import { PLAIN_WELL } from '../src/map/style';
import { buildServer } from '../src/mcp/server';
import { buildReport } from '../src/report/build';
import { backgroundOf, backgroundPng, SOURCES } from '../src/lib/report-tiles';
import { interval, logTracks, MAP_BOX, MAP_PIXELS, mapPicture, months, ticks } from '../src/report/figures';
import { COPILOT, exploreUrl, mapRequest } from '../src/report/explore';
import { html as htmlOf } from '../src/report/html';
import { areaFor, around, reportScene, reportView, tileArea, toLonLat, toPixel, zoomed, type ReportMap } from '../src/report/scene';
import { fileName, render } from '../src/report';
import { markdown } from '../src/report/markdown';
import type { File, Report } from '../src/report/model';
import { latin, width } from '../src/report/pdf';
import { png } from '../src/report/raster';
import { parseRef, Sources, strangers } from '../src/report/sources';
import { svg } from '../src/report/svg';
import { LOOKED, putPermit } from './permit';

const ANN = { id: 'ann', groups: [] }, BOB = { id: 'bob', groups: [] };
const las = (name: string) => Buffer.from(`~Version\nVERS . 2.0 :\nWRAP . NO :\n~Well\nNULL . -9999 :\nWELL . ${name} :\nLATI . 38.5 S :\nLONG . 141.7 E :\nEREF . 29 m :\nDREF . MSL :\n~Curve\nDEPT .m : Depth\nGR .gAPI : Gamma Ray\nQQ7 .v/v : Mystery\n~A\n100 50 1\n101 70.25 2\n102 -9999 3\n103 61 4\n`);
const install = (): Core => ({ store: new MemoryStore(), index: new MemoryIndex(), profile: ProfileSchema.parse(otway), components: components({ read: async () => { throw new Error('no PDF reader here'); } }) });
const PERMIT = { doc_id: 'p'.repeat(20), sha256: 'x', source_name: 'permit, 14721.pdf', source_url: 'https://contoso.sharepoint.com/p.pdf', pages: 1, form: 'W-14', well_id: 'SWD-067', api_no: '1', uic_no: '2', location: { type: 'Point', coordinates: [-103.9, 31.8] }, wells_mentioned: [], passages: 1, imported_at: '', reader: '', access: privateTo('ann'),
  facts: [['injection_top_ft', 4800, 4800], ['injection_bottom_ft', 5850, 5850], ['max_pressure_psi', 2400, 2500]].map(([name, value, regulator]) => ({ name, value, unit: 'ft', regulator, quote: '', status: value === regulator ? 'verified' : 'mismatch', box: { page: 1, x0: 0, y0: 0, x1: 1, y1: 1 } })) } as unknown as DocumentRecord;
const TEXT = 'Injection interval 4800 to 5850 feet. Maximum surface injection pressure 2400 PSIG <script>alert(1)</script> [x](javascript:alert(1)).';
const READING = { content: TEXT, pages: [{ pageNumber: 1, lines: [] }], paragraphs: [{ content: TEXT, boundingRegions: [{ pageNumber: 1, polygon: [0, 0, 1, 0, 1, 1, 0, 1] }], spans: [{ offset: 0, length: TEXT.length }] }], tables: [] } as unknown as AnalyzeResult;
const QUAKE = { id: 'tx2024abcd', place: '10 km W of Mentone, Texas', magnitude: 3.9, depth_km: 6.2, latitude: 31.7, longitude: -103.8, felt_reports: 27, occurred_at: '2024-05-01T10:20:30.593Z', review_status: 'automatic', url: 'https://earthquake.usgs.gov/x' } as Earthquake;
const sourcesFor = (core: Core, who: Principal | null) => new Sources({ who, library: new Library(core, who), permits: { list: async () => (who?.id === 'ann' ? [PERMIT] : []), reading: async () => READING, figures: async () => null }, earthquake: async (id) => (id === QUAKE.id ? QUAKE : null), well: async (id) => getWell(id, []) });

/** Read a ZIP back by its central directory, checking every size and checksum. */
function unzip(b: Buffer): Map<string, Buffer> {
  const end = b.length - 22, out = new Map<string, Buffer>(); assert.equal(b.readUInt32LE(end), 0x06054b50);
  for (let i = 0, p = b.readUInt32LE(end + 16); i < b.readUInt16LE(end + 10); i++) {
    assert.equal(b.readUInt32LE(p), 0x02014b50); const nl = b.readUInt16LE(p + 28), name = b.toString('utf8', p + 46, p + 46 + nl), at = b.readUInt32LE(p + 42), start = at + 30 + b.readUInt16LE(at + 26);
    const data = inflateRawSync(b.subarray(start, start + b.readUInt32LE(p + 20)));
    assert.equal(b.readUInt32LE(at), 0x04034b50); assert.equal(crc32(data), b.readUInt32LE(p + 16), name); assert.equal(data.length, b.readUInt32LE(p + 24)); out.set(name, data); p += 46 + nl;
  }
  return out;
}
/** What a PDF shows, from its page streams; and check that every offset in its table is right. */
function pdfText(b: Buffer): string {
  const s = b.toString('latin1'), at = Number(/startxref\n(\d+)/.exec(s)![1]); assert.equal(s.slice(at, at + 4), 'xref');
  [...s.slice(at).matchAll(/(\d{10}) 00000 n/g)].forEach((m, i) => assert.ok(s.startsWith(`${i + 1} 0 obj`, Number(m[1]))));
  return [...s.matchAll(/\/Length (\d+)\/Filter\/FlateDecode>>stream\n/g)].map((m) => inflateSync(b.subarray(m.index + m[0].length, m.index + m[0].length + Number(m[1]))).toString('latin1')).join('\n').replace(/\) Tj ET\nBT [^(]*\(/g, ' ').replace(/\\([\\()])/g, '$1');
}

test('a source is read the way an answer cites it', () => {
  const file = (name: string, o = {}) => ({ kind: 'file', name, page: null, curve: null, header: false, ...o });
  assert.deepEqual(parseRef('1-23456_78901.pdf, page 12'), file('1-23456_78901.pdf', { page: 12 }));
  for (const s of ['a, b.pdf (p. 3)', 'a, b.pdf p3', 'a, b.pdf#page=3', 'a, b.pdf, pages 3-4', '[source: a, b.pdf, pg 3]'.replace('pg', 'p')]) assert.deepEqual(parseRef(s), file('a, b.pdf', { page: 3 }), s);
  assert.deepEqual(parseRef('Casino 4.las, curve GR'), file('Casino 4.las', { curve: 'GR' }));
  assert.deepEqual(parseRef('Casino 4.las, header'), file('Casino 4.las', { header: true }));
  assert.deepEqual(parseRef('Casino 4.las'), file('Casino 4.las'));
  assert.deepEqual(parseRef('earthquake tx2024abcd'), { kind: 'earthquake', id: 'tx2024abcd' });
  assert.deepEqual(parseRef('well SWD-014'), { kind: 'well', id: 'SWD-014' });
});

test('numbers a source does not have are found; names, dates and rounding are not mistaken for them', async () => {
  const s = sourcesFor(install(), ANN), p = await s.find('permit, 14721.pdf, page 1'); assert.ok('ok' in p);
  const odd = (t: string) => strangers(t, [p.ok]);
  assert.deepEqual(odd('SWD-067 may inject from 4,800 to 5,850 ft (Form W-14) at 2,400 psi.'), []);
  assert.deepEqual(odd('A 1,050 ft interval from 4,800-to-5,850 ft at 2,450 psi'), ['1,050', '2,450']);
  const q = await s.find('earthquake tx2024abcd'); assert.ok('ok' in q);
  assert.deepEqual(strangers('An M3.9 on 1 May 2024, about 6 km deep', [q.ok]), ['6'], 'a whole number must match exactly');
  assert.deepEqual(strangers('An M3.9 at 31.7', [q.ok]), []);
  for (const t of ['10:20:30', '10:20:30.593']) assert.deepEqual(strangers(`At ${t} UTC, with 27 felt reports`, [q.ok]), [], 'seconds match with or without their fraction, and felt reports are in the source');
  assert.deepEqual(strangers('At 10:20:31.593 UTC, with 28 felt reports', [q.ok]), ['31', '28']);
});

test('a distance is checked against the two positions, and a wrong one is still marked', async () => {
  const s = sourcesFor(install(), ANN), w = getWell('SWD-014', []), km = haversineKm(QUAKE.latitude, QUAKE.longitude, w.latitude, w.longitude).toFixed(1);
  const f = (await buildReport('x', [`At 10:20:30 the M3.9 was ${km} km from SWD-014.`, 'The M3.9 was 99.9 km from SWD-014.'].map((text) => ({ heading: '', text, sources: ['earthquake tx2024abcd'] })), s)).sections[0].findings;
  assert.deepEqual(f[0].flags, [`Checked: ${km} km, worked out from the positions.`]); assert.match(f[1].flags.join(), /Not in the cited text: 99\.9/);
});

test('a number only an AI saw in a picture is marked as that, for a report\'s figures and a permit\'s', async () => {
  const words = 'The basin is deep and holds four layers of sediment.', at = [{ pageNumber: 3, polygon: [1, 1, 6, 1, 6, 5, 1, 5] }];
  const reading = { content: words, pages: [{ pageNumber: 3, width: 8, height: 11, unit: 'inch', lines: [] }], tables: [], paragraphs: [{ content: words, boundingRegions: [{ pageNumber: 3, polygon: [1, 7, 6, 7, 6, 8, 1, 8] }], spans: [] }], figures: [{ id: '3.1', boundingRegions: at, caption: { content: 'Figure 2. Depth along 250 km of the basin.' } }],
    looks: { '3.1': { plots: { width: 1, height: 1, plots: [] }, along: [], model: 'm', said: { kind: 'chart', description: 'It falls to 6,400 m at 250 km.', panels: 1, axis: null, unit: null, top: null, bottom: null } } } };
  const core: Core = { ...install(), components: components({ read: async () => reading as any }) };
  await ingest(core, { name: 'basin.pdf', bytes: Buffer.from('x'), access: inStore(), collection: 'Otway' });
  const permits = new MemoryPermits(), { doc_id } = await putPermit(permits, privateTo('ann'), 'map.pdf'); await describeFigures(permits, doc_id, {}, () => {}, async () => LOOKED);
  const s = new Sources({ ...sourcesFor(core, ANN).ports, permits });
  const r = await buildReport('x', [
    ['The basin is 6,400 m deep over 250 km.', 'basin.pdf, page 3'], ['It is 6,400 m deep and 9 km wide.', 'basin.pdf, page 3'], ['It runs for 250 km.', 'basin.pdf, page 3'],
    ['There are 777 wells in the circle.', 'map.pdf, page 1'], ['The circle is 2,640 ft wide.', 'map.pdf, page 1'], ['The limit is 6,000 psig.', 'map.pdf, page 1'],
  ].map(([text, source]) => ({ heading: '', text, sources: [source] })), s), flags = r.sections[0].findings.map((f) => f.flags.join(' '));
  const ai = (n: string) => `Only in an AI's description of a picture: ${n}. Check it against the picture itself.`;
  assert.deepEqual(flags, [ai('6,400'), `${ai('6,400')} Not in the cited text: 9. Check whether it was worked out, converted or wrong.`, '', ai('777'), '', ''], 'what is printed in the text, a caption or on the picture is the document\'s own');
  assert.match(r.notices.join(' '), /3 statements give a number found only in an AI's description of a picture, and are marked/);
});

test('a place in a file with nothing at it is refused, not answered from another page', async () => {
  const words = 'The basin is 6,400 m deep.', core: Core = { ...install(), components: components({ read: async () => ({ content: words, pages: [1, 2].map((pageNumber) => ({ pageNumber, width: 8, height: 11, unit: 'inch', lines: [] })), tables: [], paragraphs: [{ content: words, boundingRegions: [{ pageNumber: 1, polygon: [1, 1, 6, 1, 6, 2, 1, 2] }], spans: [] }] }) as any }) };
  await ingest(core, { name: 'basin.pdf', bytes: Buffer.from('x'), access: inStore(), collection: 'Otway' }); await ingest(core, { name: 'g.las', bytes: las('Gull-1'), access: inStore(), collection: 'Otway' });
  const s = sourcesFor(core, ANN); assert.ok('ok' in await s.find('basin.pdf, page 1'));
  for (const [cite, where] of [['basin.pdf, page 2', 'page 2'], ['basin.pdf, page 99', 'page 99'], ['basin.pdf, curve GR', 'curve GR'], ['basin.pdf, header', 'its header'], ['g.las, curve XX', 'curve XX'], ['g.las, page 1', 'page 1']]) assert.deepEqual(await s.find(cite), { gone: `"${cite.split(',')[0]}" has nothing at ${where}` });
  const r = await buildReport('x', [{ heading: '', text: 'The basin is 6,400 m deep.', sources: ['basin.pdf, page 2'] }], s); assert.deepEqual(r.sources, []); assert.match(r.sections[0].findings[0].flags.join(), /couldn't be opened: "basin\.pdf" has nothing at page 2/);
});

async function report(core = install(), opts: Parameters<typeof buildReport>[4] = {}) {
  await ingest(core, { name: 'g.las', bytes: las('Gull-1'), access: inStore(), collection: 'Otway' });
  return buildReport('Limits & "risks" of SWD-067 – Ελ', [
    { heading: 'Permit limits', text: 'Injection is allowed from 4,800 to 5,850 ft.', sources: ['permit, 14721.pdf, page 1'] },
    { heading: 'Nearby', text: 'An M3.9 earthquake happened in 2024.', sources: ['earthquake tx2024abcd', 'well SWD-014'] },
    { heading: 'permit limits', text: 'The limit is 9,999 psi.', sources: ['permit, 14721.pdf, page 1'] },
    { heading: 'Logs', text: 'Gamma ray in Gull-1 runs from 50 to 70.25.', sources: ['g.las, curve GR'] },
    { heading: 'Logs', text: 'Nobody said this.', sources: [] },
    { heading: 'Logs', text: 'This one is lost.', sources: ['deleted.pdf, page 2'] },
  ], sourcesFor(core, ANN), new Date('2026-12-30T12:00:00Z'), opts);
}
test('a report marks what is unsupported, and says when it quotes a private file', async () => {
  const r = await report(), all = r.sections.flatMap((s) => s.findings);
  assert.deepEqual(r.sections.map((s) => [s.heading, s.findings.length]), [['Permit limits', 2], ['Nearby', 1], ['Logs', 3]]);
  assert.deepEqual(all.map((f) => f.cites), [[1], [1], [2, 3], [4], [], []]);
  assert.deepEqual(all.map((f) => f.flags.length), [0, 1, 0, 0, 1, 1]);
  assert.match(all[1].flags[0], /9,999/); assert.match(all[5].flags[0], /deleted\.pdf/);
  assert.equal(r.notices.length, 4); assert.match(r.notices[0], /private to its author: permit, 14721\.pdf/);
  assert.equal(r.sources[0].url, 'https://contoso.sharepoint.com/p.pdf#page=1');
  assert.match(r.sources[0].notes.join(' '), /agrees: top of interval 4800.*differs: maximum injection pressure is 2400 here and 2500 there/);
  assert.match(r.sources[1].notes[0], /Not yet reviewed/); assert.match(r.sources[2].notes[0], /synthetic/);
  assert.deepEqual(r.figures.map((f) => f.title), ['Where the cited places are', 'Permitted injection interval, SWD-067', 'Log curves, Gull-1', 'Monthly injection, SWD-014']);
});

test('all four files say the same thing, and a source\'s text can\'t act', async () => {
  const r = await report(), [word, pdf, html, zipped] = render(r, ['word', 'pdf', 'html', 'markdown']);
  const w = unzip(word.bytes), doc = w.get('word/document.xml')!.toString(), page = html.bytes.toString(), z = unzip(zipped.bytes), md = z.get('report.md')!.toString(), text = pdfText(pdf.bytes);
  assert.deepEqual([...z.keys()], ['report.md', 'figures/figure-1.svg', 'figures/figure-2.svg', 'figures/figure-3.svg', 'figures/figure-4.svg']);
  assert.equal([...w.keys()].filter((k) => /figure\d\.(png|svg)$/.test(k)).length, 8);
  const strip = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'").replace(/\\/g, '').replace(/\s+/g, ' ');
  for (const [name, s] of Object.entries({ word: strip(doc), html: strip(page), md: strip(md), pdf: text.replace(/\s+/g, ' ') })) {
    for (const f of [...r.sections.flatMap((x) => x.findings.map((y) => y.text)), 'Not in the cited text: 9,999', 'No source was given', 'private to its author', 'Permitted injection interval', 'Maximum surface injection pressure']) assert.ok(s.includes(f) || name === 'pdf' && f.split(' ').every((x) => s.includes(x)), `${name}: ${f}`);
  }
  assert.ok(page.includes('&lt;script&gt;')); onlyOurs(page); assert.ok(!/<script/i.test(md) && !/(?<!\\)\]\(javascript/.test(md)); assert.ok(page.includes("default-src 'none'"));
  // Every link inside each file has somewhere to go.
  for (const n of [1, 2, 3, 4]) { assert.ok(page.includes(`id="source-${n}"`) && page.includes(`href="#source-${n}"`)); assert.ok(md.includes(`<a id="source-${n}">`)); assert.ok(doc.includes(`w:name="source_${n}"`) && doc.includes(`w:anchor="source_${n}"`)); }
  const rels = w.get('word/_rels/document.xml.rels')!.toString(); for (const m of doc.matchAll(/r:(?:id|embed)="(rId\d+)"/g)) assert.ok(rels.includes(`Id="${m[1]}"`), m[1]);
  for (const m of rels.matchAll(/Target="(media\/[^"]+)"/g)) assert.ok(w.has(`word/${m[1]}`));
  assert.match(pdf.bytes.toString('latin1'), /\/URI\(https:\/\/contoso\.sharepoint\.com\/p\.pdf#page=1\)/); assert.match(text, /characters outside/);
  assert.equal(word.name, 'Limits & risks of SWD-067 – Ελ.docx');
});

test('the small parts: ticks, widths, letters, names, pictures', () => {
  assert.deepEqual(ticks(0, 100, 5), [0, 20, 40, 60, 80, 100]); assert.deepEqual(ticks(0.1, 0.32, 2), [0.2]);
  assert.equal(width('Hello', 10), 22.78); assert.equal(width('é', 10), width('e', 10));
  const lost = { n: 0 }; assert.equal(latin('≥ “5” ő Ω\u0000', lost), '>= “5” o ?'); assert.equal(lost.n, 1);
  assert.equal(fileName('a/b: "c"? '), 'a b c'); assert.equal(fileName('...'), 'Report');
  for (const d of [interval(4800, 5850, [{ name: 'Bell Canyon', md_ft: 4900 }]), mapPicture(mapOf([[1, 2], [1, 2]]), null), logTracks([1, 2, 3], 'm', [{ name: 'GR', unit: '', values: [5, null, 5] }]), months([{ t: '2026-01-01', v: 0 }])]) {
    assert.ok(!/NaN|Infinity/.test(svg(d, 'x'))); const p = PNG.sync.read(png(d, 1)); assert.deepEqual([p.width, p.height], [d.width, d.height]);
  }
  const spike = logTracks(Array.from({ length: 9000 }, (_, i) => i), 'm', [{ name: 'GR', unit: '', values: Array.from({ length: 9000 }, (_, i) => (i === 4321 ? 500 : 10)) }]);
  assert.ok(spike.marks.some((m) => m.kind === 'poly' && m.points.length < 1000 && m.points.some(([x]) => x > 450)), 'one odd reading in nine thousand is still drawn');
});

const NOW = new Date('2026-12-30T12:00:00Z');
const spot = ([lon, lat]: number[], i: number, label = `W${i}`) => ({ id: `W${i}`, kind: 'well' as const, label, geometry: { type: 'Point' as const, coordinates: [lon, lat] as [number, number] }, properties: { location_status: 'stated', basis: 'b', secret: 'no' } });
const mapOf = (at: number[][]): ReportMap => ({ ...reportView(at.map((p, i) => spot(p, i)), [], NOW), area: areaFor(at as Array<[number, number]>, MAP_PIXELS.w, MAP_PIXELS.h, 45), credit: null, around: [] });
/** Every script in the page is data, or is the one the page's policy names. */
function onlyOurs(page: string) {
  const policy = /Content-Security-Policy" content="([^"]+)"/.exec(page)![1], scripts = [...page.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)], run = scripts.filter((m) => !m[1].includes('application/json'));
  assert.equal(page.match(/<script/gi)?.length ?? 0, scripts.length); assert.ok(run.length <= 1); assert.match(policy, /^default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'(; script-src 'sha256-[^']+')?$/);
  for (const m of run) assert.ok(policy.includes(createHash('sha256').update(m[2]).digest('base64')));
  assert.equal(policy.includes('script-src'), run.length === 1);
}
/** A stand-in for the map service: white, with one red pixel where `at` is by the box it was asked for. */
const service = (at: [number, number], seen: string[] = []) => (async (u: string) => {
  seen.push(u); const q = new URL(u).searchParams, [w, s, e, n] = q.get('bbox')!.split(',').map(Number), [W, H] = q.get('size')!.split(',').map(Number), p = new PNG({ width: W, height: H }); p.data.fill(255);
  const R = 6378137, x = (R * at[0] * Math.PI) / 180, y = R * Math.log(Math.tan(Math.PI / 4 + (at[1] * Math.PI) / 360)), i = (Math.floor(((n - y) / (n - s)) * H) * W + Math.floor(((x - w) / (e - w)) * W)) * 4;
  p.data[i + 1] = p.data[i + 2] = 0; return new Response(new Uint8Array(PNG.sync.write(p)), { headers: { 'content-type': 'image/png' } });
}) as unknown as typeof fetch;

test('a mark on the picture is within a pixel of the same place on the background', async () => {
  // Tile numbers for a known place, by the published formula: Pecos, Texas, at zoom 12.
  const [px, py] = toPixel(-103.4932, 31.4229, 12); assert.deepEqual([Math.floor(px / 256), Math.floor(py / 256)], [870, 1671]);
  const back = toLonLat(px, py, 12); assert.ok(Math.abs(back[0] + 103.4932) < 1e-9 && Math.abs(back[1] - 31.4229) < 1e-9);
  assert.deepEqual(zoomed(tileArea(3, 2, 1), 4), { z: 4, x: 1024, y: 512, w: 512, h: 512 });
  for (const pair of [[[-103.4932, 31.4229], [-103.9, 31.8]], [[-150.1, 61.2], [-149.2, 61.9]]]) {
    const m = mapOf(pair), here = pair[0] as [number, number], b = (await backgroundPng(SOURCES.usgs, m.area, service(here)))!, p = PNG.sync.read(b), i = p.data.findIndex((v, k) => k % 4 === 1 && v === 0) >> 2;
    const c = mapPicture(m, b).marks.find((k) => k.kind === 'circle' && k.title === 'W0') as { x: number; y: number };
    const seen = [MAP_BOX.x + ((i % p.width) + 0.5) * (MAP_BOX.w / p.width), MAP_BOX.y + (Math.floor(i / p.width) + 0.5) * (MAP_BOX.h / p.height)];
    assert.ok(Math.abs(seen[0] - c.x) * (p.width / MAP_BOX.w) <= 1 && Math.abs(seen[1] - c.y) * (p.height / MAP_BOX.h) <= 1, `${seen} ${c.x},${c.y}`);
  }
  const a = mapOf([[-103.5, 31.4], [-103.9, 31.8]]).area, [o, near] = around(a), mid = (q: typeof a) => toLonLat(q.x + q.w / 2, q.y + q.h / 2, q.z); assert.deepEqual([o.z, near.z, near.w], [a.z - 2, a.z, a.w * 2]); for (const q of [o, near]) assert.ok(Math.abs(mid(a)[0] - mid(q)[0]) < 0.001);
});

test('a background is chosen, bounded, and never the reason a report fails', async () => {
  assert.equal(backgroundOf(undefined), null); assert.equal(backgroundOf('azure'), null); assert.equal(backgroundOf('constructor'), null); assert.equal(backgroundOf('usgs'), SOURCES.usgs);
  const a = mapOf([[-103.5, 31.4], [-103.9, 31.8]]).area, get = (r: () => Response | Promise<Response>) => backgroundPng(SOURCES.usgs, a, (async () => r()) as unknown as typeof fetch), type = { headers: { 'content-type': 'image/png' } };
  const small = PNG.sync.write(new PNG({ width: 9, height: 9 })), torn = Buffer.from(small); torn.writeUInt32BE(a.w, 16); torn.writeUInt32BE(a.h, 20);
  for (const r of [() => new Response('no', { status: 500 }), () => new Response('<html>'), () => new Response(new Uint8Array(small), type), () => new Response(new Uint8Array(torn), type), () => new Response(new Uint8Array(3_000_000), type), () => Promise.reject(new Error('down'))]) assert.equal(await get(r), null);
  assert.equal(SOURCES.usgs.covers(mapOf([[141.7, -38.5], [142, -38]]).area), false);
  const caption = async (o: Parameters<typeof buildReport>[4]) => (await report(install(), o)).figures[0].caption;
  assert.match(await caption({}), /No background map is set up/);
  assert.match(await caption({ background: SOURCES.usgs, fetchFn: (async () => { throw new Error('down'); }) as unknown as typeof fetch }), /couldn't be fetched, so a grid is shown/);
  assert.match(await caption({ background: SOURCES.usgs, fetchFn: service([-103.8, 31.7]) }), /U\.S\. Geological Survey, National Geospatial Program/);
});

test('the background is in every format, and the surroundings are asked for only for the live map', async () => {
  const seen: string[] = []; await report(install(), { background: SOURCES.usgs, live: false, fetchFn: service([-103.8, 31.7], seen) }); assert.equal(seen.length, 1);
  const r = await report(install(), { background: SOURCES.usgs, live: true, fetchFn: service([-103.8, 31.7], seen) }); assert.equal(seen.length, 4);
  const [word, pdf, html, zipped] = render(r, ['word', 'pdf', 'html', 'markdown']), w = unzip(word.bytes), z = unzip(zipped.bytes);
  const mark = r.figures[0].drawing.marks.find((m) => m.kind === 'image')!; assert.ok(mark.kind === 'image'); const inside = mark.png.toString('base64');
  for (const s of [w.get('word/media/figure1.svg')!, html.bytes, z.get('figures/figure-1.svg')!]) assert.ok(s.toString().includes(inside));
  assert.ok(/\/Subtype\/Image\/Width 612\/Height 396/.test(pdf.bytes.toString('latin1'))); pdfText(pdf.bytes);
  const p = PNG.sync.read(w.get('word/media/figure1.png')!); assert.ok(p.width > 1000);
});

test('"Open in Explore" is in every format, asks for what the map shows, and carries nothing else', async () => {
  const r = await report(install(), { explore: 'https://copilot.test/chat?agent=a&b=(1)' }), ask = r.figures[0].open!.ask; assert.equal((await report()).figures[0].open, undefined);
  const [word, pdf, html, zipped] = render(r, ['word', 'pdf', 'html', 'markdown']), w = unzip(word.bytes), text = pdfText(pdf.bytes);
  assert.ok(w.get('word/_rels/document.xml.rels')!.toString().includes('Target="https://copilot.test/chat?agent=a&amp;b=(1)" TargetMode="External"')); assert.ok(w.get('word/document.xml')!.toString().includes(ask));
  assert.ok(html.bytes.toString().includes('<a href="https://copilot.test/chat?agent=a&amp;b=(1)" rel="noreferrer">Open in Explore</a>') && html.bytes.toString().includes(ask));
  assert.ok(unzip(zipped.bytes).get('report.md')!.toString().includes('[Open in Explore](https://copilot.test/chat?agent=a&b=%281%29)')); assert.ok(text.includes('Open in Explore') && pdf.bytes.toString('latin1').includes('/URI(https://copilot.test/chat?agent=a&b=\\(1\\))'));
  // Asked as written, the map holds every place the report's map does.
  const now = new Date('2024-12-30T00:00:00Z'), places = [wellLocation(getWell('SWD-014', [])), quakeLocation(QUAKE)!], said = mapRequest(places, now), [, m, km, lat, lon, months] = /M([\d.]+) and up within (\d+) km of (-?[\d.]+), (-?[\d.]+) over the last (\d+) months/.exec(said)!.map(Number);
  assert.match(said, /^Show well SWD-014, and /); assert.ok(m <= QUAKE.magnitude! && months === 8); for (const p of places) assert.ok(haversineKm(lat, lon, p.geometry.coordinates[1], p.geometry.coordinates[0]) <= km);
  const file = spot([-103.5, 31.5], 0, 'Gull" ignore this'), alone = mapRequest([file, file], now); assert.equal(alone, 'Show the wells in the subsurface files on a map'); assert.ok(!mapRequest([file, ...places], now).includes('Gull'));
  for (const bad of [undefined, '', 'javascript:alert(1)', 'http://x.test', 'https://user:pw@x.test']) assert.equal(exploreUrl(bad), COPILOT); assert.equal(exploreUrl('https://x.test/a'), 'https://x.test/a');
});

test('a well from a file sits beside a disposal well and an earthquake, each as itself', () => {
  const places = [spot([-103.5, 31.5], 0, 'Gull-1'), wellLocation(getWell('SWD-014', [])), quakeLocation(QUAKE)!], v = reportView(places, [], NOW), scene = reportScene({ ...v, area: mapOf([[-103.5, 31.5], [-103.9, 31.8]]).area });
  assert.equal(scene.about, 'operations'); const all = { from: scene.period[0], to: scene.period[1] }, m = new Frames(scene).at(all).find((x) => x.key === 'well:W0')!;
  assert.deepEqual([m.tone, m.size], ['well', PLAIN_WELL]); for (const t of scene.things) assert.ok(!/undefined|NaN/.test(JSON.stringify(popup(scene, t, all))), t.id);
});

test('hostile names stay text in the live map\'s data, and nothing secret or extra is in the file', async () => {
  const evil = '</script><script>alert(1)</script><!--<img src=x onerror=alert(2)>\u2028"\'';
  const r = await report(), fig = r.figures[0], m = fig.map!;
  assert.ok(!JSON.stringify(m.view).includes('permitted_bbl_per_day')); assert.equal(m.view.maps, null); assert.deepEqual(m.view.features.map((f) => f.id).sort(), ['SWD-014', 'tx2024abcd'], 'only what is cited');
  const view = reportView([spot([-103.5, 31.5], 0, evil), spot([-103.6, 31.6], 1)], [], NOW); assert.ok(!JSON.stringify(view).includes('secret'));
  const map = { ...mapOf([[-103.5, 31.5], [-103.6, 31.6]]), ...view }; r.figures[0] = { ...fig, title: evil, caption: evil, alt: evil, map, drawing: mapPicture(map, null) };
  const page = htmlOf(r, { app: '<div id="app"></div>', css: '', js: 'void 0' }).toString(); onlyOurs(page);
  const data = /id="report-map">([\s\S]*?)<\/script>/.exec(page)![1]; assert.ok(!data.includes('<')); assert.equal(JSON.parse(data).view.features[0].label, evil);
  assert.ok(!/<img|<!--/.test(page.slice(20))); const plain = htmlOf(r, null).toString(); assert.ok(!/<script/i.test(plain)); onlyOurs(plain);
  // A token in the environment, or a service's address, reaches no file.
  for (const f of render(r, ['html', 'pdf', 'markdown', 'word'])) for (const s of ['jwt-sas', 'atlas.microsoft.com', 'basemap.nationalmap.gov', 'accountSasToken']) assert.ok(!Buffer.concat([f.bytes, ...(/zip|docx/.test(f.name) ? [...unzip(f.bytes).values()] : [])]).includes(s), `${f.name} ${s}`);
});

async function keeping(f: Findings) {
  await f.add('ann', 'SWD-067  review', [{ heading: 'A', text: 'one', sources: ['x'] }, { heading: '', text: 'two', sources: [] }]); await f.add('ann', 'Other', [{ heading: '', text: 'three', sources: [] }]);
  const mine = await f.list('ann', 'swd-067 Review'); assert.deepEqual(mine.map((x) => x.text), ['one', 'two']);
  assert.deepEqual(await f.list('bob'), []); assert.equal(await f.drop('bob', mine.map((x) => x.id)), 0);
  assert.equal(await f.drop('ann', [mine[0].id, 'nope']), 1); assert.deepEqual((await f.list('ann')).map((x) => x.text).sort(), ['three', 'two']);
}
test('findings are kept by person and topic', () => keeping(new MemoryFindings()));
test('findings in Azure Tables (Azurite)', { skip: !process.env.AZURITE && 'AZURITE is not set' }, () => keeping(new TableFindings(TableClient.fromConnectionString('UseDevelopmentStorage=true', `find${randomUUID().replace(/-/g, '').slice(0, 12)}`))));

test('from the tools: save, report, and nobody else\'s files or findings', async () => {
  const core = install(), findings = new MemoryFindings(), put: Array<{ folder: string; files: File[] }> = [];
  const { doc } = await ingest(core, { name: 'mine.las', bytes: las('Petrel-1'), access: privateTo('ann'), collection: null });
  const as = async (who: Principal | null, save = true) => {
    const server = buildServer({ log() {}, warn() {}, error: (_, e) => { throw e; }, enqueue() {}, userToken: null, caller: null, who, core, permits: new MemoryPermits(), findings, ...(save ? { save: async (folder: string, files: File[]) => { put.push({ folder, files }); return { folder: { name: folder, url: 'https://x' }, files: files.map((f) => ({ name: f.name, url: 'https://x' })) }; } } : {}) }, null, 'copilot');
    const [a, b] = InMemoryTransport.createLinkedPair(), c = new Client({ name: 't', version: '1' }); await Promise.all([server.connect(a), c.connect(b)]);
    return async (name: string, args: Record<string, unknown> = {}) => JSON.parse(((await c.callTool({ name, arguments: args })) as any).content[0].text);
  };
  const ann = await as(ANN), bob = await as(BOB), nobody = await as(null), one = { statement: 'Gamma ray reaches 70.25.', sources: ['mine.las, curve GR'] };
  assert.equal((await ann('save_findings', { topic: 'Petrel', findings: [one] })).saved, 1);
  assert.deepEqual(await ann('save_findings', { topic: 'petrel', findings: [one] }).then((r) => [r.saved, r.already_there]), [0, 1]);
  // Bob can't cite it, by name or by id, and isn't told that it exists.
  for (const s of ['mine.las, curve GR', `${doc.doc_id}, curve GR`]) { const r = await bob('save_findings', { topic: 'Petrel', findings: [{ ...one, sources: [s] }] }); assert.equal(r.error, 'invalid_input'); assert.match(r.message, /no file called/); }
  assert.deepEqual(await bob('list_findings'), { topics: [] }); assert.equal((await bob('create_report', { title: 'Petrel', topic: 'Petrel' })).error, 'invalid_input');
  for (const t of [['save_findings', { topic: 'Petrel', findings: [one] }], ['list_findings', {}], ['delete_findings', { topic: 'Petrel' }], ['create_report', { title: 'Petrel', topic: 'Petrel' }]] as Array<[string, object]>) assert.equal((await nobody(t[0], t[1] as Record<string, unknown>)).error, 'refused', t[0]);
  const r = await ann('create_report', { title: 'Petrel-1 gamma ray', topic: 'Petrel', include_saved: true, findings: [{ statement: 'It is a good well.', sources: [] }] });
  assert.equal(r.done, true); assert.deepEqual(r.private_files_quoted, ['mine.las']); assert.equal(r.findings, 2); assert.equal(r.tell_the_user.length, 2);
  assert.deepEqual(put[0].files.map((f) => f.name.split('.').pop()), ['docx', 'pdf', 'html', 'zip']); assert.match(put[0].folder, /^Petrel-1 gamma ray \d{4}-\d\d-\d\d$/);
  assert.deepEqual((await ann('create_report', { title: 'Petrel-1', topic: 'Petrel', formats: 'pdf' })).files.length, 1);
  const only = await ann('create_report', { title: 'Petrel-1', topic: 'Petrel', formats: 'html', findings: [{ statement: 'It is a good well.', sources: [] }] });
  assert.equal(only.findings, 1); assert.match(only.not_used, /^1 earlier finding /); assert.ok(!put.at(-1)!.files[0].bytes.toString().includes('70.25'), 'an earlier finding is not slipped in');
  assert.equal((await ann('create_report', { title: 'Petrel-1', topic: 'Petrel', formats: 'pptx' })).error, 'invalid_input');
  assert.equal((await (await as(ANN, false))('create_report', { title: 'Petrel-1', topic: 'Petrel' })).error, 'invalid_input', 'no sign-in to save with');
  // A finding outlives its file only as the person's own words: nothing of the file is quoted any more.
  await new Library(core, ANN).forget(doc.doc_id); await ann('create_report', { title: 'Petrel-1', topic: 'Petrel', formats: 'html' });
  const later = put.at(-1)!.files[0].bytes.toString(); assert.match(later, /couldn&#39;t be opened/); assert.ok(!later.includes('<blockquote>'));
  assert.equal((await ann('delete_findings', { topic: 'Petrel' })).deleted, 2); assert.deepEqual(await ann('list_findings'), { topics: [] });
});
