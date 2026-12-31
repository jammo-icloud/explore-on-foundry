// Geophysics pieces for reports: counts come from the whole catalog, set depths are never drawn as measured, and
// what the data can't support is refused with a reason. Every event and log here is made up.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readLas } from '../src/components/well-log/las';
import type { Catalog, Earthquake } from '../src/lib/usgs';
import { sharedDepths } from '../src/lib/depths';
import { around, catalogQuality, depthSection, familyOf, frequency, frequencyFigure, largest, logHeader, logPlot, logQuality, stepOf, timeline, topsColumn, topsTable, type Exhibit } from '../src/report/geophysics';
import { png } from '../src/report/raster';
import { svg } from '../src/report/svg';
import { rngFor } from '../src/lib/rng';

const AS_OF = '2026-12-28T00:00:00.000Z', WELL = { place: 'SWD-X', latitude: 31.7, longitude: -103.9 };
const event = (id: string, magnitude: number | null, days: number, o: Partial<Earthquake> = {}): Earthquake => ({ id, place: '', magnitude, magnitude_type: 'ml', depth_km: 7, latitude: 31.72, longitude: -103.9, occurred_at: new Date(Date.parse(AS_OF) - days * 86_400_000).toISOString(), review_status: 'reviewed', felt_reports: null, alert_level: null, significance: null, tsunami: false, url: null, ...o });
const catalog = (earthquakes: Earthquake[]): Catalog => ({ as_of: AS_OF, earthquakes });
/** Magnitudes drawn from a known b, rounded to tenths, and thinned below `complete` as a real network would. */
function made(n: number, b: number, complete = 0): Earthquake[] {
  const r = rngFor('gr', n, b), out: Earthquake[] = [];
  while (out.length < n) { const m = Math.round((1.45 - Math.log10(1 - r()) / b) * 10) / 10; if (m < complete && r() < (complete - m) * 2) continue; out.push(event(`e${out.length}`, m, 1 + r() * 700, { depth_km: Math.round((4 + r() * 5) * 1e4) / 1e4, latitude: 31.7 + r() * 0.05 })); }
  return out;
}
const words = (e: Exhibit) => JSON.stringify(e);
const drawn = (e: Exhibit) => {
  if (e.kind !== 'figure') return assert.fail(e.kind === 'refused' ? e.why : 'a table');
  const d = e.drawing, s = svg(d, e.alt);
  assert.ok(!/NaN|Infinity|undefined/.test(s)); assert.ok(png(d, 1).length > 500);
  for (const m of d.marks) if (m.kind === 'circle' || m.kind === 'text') assert.ok(m.x >= 0 && m.x <= d.width && m.y >= 0 && m.y <= d.height, JSON.stringify(m));
  for (const m of d.marks) if (m.kind === 'text') { const w = m.text.length * 6, l = m.anchor === 'end' ? m.x - w : m.anchor === 'middle' ? m.x - w / 2 : m.x; assert.ok(l >= -4 && l + w <= d.width + 4, `runs off: ${m.text} ${l} ${w}`); }
  const boxes = d.marks.flatMap((m) => { if (m.kind !== 'text') return []; const w = m.text.length * 5.7, l = m.anchor === 'end' ? m.x - w : m.anchor === 'middle' ? m.x - w / 2 : m.x; return [{ t: m.text, l, r: l + w, y: m.y }]; });
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => assert.ok(a.r <= b.l || b.r <= a.l || Math.abs(a.y - b.y) >= 8, `"${a.t}" over "${b.t}"`)));
  return e;
};

test('the circle takes every catalogued event in it, and says when it reaches past the catalog', () => {
  const s = around(catalog([event('in', 2, 5), event('edge', 2, 9, { latitude: 31.7 + 9 / 111.2 }), event('out', 4, 5, { latitude: 31.8 }), event('nomag', null, 5), event('early', 3, 100)]), WELL);
  assert.deepEqual(s.events.map((e) => e.id), ['early', 'edge', 'in']); assert.equal(s.left_out, 1); assert.equal(s.covered, true);
  const off = around(catalog([event('in', 2, 5, { latitude: 29.02 })]), { ...WELL, latitude: 29.02 });
  assert.equal(off.covered, false); assert.match(words(timeline(off, [1])), /outside the saved catalog/);
});

test('a depth much of the catalog shares is not a measurement; an ordinary repeat is', () => {
  const es = [...made(400, 1), ...Array.from({ length: 60 }, (_, i) => event(`s${i}`, 2, i + 1, { depth_km: 6.0999 })), ...Array.from({ length: 10 }, (_, i) => event(`r${i}`, 2, i + 1, { depth_km: 7.1 })), event('d', 2, 3, { depth_km: 5 }), event('none', 2, 3, { depth_km: null })];
  assert.deepEqual(sharedDepths(es), [5, 6.0999]);
  const s = { ...around(catalog(es), WELL), ground_m: null }, f = drawn(depthSection(s, { top_ft: 4800, bottom_ft: 5850, name: 'SWD-X', cites: [2] }, [1]));
  assert.deepEqual(f.cites, [1, 2]); assert.match(words(f), /Not drawn: 62 events with no measured depth/); assert.match(f.method, /exactly 5 or 6\.0999 km/); assert.match(f.uncertainty, /start from different levels/);
  assert.equal(f.drawing.marks.filter((m) => m.kind === 'circle' && m.fill === '#f47230').length, 410);
  assert.match(words(catalogQuality(s, [1])), /61 of 472/);
});

test('distance and depth share one scale, and the interval is where its feet put it', () => {
  const f = drawn(depthSection({ ...around(catalog([event('a', 2, 5, { depth_km: 3 }), event('b', 2, 5, { depth_km: 8.2 })]), WELL), ground_m: null }, { top_ft: 3280.84, bottom_ft: 6561.68, name: 'x', cites: [] }, [1])), at = (s: string) => f.drawing.marks.filter((m) => m.kind === 'text' && m.text === s) as Array<{ x: number; y: number; anchor?: string }>;
  const down = (at('4')[0].y - at('2')[0].y) / 2, across = (at('4')[1].x - at('2')[1].x) / 2; assert.ok(Math.abs(down - across) < 1e-6, `${down} ${across}`);
  const band = f.drawing.marks.find((m) => m.kind === 'rect') as { y: number; h: number }; assert.ok(Math.abs(band.h - down) < 0.01); assert.ok(Math.abs(band.y - 48 - down) < 0.01);
});

test('with a known ground height, the interval and the events are drawn from the same level', () => {
  const s = around(catalog([event('a', 2, 5, { depth_km: 3 }), event('b', 2, 5, { depth_km: 8.2 })]), WELL), f = drawn(depthSection({ ...s, ground_m: 1000 }, { top_ft: 3280.84, bottom_ft: 6561.68, name: 'x', cites: [] }, [1]));
  const y = (t: string) => (f.drawing.marks.find((m) => m.kind === 'text' && m.text === t) as { y: number }).y - 3, band = f.drawing.marks.find((m) => m.kind === 'rect') as { y: number; h: number };
  assert.ok(Math.abs(band.y - y('0')) < 0.01, 'ground is 1 km up, so an interval from 1 km down starts at sea level'); assert.match(f.uncertainty, /1,000 m/);
});

test('b comes back from magnitudes made with a known b, and completeness above where they thin out', () => {
  for (const b of [0.8, 1, 1.3]) { const f = frequency(around(catalog(made(3000, b)), WELL)); assert.ok(typeof f !== 'string' && Math.abs(f.b - b) < 3 * f.sigma + 0.02, `${b}: ${JSON.stringify(f).slice(0, 90)}`); }
  const thin = frequency(around(catalog(made(4000, 1, 2)), WELL)); assert.ok(typeof thin !== 'string' && thin.mc >= 1.9 && Math.abs(thin.b - 1) < 0.12, JSON.stringify(thin).slice(0, 90));
  const f = drawn(frequencyFigure(around(catalog(made(3000, 1)), WELL), [1])); assert.match(f.caption, /doesn't show what caused/); assert.match(f.method, /cut off \(M1\.5\)/);
});

test('too few events, mixed types or none: no b-value, and the reason', () => {
  const few = frequencyFigure(around(catalog(made(150, 1)), WELL), [1]); assert.ok(few.kind === 'refused' && /at least 200/.test(few.why));
  const mixed = made(300, 1).map((e, i) => ({ ...e, magnitude_type: i % 2 ? 'ml' : 'mwr' })); assert.equal(typeof frequency(around(catalog(mixed), WELL)), 'string');
  for (const e of [timeline, frequencyFigure, largest].map((f) => f(around(catalog([]), WELL), [1]))) assert.ok(e.kind === 'refused' && /doesn't mean there were none/.test(e.why));
  assert.equal(catalogQuality(around(catalog([]), WELL), [1]).rows.length, 3);
});

test('injection sits on its own axis, and synthetic injection says so in the picture', () => {
  const s = around(catalog(made(900, 1)), WELL), series = { id: 'x', entity_id: 'x', variable: 'injection_volume', unit: 'bbl/month', points: [{ t: '2026-10-01', v: 9000 }, { t: '2026-11-01', v: 0 }, { t: '2026-12-01', v: 300_000 }] };
  const f = drawn(timeline(s, [1], { series, synthetic: true, name: 'SWD-X', cites: [2] })), rects = f.drawing.marks.filter((m) => m.kind === 'rect');
  assert.equal(rects.length, 2); assert.ok(f.drawing.marks.some((m) => m.kind === 'text' && /SYNTHETIC/.test(m.text))); assert.match(f.caption, /can't be compared/);
  assert.match(drawn(timeline(s, [1], { series, synthetic: false, name: 'SWD-X', cites: [2] })).caption, /doesn't show cause/);
  const line = f.drawing.marks.find((m) => m.kind === 'poly') as { points: Array<[number, number]> }; assert.ok(line.points.every((p, i) => !i || p[1] <= line.points[i - 1][1] && p[0] >= line.points[i - 1][0]));
});

const las = (rows: string, head = '') => readLas(Buffer.from(`~Version\nVERS . 2.0 :\nWRAP . NO :\n~Well\nSTRT .m 100 :\nSTOP .m 104 :\nSTEP .m 1 :\nNULL . -999.25 :\n${head}~Curve\nDEPT .m : Measured Depth\nGR .gAPI : Gamma Ray\nILD .ohm.m : Deep resistivity\nQQ .v/v : Mystery\n~A\n${rows}`));
const ROWS = '100 50 1 0.1\n101 -999.25 10 0.1\n102 400 -9999 0.1\n103 -5 100 0.1\n104 75 1000 0.1\n';

test('a log table finds gaps, leftover missing-value numbers and impossible readings', () => {
  const r = las(ROWS), t = logQuality(r, 'X', [1]), by = Object.fromEntries(t.rows.map((x) => [x[0], x]));
  assert.equal(by.GR[4], '1 (20%)'); assert.match(by.GR[6], /1 reading not possible for gamma ray/);
  assert.match(by.ILD[6], /1 reading looks/); assert.match(by.QQ[6], /never changes; name and unit not recognised/);
  const h = words(logHeader(r, 'X', [1])); assert.match(h, /as the header says/); assert.match(h, /Not stated/); assert.match(h, /no TVD curve/);
  assert.match(words(logHeader(las('100 1 1 1\n101 1 1 1\n103.5 1 1 1\n105 1 1 1\n'), 'X', [1])), /irregular/);
  assert.deepEqual(stepOf([100, 100.5, 101, 102, 102.5]), { step: 0.5, odd: 1, backwards: 0 });
  assert.equal(familyOf('GR', 'gAPI')?.right, 150); assert.equal(familyOf('GR', 'counts'), null); assert.equal(familyOf('DT', 'us/m'), null);
});

test('curves keep a true depth scale, break at gaps, and count what ran off', () => {
  const rows = Array.from({ length: 401 }, (_, i) => `${100 + i / 2} ${i === 200 ? -999.25 : i === 300 ? 900 : 60} ${i % 2 ? 0.5 : 200} 0.${10 + (i % 9)}`).join('\n');
  const f = drawn(logPlot(las(rows), 'X', [1], { curves: ['GR', 'ILD', 'QQ'], tops: [{ name: 'Upper', depth: 150 }, { name: 'Lower', depth: 151 }], interval: { top: 200, bottom: 260, name: 'Interval' } }));
  assert.match(f.caption, /1:2,000 .*QQ runs from lowest.*1 reading of GR/);
  const y = (s: string) => (f.drawing.marks.find((m) => m.kind === 'text' && m.text === s) as { y: number }).y, pt = (y('200') - y('150')) / 50; assert.ok(Math.abs(pt * 2000 * 25.4 / 72 - 1000) < 1, `${pt}`);
  assert.ok(f.drawing.marks.filter((m) => m.kind === 'poly').length >= 5, 'gamma ray is in three pieces');
  assert.equal(logPlot(las(ROWS), 'X', [1], { curves: ['NOPE'] }).kind, 'refused');
});

test('tops: thickness, one starting point, and only what the log can name', () => {
  const tops = [['Chester', 13611, -10287], ['Woodford', 13759, -10435], ['Devonian', 13869, -10545]].map(([name, md_ft, subsea_ft]) => ({ name: name as string, md_ft: md_ft as number, subsea_ft: subsea_ft as number }));
  const t = topsTable(tops, 'SWD-034', [1], { top_ft: 13900, bottom_ft: 15150 }); assert.ok(t.kind === 'table');
  assert.match(t.caption, /31 ft below the top of the Devonian\. The Woodford above it is 110 ft thick.*can't be named/); assert.match(t.method, /3,324 ft for every top/);
  const c = drawn(topsColumn(tops, 'SWD-034', [1], { top_ft: 13900, bottom_ft: 15150 })), at = c.drawing.marks.flatMap((m) => (m.kind === 'text' && m.x > 200 ? [m.y] : [])); assert.equal(at.length, 5); assert.ok(at.every((y, i) => !i || y - at[i - 1] >= 11.9));
  const bad = topsTable([...tops, { name: 'Odd', md_ft: 14000, subsea_ft: -9000 }], 'x', [1]); assert.ok(bad.kind === 'table' && /weren't all measured from one point/.test(bad.method));
  assert.equal(topsTable([], 'x', [1]).kind, 'refused');
});
