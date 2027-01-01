// The Geoscience Australia Records on the Capel and Faust basins (CC BY). The files aren't in this repo, so the first
// test runs only when CAPEL_DIR holds readings/<Record>.json and looks/<Record>.json: what Document Intelligence read,
// and what was learned by looking at each figure. The rest use small made-up readings, and always run.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { PNG } from 'pngjs';
import profile from '../profiles/capel-faust.json';
import { components } from '../src/components';
import { comb, figuresIn, said, type Reading } from '../src/components/document/figures';
import { keepPictures, lookLater, readPdf, type Services } from '../src/components/document/read';
import { inStore, privateTo } from '../src/core/access';
import { between } from '../src/core/geo';
import { ingest, type Core } from '../src/core/ingest';
import { Lasting, lookFurther, TRIES, waiting } from '../src/core/later';
import { Library } from '../src/core/library';
import { ProfileSchema } from '../src/core/profile';
import { sides } from '../src/core/resolve';
import { MemoryIndex, MemoryStore } from '../src/core/store';
import type { Resolved, SectionScale } from '../src/core/types';
import { importFile } from '../src/lib/importer';
import { lookNow, paced, type Gate } from '../src/lib/looking';
import { MemoryPermits } from '../src/lib/permit-store';
import { subsurfaceMap, summariseSubsurface } from '../src/lib/map';
import { findPlots } from '../src/lib/plot';

const dir = process.env.CAPEL_DIR ?? '', RECORDS = ['Rec2010_003', 'Rec2010_006', 'Rec2011_001', 'Rec2011_013', 'Rec2011_042'];
const install = (read: (b: Buffer) => Promise<Reading>): Core => ({ store: new MemoryStore(), index: new MemoryIndex(), profile: ProfileSchema.parse({ ...profile, stewards: ['sue'] }), components: components({ read }) });
const page = (r: { locator: unknown }) => (r.locator as { page: number }).page;
/** Where two lines cross, as fractions along each. Flat is close enough over 300 km for a check to half a kilometre. */
function crossing([a, b]: number[][], [c, d]: number[][]) { const r = [b[0] - a[0], b[1] - a[1]], s = [d[0] - c[0], d[1] - c[1]], q = [c[0] - a[0], c[1] - a[1]], k = r[0] * s[1] - r[1] * s[0]; return [(q[0] * s[1] - q[1] * s[0]) / k, (q[0] * r[1] - q[1] * r[0]) / k]; }

test('Capel and Faust: lines from a table, figures named, sections placed', { skip: !existsSync(join(dir, 'looks')) && 'CAPEL_DIR is not set' }, async (t) => {
  const json = (kind: string, n: string) => JSON.parse(readFileSync(join(dir, kind, `${n}.json`), 'utf8'));
  const core = install(async (b) => ({ ...json('readings', b.toString()), looks: json('looks', b.toString()) })), sue = new Library(core, { id: 'sue', groups: [] }), ann = new Library(core, { id: 'ann', groups: [] });
  for (const n of RECORDS) await ingest(core, { name: `${n}.pdf`, bytes: Buffer.from(n), access: inStore(), collection: 'capel-faust' });

  // Table 2 states no datum, so nothing from it is drawn until a steward says which.
  const before = await ann.places();
  assert.deepEqual([before.placed.map((p) => [p.name, p.status, p.crs]), before.unplaced.length], [[['Gravity model area', 'stated', 'WGS84, UTM 57S']], 24]);
  const q = (await sue.review()).proposals.filter((p) => p.id === 'coordinate-system:capel-faust'); assert.match(q[0].question, /24 places stay off/);
  await sue.approve({ kind: 'coordinate-system', collection: 'capel-faust', crs: 'WGS84' }, 'for this test');

  const { placed, unplaced } = await ann.places(), lines = placed.filter((p) => p.shape.type === 'LineString'), by = (n: string) => placed.find((p) => p.name === n)!;
  assert.deepEqual([lines.length, unplaced], [23, []]);
  assert.ok(lines.every((l) => l.file === 'Rec2010_003.pdf' && page({ locator: l.source.locator }) === 11), 'each cites the page of its table');
  assert.deepEqual([by('GA-302-10').shots, by('GA-302-10').length_km, by('DSDP 208').wgs84, page({ locator: by('DSDP 208').source.locator })], [{ first: 981, last: 7521 }, 246.1, [161.221167, -26.110217], 8]);
  assert.equal(page({ locator: by('Gravity model area').source.locator }), 40);

  // Three sections are in depth and can be read well enough. What can't be read says so, and isn't guessed.
  const all = await ann.sections(), rec42 = all.filter((s) => s.source_name === 'Rec2011_042.pdf'), of = (n: string) => rec42.find((s) => s.section === n)!;
  assert.deepEqual(rec42.map((s) => [s.section, page(s), s.spatial?.within_km ?? null]), [['Figure 8', 23, 0.6], ['Figure 9', 23, 3.7], ['Figure 10', 24, null], ['Figure 11', 24, 3.4]]);
  assert.deepEqual([of('Figure 8').vertical!.top, of('Figure 8').vertical!.bottom, of('Figure 8').vertical!.reference], [1000, 8000, 'TVDSS']);
  assert.match(of('Figure 10').gaps.map((g) => g.reason).join(), /too few of its shot numbers can be read/);
  assert.match(of('Figure 8').figure!.doubts.join(), /two-way travel time/);
  assert.ok(all.filter((s) => s.figure!.section?.axis === 'two-way time').every((s) => s.vertical?.reference === 'TWT'), 'two-way time is never taken for depth');

  // The two sections cross where their lines cross.
  const ends = (x: { shape: { coordinates: unknown } }) => x.shape.coordinates as number[][], [u, v] = crossing(ends(by('GA-302-03')), ends(by('GA-302-10'))), [a, b] = crossing(ends(of('Figure 9').spatial!), ends(of('Figure 8').spatial!));
  const at = ([p, r]: number[][], k: number): [number, number] => [p[0] + (r[0] - p[0]) * k, p[1] + (r[1] - p[1]) * k], apart = between(at(ends(by('GA-302-03')), u), at(ends(of('Figure 9').spatial!), a)).metres;
  assert.ok(apart < 500 && a > 0 && a < 1 && b > 0 && b < 1 && v > 0 && v < 1, `${apart} m apart`);

  const { view, left } = subsurfaceMap({ placed, unplaced, sections: all }, 'T', null), walls = view.shapes!.filter((s) => s.wall);
  assert.deepEqual(walls.map((w) => w.properties.line).sort(), ['GA-302-03', 'GA-302-05', 'GA-302-10']);
  assert.match(summariseSubsurface(view, left), /1 well, 23 survey lines, \d+ sections and 1 area[\s\S]*two-way travel time, and no conversion to depth is approved/);
  t.diagnostic(`${all.length} sections, ${view.shapes!.filter((s) => s.kind === 'section').length} placed on their lines, ${walls.length} hung underground; lines cross within ${Math.round(apart)} m of the sections`);
  const found = await ann.search('section across the deepest part', { top: 5, entity: 'survey-line:ga30210' }); assert.ok(found.some((h) => h.type === 'figure'));
});

// ---------- small ones ----------

/** A made-up section: a frame from x 40 to 440 and y 40 to 200, a line across its middle, ticks every 50 pixels on top, and noise inside. */
function drawing(): Buffer {
  const p = new PNG({ width: 480, height: 220 }); p.data.fill(255); const dot = (x: number, y: number, v: number) => { const i = (y * 480 + x) * 4; p.data[i] = p.data[i + 1] = p.data[i + 2] = v; };
  for (let y = 41; y < 200; y++) for (let x = 41; x < 440; x++) dot(x, y, 190 + ((x * 7 + y * 13) % 40));
  for (const y of [40, 120, 200]) for (let x = 40; x <= 440; x++) dot(x, y, 0); for (const x of [40, 440]) for (let y = 40; y <= 200; y++) dot(x, y, 0);
  for (let x = 40; x <= 440; x += 50) for (let y = 33; y < 40; y++) dot(x, y, 0);
  return PNG.sync.write(p);
}
const AT = { pageNumber: 1, polygon: [1, 1, 5.8, 1, 5.8, 3.2, 1, 3.2] }, line = (content: string, x: number, y: number) => ({ content, polygon: [1 + x / 100 - 0.05, 1 + y / 100 - 0.03, 1 + x / 100 + 0.05, 1 + y / 100 - 0.03, 1 + x / 100 + 0.05, 1 + y / 100 + 0.03, 1 + x / 100 - 0.05, 1 + y / 100 + 0.03], spans: [] });
const para = (content: string, y: number, role?: string) => ({ content, ...(role ? { role } : {}), boundingRegions: [{ pageNumber: 1, polygon: [1, y, 6, y, 6, y + 0.2, 1, y + 0.2] }], spans: [] });
const reading = (caption: string | null, more: object[] = []): any => ({
  content: 'Geoscience Australia Record', pages: [{ pageNumber: 1, width: 8, height: 11, unit: 'inch', lines: [line('Geoscience Australia Record', 100, 300), ...[1000, 2000, 3000].map((n, i) => line(String(n), 90 + i * 100, 28)), line('0', 20, 40), line('2', 20, 120), line('4', 20, 200)], words: [], spans: [] }],
  paragraphs: [para('Geoscience Australia Record', 4), ...more], tables: [], figures: [{ id: '1.1', boundingRegions: [AT], ...(caption ? { caption: { content: caption } } : {}) }],
});
const LOOKS = { kind: 'seismic_section', description: 'A section. It is deepest in the middle.', panels: 1, vertical_axis: { measure: 'depth', unit: 'km', top: 0, bottom: 4 } };
const services = (r: any, answer: unknown = LOOKS) => ({ analyze: async () => ({ result: r, resultId: 'r' }), crop: async () => drawing(), ask: async () => ({ text: typeof answer === 'string' ? answer : JSON.stringify(answer), model: 'm' }) });
const reader = (s: Services) => components({ read: readPdf(s), pictures: keepPictures(s, 2, 0), later: lookLater(s) }), GO = { stop: () => false, log: () => {} };
async function one(r: any, answer?: unknown, who = privateTo('ann')): Promise<{ core: Core; fig: Resolved; doc: string }> {
  const core = install(async () => ({} as Reading)); core.components = reader(services(r, answer));
  const { doc } = await ingest(core, { name: 'r.pdf', bytes: Buffer.from('x'), access: who, collection: null }); await lookFurther(core, GO);
  const fig = (await new Library(core, { id: 'ann', groups: [] }).search('section deepest middle', { top: 20 })).find((h) => h.type === 'figure')!;
  return { core, fig, doc: doc.doc_id };
}

test('a plot is found from its own lines, and its ticks from theirs', () => {
  const { plots } = findPlots(drawing()); assert.equal(plots.length, 1);
  const [p] = plots, near = (a: number, b: number) => Math.abs(a - b) <= 1; assert.ok(near(p.x0, 40) && near(p.x1, 440) && near(p.lines[0], 40) && near(p.lines.at(-1)!, 200), JSON.stringify(p));
  assert.deepEqual(comb(p.ticks).map((t) => t.i).length, 9); assert.deepEqual(comb([10, 31, 90]), []);
});

test('a figure is described as the AI\'s words, scaled from its printed numbers, and seen only by those who may see its file', async () => {
  const { core, fig, doc } = await one(reading('Figure 3. Section along line GA302-10.', [para('The basin is deepest in Figure 3, near its middle. Nothing else.', 5)]));
  assert.deepEqual([fig.section, fig.figure!.kind, fig.figure!.no_scale], ['Figure 3', 'seismic_section', null]);
  assert.match(fig.text, /Figure 3\. Section along line GA302-10\.\nSeismic section\. Seen in the picture \(described by AI\): A section\.[\s\S]*The document says: The basin is deepest in Figure 3/);
  const s = fig.figure!.section!; assert.deepEqual([s.line.name, s.top, s.bottom, s.shots.map((x) => x.shot)], ['GA-302-10', 0, 4000, [1000, 2000, 3000]]);
  assert.match(fig.gaps.map((g) => g.reason).join(), /GA-302-10/, 'no file here places the line, so the section has no place');
  assert.ok(await new Library(core, { id: 'ann', groups: [] }).picture(doc, '1.1')); assert.equal(await new Library(core, { id: 'bob', groups: [] }).picture(doc, '1.1'), null);
  const shared = await new Library(core, { id: 'ann', groups: [] }).share(doc, { collection: 'capel-faust' }), bob = new Library(core, { id: 'bob', groups: [] });
  assert.ok(await bob.picture(shared.doc_id, '1.1'), 'its pictures go with it'); assert.equal((core.store as MemoryStore).pictures.size, 1, 'and the private copy is gone');
});

test('what a picture doesn\'t settle is left open, never guessed', async () => {
  const why = async (r: any, a?: unknown) => (await one(r, a)).fig.figure!;
  assert.match((await why(reading('Figure 3. A section.'))).no_scale!, /does not name one survey line/);
  assert.match((await why(reading('Figure 3. Lines GA302-10 and GA302-11.'))).no_scale!, /does not name one survey line/);
  assert.match((await why(reading('Figure 3. Line GA302-10.'), { ...LOOKS, panels: 2 })).no_scale!, /more than one section/);
  assert.match((await why(reading('Figure 3. Line GA302-10.'), { ...LOOKS, vertical_axis: null })).no_scale!, /vertical axis could not be read/);
  assert.match((await why(reading('Figure 3. Line GA302-10 in two-way time.'))).doubts.join(), /marked as depth/);
  const dull = await one(reading('Figure 3. The deepest section in the middle.'), 'not json'); assert.deepEqual([dull.fig.figure!.kind, dull.fig.figure!.section], [null, null], 'still found by its caption');
  assert.equal(said('{"kind":"x"}'), null); assert.equal(said('{"kind":"x","description":"d"}')!.kind, 'other');
  const loose = figuresIn(reading(null, [para('Figure 7. Where the lines run.', 3.3), para('Figure 8. Nobody has this picture.', 8)])); assert.deepEqual([loose.figures[0].label, loose.missing], ['Figure 7', ['Figure 8 on page 1 has a caption, but no picture was found']]);
});

test('a section\'s ends come from numbers that agree, with a margin where they don\'t', () => {
  const f = (shots: Array<[number, number]>, tick: number | null = 0.1): SectionScale => ({ line: { type: 'survey-line', key: 'x', name: 'x' }, shots: shots.map(([at, shot]) => ({ at, shot })), tick, length_km: 100, axis: 'depth', unit: 'm', top: 0, bottom: 1, plot: { x0: 0, y0: 0, x1: 1, y1: 1 } }), L: [number, number] = [1000, 2000];
  assert.deepEqual(sides(f([[0.2, 1200], [0.5, 1500], [0.7, 9999]]), L, true), { left: 1000, right: 2000, off: 5 }, 'one misread number changes nothing');
  assert.deepEqual(sides(f([[0.2, 1800]]), L, true), { left: 2000, right: 1000, off: 5 }, 'it can run the other way');
  assert.equal(sides(f([[0.5, 1500]]), L, true), null, 'the middle alone fits both ways round');
  assert.deepEqual(sides(f([[0.2, 1200], [0.6, 1620]]), L, true)!.off, 20, 'two that disagree by a little give the margin');
  assert.equal(sides(f([[0.2, 1200], [0.5, 1400]]), L, false), null); const part = sides(f([[0, 1200], [0.5, 1400], [1, 1600]]), L, false)!; assert.deepEqual([Math.round(part.left), Math.round(part.right)], [1200, 1600]);
  assert.equal(sides(f([[0, 200], [0.5, 400], [1, 600]]), L, false), null, 'not on the line at all');
});

// ---------- looking at figures in the background ----------

/** A report with n figures. What the services were asked is counted, and `down` makes the model fail. */
function report(n = 3) {
  const r = reading('Figure 1. Section along line GA302-10.'); r.figures = Array.from({ length: n }, (_, i) => ({ id: `1.${i + 1}`, boundingRegions: [AT], caption: { content: `Figure ${i + 1}. Section along line GA302-10.` } }));
  const t = { asked: 0, read: 0, cropped: 0, sharp: 0, down: null as Error | null, during: null as (() => Promise<unknown>) | null };
  const s: Services = {
    analyze: async () => { t.read++; return { result: r, resultId: 'r' }; }, crop: async () => { t.cropped++; return drawing(); },
    ask: async () => { t.asked++; if (t.down) throw t.down; await t.during?.(); return { text: JSON.stringify(LOOKS), model: 'm' }; },
    sharp: async (pdf, pages) => { t.sharp++; assert.deepEqual([pdf.toString(), pages], ['x', [1]]); return []; },
  };
  const core = install(async () => ({} as Reading)); core.components = reader(s);
  const store = core.store as MemoryStore, index = core.index as MemoryIndex, file = (access = privateTo('ann')) => ({ name: 'r.pdf', bytes: Buffer.from('x'), access, collection: access.scope === 'store' ? 'capel-faust' : null });
  const kinds = async (id: string) => (await core.store.getParts(id))!.evidence.filter((e) => e.figure).map((e) => e.figure!.kind);
  return { t, s, core, store, index, file, kinds, ann: new Library(core, { id: 'ann', groups: [] }) };
}

test('a live import keeps the pictures and is searchable at once; its figures follow', async () => {
  const x = report(), load = () => importFile(x.core, x.file(), () => {}, x.s.analyze, new MemoryPermits()), got = await load();
  assert.deepEqual([got.later, x.store.pictures.size, x.t.asked, await x.kinds(got.doc_id)], [true, 3, 0, [null, null, null]]);
  const d = (await x.ann.get(got.doc_id))!; assert.deepEqual([d.later!.left, d.later!.of], [3, 3]); assert.ok(!d.notes.some((n) => /could not be described/.test(n)), 'not finished is not failed');
  assert.ok((await x.ann.search('section along line', {})).some((h) => h.type === 'figure'), 'found by its caption meanwhile');
  assert.equal((await load()).later, true, 'imported again meanwhile: it still waits'); assert.equal(x.t.read, 1, 'and isn\'t read twice');
  assert.equal((await lookFurther(x.core, GO)).size, 0);
  assert.deepEqual([await x.kinds(got.doc_id), (await x.ann.get(got.doc_id))!.later, x.t.asked, x.t.sharp, x.t.cropped], [['seismic_section', 'seismic_section', 'seismic_section'], undefined, 3, 1, 3]);
  assert.ok((await x.ann.search('deepest in the middle', {})).some((h) => h.figure?.section), 'and then by what it shows');
  // What was learned is used again when the file's access changes or a later build reads it differently.
  await ingest(x.core, x.file()); await lookFurther(x.core, GO); assert.equal(x.t.asked, 3);
});

test('a stop costs nothing, a service that is down is waited for, and a figure that can\'t work is given up', async () => {
  const x = report(), { doc } = await ingest(x.core, x.file()), id = doc.doc_id, left = async () => (await x.store.getDoc(id))!.later;
  let n = 0; await lookFurther(x.core, { ...GO, stop: () => n++ >= 2 }); assert.deepEqual([x.t.asked, (await left())!.left, (await left())!.of], [1, 2, 3]);
  x.t.down = new Error('HTTP 503'); assert.deepEqual([...await lookFurther(x.core, GO)], [id], 'put aside, not retried in a loop'); assert.deepEqual([x.t.asked, (await left())!.tries, (await left())!.left], [2, 1, 2]);
  x.t.down = null; await lookFurther(x.core, GO); assert.deepEqual([x.t.asked, await left()], [4, undefined], 'only what was missing is asked for');

  const y = report(2), b = (await ingest(y.core, y.file())).doc.doc_id; y.t.down = new Error('HTTP 500');
  for (let i = 0; i < TRIES; i++) await lookFurther(y.core, GO); assert.equal(y.t.asked, TRIES);
  y.t.down = null; await lookFurther(y.core, GO); assert.deepEqual(await y.kinds(b), [null, 'seismic_section'], 'the next one still gets its turn');
  assert.match((await y.store.getDoc(b))!.notes.join(), /1 of its 2 figures could not be described/);

  const z = report(1); await ingest(z.core, z.file()); z.t.down = new Lasting('HTTP 400'); await lookFurther(z.core, GO); assert.deepEqual([z.t.asked, waiting(await z.store.listDocs())], [1, []], 'refused for good: once is enough');
});

test('a file deleted or shared while it is being looked at leaves nothing behind', async () => {
  const x = report(), { doc } = await ingest(x.core, x.file());
  x.t.during = async () => { x.t.during = null; await x.ann.forget(doc.doc_id); }; await lookFurther(x.core, GO);
  assert.deepEqual([x.store.docs.size, x.store.pictures.size, x.store.learned.size, x.store.readings.size, x.store.parts.size, x.index.rows.size], [0, 0, 0, 0, 0, 0]); assert.equal(x.t.asked, 1);

  const y = report(), mine = (await ingest(y.core, y.file())).doc; let shared = '';
  y.t.during = async () => { if (y.t.asked === 2) shared = (await y.ann.share(mine.doc_id, { collection: 'capel-faust' })).doc_id; }; await lookFurther(y.core, GO);
  assert.deepEqual([[...y.store.docs.keys()], await y.kinds(shared)], [[shared], Array(3).fill('seismic_section')]); assert.equal(y.t.asked, 4, 'the first was carried over, and the one in progress was done again');
  assert.ok([...y.store.pictures.keys(), ...y.store.learned.keys(), ...[...y.index.rows.values()].map((r) => r.doc.doc_id)].every((k) => k.startsWith(shared)), 'nothing of the private copy');
});

test('who may see a file is never set back by the background job', async () => {
  const x = report(1), { doc } = await ingest(x.core, x.file(inStore())), put = x.index.put.bind(x.index); let once = true;
  x.index.put = async (d, e) => { await put(d, e); if (once && !d.later) { once = false; await ingest(x.core, x.file(inStore(['geologists']))); } };
  await lookFurther(x.core, GO);
  assert.deepEqual([(await x.store.getDoc(doc.doc_id))!.access.groups, [...x.index.rows.values()].every((r) => r.doc.access.groups[0] === 'geologists')], [['geologists'], true]);
  assert.deepEqual([await x.kinds(doc.doc_id), waiting(await x.store.listDocs())], [['seismic_section'], []]);
});

test('one job at a time, private files first, and a file added at the last moment is not forgotten', async () => {
  const x = report(1); await ingest(x.core, x.file(inStore())); await ingest(x.core, x.file()); assert.deepEqual(waiting(await x.store.listDocs()).map((d) => d.access.scope), ['private', 'store']);
  let inside = false, late = async () => {}; const gate: Gate = { enter: async () => { if (inside) return null; inside = true; return { lost: () => false, leave: async () => { await late(); inside = false; } }; } };
  let second: unknown; x.t.during = async () => { second ??= await lookNow(x.core, gate, () => {}); };
  late = async () => { await ingest(x.core, x.file(privateTo('bob'))); };
  assert.deepEqual([await lookNow(x.core, gate, () => {}), second], [{ more: true }, { more: false }]);
  late = async () => {}; assert.deepEqual(await lookNow(x.core, gate, () => {}, -1), { more: true }, 'out of time: another turn'); assert.deepEqual(await lookNow(x.core, gate, () => {}), { more: false });
  let at = 0; const call = paced(async () => { at += 1000; return { tokens: 2000 }; }, 10_000, async (ms) => { at += ms; }, () => at); for (let i = 0; i < 5; i++) await call(); assert.equal(at, 49_000, '2,000 tokens every 12 seconds');
});

test('a lost lock stops the job before its next step, and the rest is still waiting', async () => {
  const x = report(3); await ingest(x.core, x.file()); let lost = false, left = 0; x.t.during = async () => { lost = true; };
  const gate: Gate = { enter: async () => ({ lost: () => lost, leave: async () => { left++; } }) };
  assert.deepEqual([await lookNow(x.core, gate, () => {}), x.t.asked, left], [{ more: true }, 1, 1]); assert.equal(waiting(await x.store.listDocs())[0].later!.left, 2, 'the step it was on is saved');
  assert.deepEqual([await lookNow(x.core, gate, () => {}), x.t.asked], [{ more: true }, 1], 'lost from the start: nothing is done');
});

/** The same install after its PDF reader was changed: nothing knows the old one. */
const newer = (core: Core): Core => ({ ...core, components: core.components.map((c) => (c.kind === 'document' ? { ...c, reader: 'reader 2' } : c)) });
test('a file waiting for its figures when the reader changes is read again and keeps its place', async () => {
  const x = report(), { doc } = await ingest(x.core, x.file()), id = doc.doc_id; let n = 0; await lookFurther(x.core, { ...GO, stop: () => n++ >= 2 }); assert.deepEqual([x.t.read, x.t.asked], [1, 1]);
  const core = newer(x.core), since = (await x.store.getDoc(id))!.later!.since; let during: any; x.t.during = async () => { during ??= { doc: await x.store.getDoc(id), found: (await new Library(core, { id: 'ann', groups: [] }).search('section along line', {})).length }; };
  assert.equal((await lookFurther(core, GO)).size, 0);
  assert.deepEqual([during.doc.reader, during.doc.later.since, during.found > 0], ['reader 2', since, true], 'its place is kept, and it can be searched meanwhile');
  const now = (await x.store.getDoc(id))!; assert.deepEqual([now.reader, now.later, now.access.owner, await x.kinds(id), x.t.read, x.t.asked], ['reader 2', undefined, 'ann', Array(3).fill('seismic_section'), 2, 4], 'read once more, and every figure looked at');
  assert.equal((await ingest(core, x.file())).did, 'already there');
});

test('reading again: an outage is waited for, a file that can\'t be read says so, and one deleted meanwhile stays gone', async () => {
  const x = report(), { doc } = await ingest(x.core, x.file()), core = newer(x.core), pdf = core.components.find((c) => c.kind === 'document')!, read = pdf.read, later = async () => (await x.store.getDoc(doc.doc_id))!.later;
  pdf.read = async () => { throw new Error('HTTP 503'); };
  assert.deepEqual([...await lookFurther(core, GO)], [doc.doc_id]); assert.equal((await later())!.tries, 1); assert.equal(waiting(await x.store.listDocs()).length, 1, 'still waiting');
  for (let i = 1; i < TRIES + 1; i++) await lookFurther(core, GO);
  const given = (await x.store.getDoc(doc.doc_id))!; assert.equal(given.later, undefined); assert.match(given.notes.join(), /have not been looked at: it could not be read again\. Import it again/); assert.ok((await x.ann.search('section along line', {})).length, 'its text is still there');
  pdf.read = read; assert.equal((await ingest(core, x.file())).did, 'loaded'); await lookFurther(core, GO); assert.deepEqual(await x.kinds(doc.doc_id), Array(3).fill('seismic_section'), 'and importing it again does work');

  const y = report(), mine = (await ingest(y.core, y.file())).doc.doc_id, next = newer(y.core), its = next.components.find((c) => c.kind === 'document')!, first = its.read;
  its.read = async (b) => { const r = await first(b); await y.ann.forget(mine); return r; }; await lookFurther(next, GO);
  assert.deepEqual([y.store.docs.size, y.store.pictures.size, y.store.readings.size, y.store.originals.size, y.index.rows.size, y.t.asked], [0, 0, 0, 0, 0, 0]);
});
