import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canSee, inStore, privateTo, searchFilter } from '../src/core/access';
import { planBulk, runBulk, summary, type FileSource } from '../src/core/bulk';
import { parseAngle, parseDate, toWgs84 } from '../src/core/geo';
import { ingest, type Core } from '../src/core/ingest';
import { Library } from '../src/core/library';
import { ProfileSchema, type Profile } from '../src/core/profile';
import { MemoryIndex, MemoryStore } from '../src/core/store';
import { components } from '../src/components';
import { headerLine, readLas } from '../src/components/well-log/las';
import type { AnalyzeResult } from '../src/lib/documents';
import midland from '../profiles/midland.json';
import otway from '../profiles/otway.json';

// Invented wells in the shapes real files use. No real data here.
const ANN = { id: 'ann', groups: [] }, BOB = { id: 'bob', groups: [] }, STEWARD = { id: 'sue', groups: [] };
interface W { name?: string; uwi?: string; lat?: string; lon?: string; crs?: string; elev?: string; datum?: string; spud?: string; done?: string; extra?: string }
const las = (w: W = {}) => Buffer.from(`~Version
VERS . 3.0 : CWLS LOG ASCII STANDARD
WRAP . NO : ONE LINE PER DEPTH STEP
DLM . SPACE : DELIMITER
~Well Information
STRT .m 100.0 : First
STOP .m 102.0 : Last
STEP .m 1.0 : Step
NULL . -9999 : Missing
WELL . ${w.name ?? 'Heron 1'} : Well name
UWI . ${w.uwi ?? 'ENO0000001'} : UNIQUE WELL ID
LATI .deg ${w.lat ?? '38° 56’ 05.202” S'} : Latitude
LONG .deg ${w.lon ?? '141° 44’ 07.075” E'} : Longitude
GDAT . ${w.crs ?? ''} : Geodetic Datum
HZCS . UTM84-54S :
EREF . ${w.elev ?? '29 m'} :
DREF . ${w.datum ?? 'MSL'} :
SPDA . ${w.spud ?? '20 November 2004'} :
Completion_date . ${w.done ?? '7 December 2004'} :
~Curve Information
MD .m : Measured Depth {F}
GR .gAPI : Gamma Ray {F}
ZZ9 .ohm.m : Resistivity - Deep {F}
EMPTY .v/v : Nothing {F}
~A
100.0 50.0 1.0 -9999
101.0 70.0 -9999 -9999
102.0 90.0 3.0 -9999
${w.extra ?? ''}`);
const poly = (y: number) => [1, y, 7, y, 7, y + 0.2, 1, y + 0.2];
const page = (lines: string[]): AnalyzeResult => ({
  content: lines.join('\n'), pages: [{ pageNumber: 1, width: 8.5, height: 11, unit: 'inch', lines: lines.map((content, i) => ({ content, polygon: poly(1 + i / 3) })) }],
  paragraphs: lines.map((content, i) => ({ content, boundingRegions: [{ pageNumber: 1, polygon: poly(1 + i / 3) }], spans: [] })),
});
const REPORT = ['Final well report Heron 1', 'Well: Heron 1', 'Kelly bushing elevation 29 m above sea level', 'Gas shows were recorded in the lower sandstone section.'];
const profile = (over: Partial<Profile> = {}): Profile => ProfileSchema.parse({
  ...otway, stewards: ['sue'],
  documents: [{ type: 'well report', match: 'final well report', well_names: ['^Well:\\s*(.+)$', '^Final well report (.+)$'], facts: [{ property: 'elevation', pattern: 'elevation\\s+(\\d+(?:\\.\\d+)?)\\s*m', unit: 'm' }] }], ...over,
});
function install(p = profile(), report = REPORT) {
  const store = new MemoryStore(), index = new MemoryIndex(), reads: string[] = [];
  const cs = components({ read: async () => { reads.push('pdf'); return page(report); } }).map((c) => ({ ...c, read: async (b: Buffer) => { if (c.kind !== 'document') reads.push(c.kind); return c.read(b); } }));
  const core: Core = { store, index, profile: p, components: cs };
  return { core, store, index, reads, as: (who: { id: string; groups: string[] } | null) => new Library(core, who) };
}
const folder = (files: Record<string, Buffer>, groups: Record<string, string[]> = {}): FileSource => ({
  name: 'test', async *list() { for (const [key, b] of Object.entries(files)) yield { key, size: b.length }; }, read: async (k) => files[k], groups: async (k) => groups[k] ?? [],
});
const APPROVED = { by: 'sue', at: '2026-01-01T00:00:00Z' };
const PDF = Buffer.from('%PDF invented');

test('LAS: header lines, missing values, wrapped rows, bad rows and old encodings', () => {
  assert.deepEqual(headerLine("LOC . 2,415' FNL & 2,355' FWL:LOCATION"), { mnemonic: 'LOC', unit: '', value: "2,415' FNL & 2,355' FWL", description: 'LOCATION' });
  assert.deepEqual(headerLine('STRT.ft      7870:'), { mnemonic: 'STRT', unit: 'ft', value: '7870', description: '' });
  assert.deepEqual(headerLine('GDAT .: Geodetic Datum'), { mnemonic: 'GDAT', unit: '', value: '', description: 'Geodetic Datum' });
  const r = readLas(las({ extra: '103.0 1.0\n' }));
  assert.deepEqual(r.data[2], [1, null, 3]);
  assert.match(r.notes.join(), /1 data rows/);
  const wrapped = readLas(Buffer.from('~V\nVERS. 2.0:\nWRAP. YES:\n~W\nNULL. -1:\n~C\nD.M:\nA.:\nB.:\n~A\n1\n2 3\n2\n4 -1\n'));
  assert.deepEqual(wrapped.data, [[1, 2], [2, 4], [3, null]]);
  assert.match(readLas(Buffer.from('~V\nVERS. 2.0:\nWRAP. NO:\n~W\nLATI. 38\xb0 S: x\n~C\nD.M:\n~A\n1\n', 'latin1')).header.find((h) => h.mnemonic === 'LATI')!.value, /38°/);
  assert.throws(() => readLas(Buffer.from('hello')), /not a LAS file/);
});

test('coordinates and dates are read exactly, or not at all', () => {
  assert.ok(Math.abs(parseAngle('38° 56’ 05.202” S', 'lat')! + 38.934778) < 1e-6);
  assert.equal(parseAngle('-31.5', 'lat'), -31.5);
  assert.equal(parseAngle('38 56 05', 'lat'), null, 'no hemisphere: could be either');
  assert.equal(parseAngle('38° 76’ 05” S', 'lat'), null);
  assert.equal(parseAngle('38° 5’ 5” S', 'lon'), null);
  assert.equal(toWgs84(141, -38, 'AGD 84'), null, 'needs a real transformation');
  assert.equal(toWgs84(141, -38, 'GDA94')!.accuracy_m, 2);
  assert.equal(parseDate('09/12/2019', 'dmy'), '2019-12-09');
  assert.equal(parseDate('09/12/2019', 'mdy'), '2019-09-12');
  assert.equal(parseDate('09/12/2019', null), null);
  assert.equal(parseDate('30th October 2003', 'dmy'), '2003-10-30');
  assert.equal(parseDate('31 February 2003', 'dmy'), null);
});

test('done when: a report and a log go in by both lanes with identical records', async () => {
  const files = { 'a/heron.las': las(), 'a/report.pdf': PDF };
  const bulk = install(), chat = install();
  const job = await planBulk(bulk.core, folder(files), 'set-1', 'j1');
  job.approved = APPROVED;
  await runBulk(bulk.core, folder(files), job, async () => {});
  // The chat lane, in the other order: private first, then shared.
  for (const [name, bytes] of [['report.pdf', PDF], ['heron.las', las()]] as const) {
    const { doc } = await ingest(chat.core, { name, bytes, access: privateTo('ann'), collection: null });
    await chat.as(ANN).share(doc.doc_id, { collection: 'set-1' });
  }
  const all = async (x: ReturnType<typeof install>) => { const docs = await x.store.listDocs(); return { docs, parts: await Promise.all(docs.map((d) => x.store.getParts(d.doc_id))), search: await x.as(null).search('gamma ray gas sandstone') }; };
  assert.equal((await bulk.store.listDocs()).length, 2);
  assert.deepEqual(await all(chat), await all(bulk));
  assert.equal(chat.store.originals.size, 2, 'the private copies are gone');
  assert.equal(chat.reads.length, 2, 'sharing did not read the files again');
  assert.deepEqual(chat.store.events.map((e) => [e.by, e.what]), [['ann', 'shared'], ['ann', 'shared']]);
});

test('done when: a second user cannot find a private file, by any route', async () => {
  const x = install();
  const { doc } = await ingest(x.core, { name: 'heron.las', bytes: las({ crs: 'GDA94' }), access: privateTo('ann'), collection: null });
  assert.equal((await x.as(ANN).search('gamma ray')).length > 0, true);
  assert.equal((await x.as(ANN).places()).placed.length, 1);
  for (const who of [BOB, STEWARD, null]) {
    const l = x.as(who);
    assert.deepEqual(await l.list(), []);
    assert.equal(await l.get(doc.doc_id), null);
    assert.equal(await l.original(doc.doc_id), null);
    assert.deepEqual(await l.evidence(doc.doc_id), []);
    assert.deepEqual(await l.search('gamma ray heron'), []);
    assert.deepEqual(await l.places(), { placed: [], unplaced: [] });
    await assert.rejects(l.share(doc.doc_id, { collection: 'c' }), /no private file|sign in/);
    await assert.rejects(l.forget(doc.doc_id), /no private file|sign in/);
  }
  assert.deepEqual(await x.as(STEWARD).review(), { proposals: [], conflicts: [] });
  // Bob loading the same bytes gets his own record, and nothing tells him Ann has one.
  const mine = await ingest(x.core, { name: 'mine.las', bytes: las({ crs: 'GDA94' }), access: privateTo('bob'), collection: null });
  assert.equal(mine.did, 'loaded'); assert.notEqual(mine.doc.doc_id, doc.doc_id);
  assert.deepEqual((await x.as(BOB).list()).map((d) => d.source_name), ['mine.las']);
  await x.as(ANN).forget(doc.doc_id);
  assert.equal((await x.as(BOB).search('gamma')).length > 0, true);
});

test('a private file never changes what others are told about a shared well', async () => {
  const x = install();
  await ingest(x.core, { name: 'heron.las', bytes: las({ crs: 'GDA94' }), access: inStore(), collection: 's' });
  const before = [await x.as(BOB).places(), await x.as(BOB).search('gamma')];
  await ingest(x.core, { name: 'wrong.las', bytes: las({ crs: 'GDA94', lat: '10° 0’ 0” S', elev: '99 m' }), access: privateTo('ann'), collection: null });
  assert.deepEqual([await x.as(BOB).places(), await x.as(BOB).search('gamma')], before);
  assert.deepEqual(await x.as(ANN).places(), before[0], 'and the store outranks her own file for the well');
});

test('done when: an unknown coordinate system stays off the map until a steward approves one', async () => {
  const x = install();
  await ingest(x.core, { name: 'heron.las', bytes: las(), access: inStore(), collection: 'set-1' });
  let p = await x.as(BOB).places();
  assert.equal(p.placed.length, 0); assert.match(p.unplaced[0].reason, /coordinate system is not stated/);
  const hit = (await x.as(BOB).search('gamma ray'))[0];
  assert.equal(hit.spatial, null); assert.ok(!hit.interfaces.includes('Spatial')); assert.match(hit.gaps.find((g) => g.interface === 'Spatial')!.reason, /not stated/);
  const { proposals } = await x.as(STEWARD).review();
  const crs = proposals.find((q) => q.id === 'coordinate-system:set-1')!;
  assert.equal(crs.rule, null, 'we never suggest one'); assert.deepEqual(crs.hints, ['1 files give a grid system of UTM84-54S']);
  await assert.rejects(x.as(BOB).approve({ kind: 'coordinate-system', collection: 'set-1', crs: 'GDA94' }, 'x'), /steward/);
  await assert.rejects(x.as(BOB).review(), /steward/);
  const reads = x.reads.length;
  const r = await x.as(STEWARD).approve({ kind: 'coordinate-system', collection: 'set-1', crs: 'GDA94' }, 'checked against the state register');
  p = await x.as(BOB).places();
  assert.equal(p.placed[0].status, 'inferred'); assert.match(p.placed[0].basis, /approved .* by sue/); assert.equal(x.reads.length, reads, 'no file was read again');
  await x.as(STEWARD).undo(r.version);
  assert.equal((await x.as(BOB).places()).placed.length, 0);
  // A system we can't convert is not good enough either.
  await x.as(STEWARD).approve({ kind: 'coordinate-system', collection: 'set-1', crs: 'AGD84' }, 'y');
  assert.match((await x.as(BOB).places()).unplaced[0].reason, /AGD84, which we can't convert/);
});

test('depth needs a level to be measured from, and sources that disagree are not averaged', async () => {
  const x = install();
  await ingest(x.core, { name: 'a.las', bytes: las(), access: inStore(), collection: 's' });
  let gr = (await x.as(null).search('gamma ray'))[0];
  assert.deepEqual(gr.vertical!.measured_from, { elevation: 29, unit: 'm', datum: 'MSL' });
  assert.deepEqual([gr.temporal!.start, gr.temporal!.end, gr.temporal!.status], ['2004-11-20', '2004-12-07', 'inferred']);
  assert.deepEqual([gr.measured!.variable, gr.measured!.mean], ['gamma_ray', 70]);
  await ingest(x.core, { name: 'b.las', bytes: las({ datum: 'LAT', extra: '\n' }), access: inStore(), collection: 's' });
  gr = (await x.as(null).search('gamma ray'))[0];
  assert.equal(gr.vertical, null); assert.match(gr.gaps.find((g) => g.interface === 'Vertical')!.reason, /different levels: (LAT, MSL|MSL, LAT)/);
  const y = install();
  await ingest(y.core, { name: 'a.las', bytes: las({ datum: '' }), access: inStore(), collection: 's' });
  assert.match((await y.as(null).search('gamma ray'))[0].gaps.map((g) => g.reason).join(), /what its elevation is measured from/);
});

test('one identifier on two wells is reported, and the logs stay with their own wells', async () => {
  for (const order of [[0, 1], [1, 0]]) {
    const x = install(), f = [las({ name: 'Heron 1' }), las({ name: 'Egret 2', lat: '39° 0’ 0” S' })];
    for (const i of order) await ingest(x.core, { name: `${i}.las`, bytes: f[i], access: inStore(), collection: 's' });
    const { conflicts } = await x.as(STEWARD).review();
    assert.deepEqual(conflicts.map((c) => c.summary), ['uwi ENO0000001 is used for Egret 2 and Heron 1']);
    assert.equal((await x.as(null).list()).flatMap((d) => d.entities).length, 2);
  }
});

test('an unknown curve is stored and searchable, and gains its meaning only by approval', async () => {
  const x = install();
  await ingest(x.core, { name: 'a.las', bytes: las(), access: inStore(), collection: 's' });
  const find = async () => (await x.as(null).search('resistivity deep')).find((h) => h.section === 'Curve ZZ9')!;
  assert.equal((await find()).measured, null);
  const p = (await x.as(STEWARD).review()).proposals.find((q) => q.id === 'curve-alias:ZZ9')!;
  assert.deepEqual(p.rule, { kind: 'curve-alias', mnemonic: 'ZZ9', family: 'resistivity_deep' });
  assert.equal((await find()).measured, null, 'proposing applies nothing');
  await x.as(STEWARD).approve(p.rule!, 'looks right');
  assert.equal((await find()).measured!.variable, 'resistivity_deep');
  assert.match((await x.as(null).list())[0].notes.join(), /EMPTY has no values/);
});

test('a report takes its place from its well, whichever arrives first', async () => {
  const x = install();
  await ingest(x.core, { name: 'r.pdf', bytes: PDF, access: privateTo('ann'), collection: null });
  assert.match((await x.as(ANN).search('gas shows'))[0].gaps[0].reason, /no source gives its coordinates/);
  await ingest(x.core, { name: 'a.las', bytes: las({ crs: 'GDA94' }), access: inStore(), collection: 's' });
  const hit = (await x.as(ANN).search('gas shows'))[0];
  assert.equal(hit.spatial!.crs, 'GDA94'); assert.notEqual(hit.spatial!.source.doc_id, hit.doc_id);
  const claims = (await x.store.getParts(hit.doc_id))!.claims;
  assert.deepEqual([claims[0].property, claims[0].value, claims[0].unit], ['elevation', 29, 'm']);
});

test('a misread page is not tied to a well that may not exist', async () => {
  const x = install(profile(), ['Final well report', 'Well: Heron ]', 'Gas shows were recorded in the lower sandstone section.']);
  const { doc } = await ingest(x.core, { name: 'scan.pdf', bytes: PDF, access: inStore(), collection: 's' });
  assert.deepEqual(doc.entities, []); assert.match(doc.notes.join(), /unclear/);
  assert.equal((await x.as(null).search('gas shows')).length, 1, 'still searchable');
  const y = install(profile(), ['Final well report Heron 1', 'Well: Heron ]', 'Gas shows were recorded in the lower sandstone section.']);
  assert.equal((await ingest(y.core, { name: 'scan.pdf', bytes: PDF, access: inStore(), collection: 's' })).doc.entities.length, 0);
  assert.equal((await ingest(y.core, { name: 'Heron 1.pdf', bytes: Buffer.from('%PDF 2'), access: inStore(), collection: 's' })).doc.entities[0].name, 'Heron 1');
});

test('bulk: needs a yes, keeps going past bad files, stops, resumes, and follows the store\'s access', async () => {
  const files = { '1.las': las(), '2.las': Buffer.from('broken'), '3.las': las({ name: 'Egret 2', uwi: 'ENO0000002' }), 'x.dwg': Buffer.from('?') };
  const x = install(), src = folder(files, { '3.las': ['geology'] });
  const job = await planBulk(x.core, src, 's', 'j');
  assert.deepEqual([summary(job).files, summary(job).skipped], [3, 1]);
  await assert.rejects(runBulk(x.core, src, job, async () => {}), /not been approved/);
  job.approved = APPROVED;
  let saved = '';
  await runBulk(x.core, src, job, async (j) => { saved = JSON.stringify(j); }, { limit: 1 });
  assert.equal(JSON.parse(saved).state, 'stopped');
  const again = await runBulk(x.core, src, JSON.parse(saved), async () => {});
  assert.equal(again.state, 'done'); assert.equal(summary(again).loaded, 2); assert.match(summary(again).failed[0].error!, /not a LAS file/);
  assert.deepEqual((await x.as(BOB).list()).map((d) => d.source_name), ['1.las']);
  assert.equal((await x.as({ id: 'gia', groups: ['geology'] }).list()).length, 2);
  // The store narrows who may see a file: loading again applies it without reading again.
  const reads = x.reads.length;
  const later = await planBulk(x.core, folder(files, { '1.las': ['legal'] }), 's', 'j2'); later.approved = APPROVED;
  await runBulk(x.core, folder(files, { '1.las': ['legal'] }), later, async () => {});
  assert.deepEqual((await x.as(BOB).list()).map((d) => d.source_name), ['3.las']);
  assert.deepEqual(await x.as(BOB).search('gamma heron'), await x.as(BOB).search('gamma heron').then((h) => h.filter((e) => e.source_name === '3.las')));
  assert.equal(x.reads.slice(reads).length, 1, 'only the broken file, which has no saved reading');
});

test('the search filter says what canSee says', () => {
  assert.equal(searchFilter(null), "(scope eq 'store' and not groups/any())");
  assert.match(searchFilter({ id: "o'b", groups: ['g1'] }), /owner eq 'o''b'\) or \(scope eq 'store' and \(groups\/any\(g: g eq 'g1'\)\)\)/);
  assert.equal(canSee(null, privateTo('ann')), false);
  assert.throws(() => privateTo(''), /owner/);
});

test('two companies, one build: only the profile differs, and the core names neither', async () => {
  const tx = install(ProfileSchema.parse({ ...midland, stewards: ['sue'] }));
  const file = Buffer.from("~V\nVERS. 2.0:\nWRAP. NO:\n~W\nNULL. -999.25:\nWELL. Test 1 #4SM:WELL\nUWI . API #42-000-00001:ID\nLOC . 10' FNL:LOCATION\n~C\nDEPT.ft :DEPTH\nGRTL1.API :TOTAL GAMMA RAY PASS 1\n~A\n1 2\n2 4\n");
  await ingest(tx.core, { name: 't.las', bytes: file, access: inStore(), collection: 'm' });
  const hit = (await tx.as(null).search('gamma'))[0];
  assert.equal(hit.measured!.variable, 'gamma_ray'); assert.equal(hit.spatial, null); assert.equal(hit.vertical, null); assert.equal(hit.access.country, 'US');
  const { readdirSync, readFileSync } = await import('node:fs');
  for (const dir of ['src/core', 'src/components/well-log', 'src/components/document']) for (const f of readdirSync(dir)) assert.doesNotMatch(readFileSync(`${dir}/${f}`, 'utf8'), /otway|midland|permian|texas|\bENO\b|\brrc\b/i, `${dir}/${f}`);
});
