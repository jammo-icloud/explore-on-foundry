import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AnalyzeResult, embeddingText, extractFacts, identifyForm, identifyWell, mentionedWells, toPassages } from '../src/lib/documents';

// A small reading in Document Intelligence's prebuilt-layout shape, modelled on a W-14 permit.
// Invented text; the numbers match SWD-034's RRC permit fields so verification can be tested.
const wells = [
  { well_id: 'SWD-034', api_no: '10932395', uic_no: '000103236' },
  { well_id: 'SWD-031', api_no: '38932614', uic_no: '000101625' },
];
const truth = { w14_number: '13285', w14_date: '2014-12-23', max_liquid_pressure_psi: 6000, permitted_bbl_per_day: 50000, top_injection_zone_ft: 13900, bottom_injection_zone_ft: 15150 };
const poly = (x0: number, y0: number, x1: number, y1: number) => [x0, y0, x1, y0, x1, y1, x0, y1];
const line = (content: string, y: number) => ({ content, polygon: poly(1, y, 7, y + 0.2) });
const para = (content: string, page: number, y: number, role?: string, offset = 0) => ({ content, role, boundingRegions: [{ pageNumber: page, polygon: poly(1, y, 7, y + 0.4) }], spans: [{ offset, length: content.length }] });

const reading: AnalyzeResult = {
  content: '…',
  pages: [
    { pageNumber: 1, width: 8.5, height: 11, unit: 'inch', lines: [
      line('RAILROAD COMMISSION OF TEXAS', 0.5),
      line('PERMIT TO DISPOSE OF OIL AND GAS WASTE BY INJECTION (Form W-14)', 1.0),
      line('Permit No. 13285', 1.5),
      line('API No. 42-109-32395', 1.8),
      line('Date of permit: 12/23/2014', 2.1),
      line('Injection interval: 13,900 ft to 15,150 ft', 2.6),
      line('Maximum surface injection pressure: 6,000 psig', 2.9),
      line('Maximum daily injection volume: 50,000 bbl', 3.2),
    ] },
    { pageNumber: 2, width: 8.5, height: 11, unit: 'inch', lines: [line('Special conditions apply to this permit.', 1.0)] },
  ],
  paragraphs: [
    para('RAILROAD COMMISSION OF TEXAS', 1, 0.3, 'pageHeader', 0),
    para('PERMIT TO DISPOSE OF OIL AND GAS WASTE BY INJECTION', 1, 0.9, 'title', 40),
    para('1. Permit terms', 1, 1.4, 'sectionHeading', 100),
    para('The operator is authorized to inject salt water into the Devonian formation through the interval stated below, subject to the conditions of this permit.', 1, 2.0, undefined, 120),
    para('Injection interval: 13,900 ft to 15,150 ft. Maximum surface injection pressure: 6,000 psig.', 1, 2.6, undefined, 300),
    para('1.1 Monitoring', 1, 4.0, 'sectionHeading', 420),
    para('Report monthly volumes and pressures on Form H-10.', 1, 4.5, undefined, 450),
    para('Page 1 of 2', 1, 10.5, 'pageNumber', 520),
    para('Special conditions apply to this permit, including seismic monitoring.', 2, 1.0, undefined, 600),
    para('Well | Volume', 2, 3.0, undefined, 700), // inside the table below: skipped as text
  ],
  tables: [{ rowCount: 2, columnCount: 2, cells: [{ rowIndex: 0, columnIndex: 0, content: 'Well' }, { rowIndex: 0, columnIndex: 1, content: 'Volume' }, { rowIndex: 1, columnIndex: 0, content: 'SWD-1' }, { rowIndex: 1, columnIndex: 1, content: '50,000 bbl/day' }], boundingRegions: [{ pageNumber: 2, polygon: poly(1, 3, 7, 4) }], spans: [{ offset: 700, length: 40 }] }],
};
const allText = reading.pages.flatMap((p) => p.lines!.map((l) => l.content)).join('\n');

test('the well and the form are identified from the content', () => {
  assert.equal(identifyWell(allText, wells)?.well_id, 'SWD-034');
  assert.equal(identifyWell('Call 555-389-32614x or permit 38932614', wells)?.well_id, 'SWD-031');
  assert.equal(identifyWell('UIC No. 103236', wells)?.well_id, 'SWD-034');
  assert.equal(identifyWell('Phone 512-463-6838; nothing else', wells), null);
  // A regional document names many wells and is about none; each passage still knows the wells it names.
  const table = 'SWD list: 10932395 | 38932614 | 10932395';
  assert.equal(identifyWell(table, wells, 'seismicity'), null);
  assert.equal(identifyWell(table, [...wells, { well_id: 'SWD-001', api_no: '47530287', uic_no: '000010561' }].concat([]), 'unknown')?.well_id, 'SWD-034');
  assert.deepEqual(mentionedWells(table, wells).map((m) => m.well.well_id), ['SWD-034', 'SWD-031']);
  assert.equal(identifyForm(allText), 'W-14');
  // SWD-067's permit 14721: its conditions name the H-5, and it was once taken for one.
  assert.equal(identifyForm('PERMIT TO DISPOSE OF NON-HAZARDOUS OIL AND GAS WASTE BY INJECTION INTO A POROUS FORMATION NOT PRODUCTIVE OF OIL AND GAS ... based on the application (Form W-14) ... a mechanical integrity pressure test must be performed and reported on Form H-5'), 'W-14');
  assert.equal(identifyForm('Form H-5 Disposal/Injection Well Pressure Test Report'), 'H-5');
  assert.equal(identifyForm('Northern Culberson-Reeves Seismic Response Area operator-led response plan'), 'seismicity');
  assert.equal(identifyForm('Form W-2 Oil Well Potential Test, Completion or Recompletion Report'), 'well-record');
  assert.equal(identifyForm('A letter'), 'unknown');
});

test('passages: headers dropped, sections nested, page and heading boundaries kept, tables apart', () => {
  const ps = toPassages(reading, { doc_id: 'abc', well_id: 'SWD-034', form: 'W-14', source_name: 'w14.pdf' });
  const texts = ps.map((p) => p.text).join('\n');
  assert.ok(!/RAILROAD COMMISSION/.test(texts), 'page header dropped');
  assert.ok(!/Page 1 of 2/.test(texts), 'page number dropped');
  const terms = ps.find((p) => p.text.startsWith('The operator'))!;
  assert.equal(terms.section, 'PERMIT TO DISPOSE OF OIL AND GAS WASTE BY INJECTION > 1. Permit terms');
  assert.ok(terms.text.includes('6,000 psig'), 'paragraphs under one heading group together');
  const mon = ps.find((p) => p.text.includes('Form H-10'))!;
  assert.equal(mon.section, 'PERMIT TO DISPOSE OF OIL AND GAS WASTE BY INJECTION > 1. Permit terms > 1.1 Monitoring');
  assert.notEqual(mon.id, terms.id, 'a heading starts a new passage');
  const p2 = ps.filter((p) => p.page === 2);
  assert.deepEqual(p2.map((p) => p.kind).sort(), ['table', 'text']);
  assert.ok(!p2.find((p) => p.kind === 'text')!.text.includes('Well | Volume'), 'table text is not repeated as prose');
  for (const p of ps) { assert.ok(p.box.x1 > p.box.x0 && p.box.y1 > p.box.y0); assert.match(p.id, /^[A-Za-z0-9_\-=]+$/); }
  for (const p of ps) assert.deepEqual(p.wells, ['SWD-034']);
  assert.match(embeddingText(terms), /^SWD-034\. W-14\. w14\.pdf\. PERMIT TO DISPOSE .* > 1\. Permit terms\. The operator/);
});

test('long blocks split near 900 characters', () => {
  const long = Array.from({ length: 30 }, (_, i) => `Sentence ${i} about the disposal well and its permitted injection interval.`).join(' ');
  const r: AnalyzeResult = { content: '', pages: [{ pageNumber: 1, width: 8.5, height: 11, unit: 'inch' }], paragraphs: [para(long, 1, 1)] };
  const ps = toPassages(r, { doc_id: 'x', well_id: null, form: 'unknown', source_name: 'x.pdf' });
  assert.ok(ps.length >= 2);
  for (const p of ps) assert.ok(p.text.length <= 1400, String(p.text.length));
});

test('facts are read with their line, and checked against the regulator', () => {
  const facts = extractFacts(reading, 'W-14', truth);
  const f = Object.fromEntries(facts.map((x) => [x.name, x]));
  assert.equal(f.permit_number.value, '13285'); assert.equal(f.permit_number.status, 'verified');
  assert.equal(f.max_pressure_psi.value, 6000); assert.equal(f.max_pressure_psi.status, 'verified');
  assert.equal(f.injection_top_ft.value, 13900); assert.equal(f.injection_bottom_ft.value, 15150);
  assert.equal(f.max_bbl_per_day.value, 50000); assert.equal(f.max_bbl_per_day.status, 'verified');
  assert.equal(f.permit_date.value, '2014-12-23'); assert.equal(f.permit_date.status, 'verified');
  assert.equal(f.max_pressure_psi.box.page, 1);
  assert.match(f.max_pressure_psi.quote, /6,000 psig/);
  // A different regulator value is a mismatch, not silently corrected; no regulator value is unverified.
  const off = extractFacts(reading, 'W-14', { ...truth, max_liquid_pressure_psi: 5500, w14_number: null });
  assert.equal(off.find((x) => x.name === 'max_pressure_psi')!.status, 'mismatch');
  assert.equal(off.find((x) => x.name === 'max_pressure_psi')!.regulator, 5500);
  assert.equal(off.find((x) => x.name === 'permit_number')!.status, 'unverified');
});

// SWD-034's real file holds three versions of its permit. The newest (December 2014) comes first,
// with its parameters in a table; an amendment comment names the old volume it replaces; the 2011
// original, last, has its own table with the old volume. Invented text, real numbers.
const cell = (rowIndex: number, columnIndex: number, content: string, page: number, y: number) => ({ rowIndex, columnIndex, content, boundingRegions: [{ pageNumber: page, polygon: poly(1 + columnIndex * 3, y, 4 + columnIndex * 3, y + 0.3) }] });
const versions: AnalyzeResult = {
  content: '…',
  pages: [
    { pageNumber: 1, width: 8.5, height: 11, unit: 'inch', lines: [line('PERMIT TO DISPOSE OF OIL AND GAS WASTE BY INJECTION', 1.0), line('Permit No. 13285', 1.5)] },
    { pageNumber: 2, width: 8.5, height: 11, unit: 'inch', lines: [line('Date of permit: 12/23/2014', 1.0)] },
    { pageNumber: 3, width: 8.5, height: 11, unit: 'inch', lines: [line('Amends maximum daily injection volume for liquid from 25000 bbl/day', 1.0), line('Date issued: 06/10/2014', 2.0)] },
    { pageNumber: 4, width: 8.5, height: 11, unit: 'inch', lines: [line('Date of permit: 03/01/2011', 1.0), line('Maximum daily injection volume: 25,000 bbl', 2.0)] },
  ],
  tables: [
    { rowCount: 2, columnCount: 3, boundingRegions: [{ pageNumber: 1, polygon: poly(1, 3, 10, 4) }], cells: [
      cell(0, 0, 'Injection Interval (ft)', 1, 3), cell(0, 1, 'Maximum Surface Injection Pressure (psig)', 1, 3), cell(0, 2, 'Maximum Daily Injection Volume (bbl/day)', 1, 3),
      cell(1, 0, '13,900 - 15,150', 1, 3.5), cell(1, 1, '6,000', 1, 3.5), cell(1, 2, '50,000', 1, 3.5)] },
    { rowCount: 2, columnCount: 2, boundingRegions: [{ pageNumber: 4, polygon: poly(1, 3, 7, 5) }], cells: [
      cell(0, 0, 'Maximum daily injection volume', 4, 3), cell(0, 1, '25,000', 4, 3),
      cell(1, 0, 'Maximum surface injection pressure', 4, 4), cell(1, 1, '6,000 psig', 4, 4)] },
  ],
};

test('facts: the newest permit version, from its parameter table, not an amendment\'s old value', () => {
  const f = Object.fromEntries(extractFacts(versions, 'W-14', truth).map((x) => [x.name, x]));
  assert.equal(f.max_bbl_per_day.value, 50000); assert.equal(f.max_bbl_per_day.status, 'verified');
  assert.equal(f.max_bbl_per_day.box.page, 1);
  assert.match(f.max_bbl_per_day.quote, /Maximum Daily Injection Volume \(bbl\/day\): 50,000/);
  assert.equal(f.max_pressure_psi.value, 6000); assert.equal(f.max_pressure_psi.status, 'verified');
  assert.equal(f.injection_top_ft.value, 13900); assert.equal(f.injection_bottom_ft.value, 15150);
  assert.equal(f.permit_date.value, '2014-12-23'); assert.equal(f.permit_date.status, 'verified');
  assert.equal(f.permit_number.status, 'verified');
  // Without the tables, the amendment's "from 25000" is still not taken; the newest text value is.
  const text = extractFacts({ ...versions, tables: [] }, 'W-14', truth).find((x) => x.name === 'max_bbl_per_day')!;
  assert.equal(text.box.page, 4); assert.equal(text.value, 25000); assert.equal(text.status, 'mismatch');
});

test('a placeholder API number identifies no well; such a well is still found by its UIC number', () => {
  const withPlaceholder = [...wells, { well_id: 'SWD-300', api_no: '10900000', uic_no: '000998877' }];
  assert.deepEqual(mentionedWells('API No. 42-109-00000; API No. 42-109-32395', withPlaceholder).map((m) => m.well.well_id), ['SWD-034']);
  assert.equal(identifyWell('UIC 998877', withPlaceholder)?.well_id, 'SWD-300');
});

test('facts: RRC\'s permit table, with its labels in a header row and the values below', () => {
  const poly = (x0: number, y0: number, x1: number, y1: number) => [x0, y0, x1, y0, x1, y1, x0, y1];
  const head = ['Well No.', 'API No.', 'UIC Number', 'Top Interval (feet)', 'Bottom Interval (feet)', 'Maximum Liquid Daily Injection Volume (BBL/day)', 'Maximum Gas Daily Injection Volume (MCF/day)', 'Maximum Surface Injection Pressure for Liquid (PSIG)'];
  const row = ['1SW', '10932395', '000103236', '13900', '15150', '50000', '', '6000'];
  const cell = (content: string, r: number, c: number) => ({ rowIndex: r, columnIndex: c, content, boundingRegions: [{ pageNumber: 1, polygon: poly(c, 2 + r, c + 1, 2.5 + r) }] });
  const r: AnalyzeResult = {
    content: '…',
    pages: [{ pageNumber: 1, width: 11, height: 8.5, unit: 'inch', lines: [] }],
    tables: [{ rowCount: 2, columnCount: head.length, cells: [...head.map((h, c) => cell(h, 0, c)), ...row.map((v, c) => cell(v, 1, c))], boundingRegions: [{ pageNumber: 1, polygon: poly(0, 2, 9, 4) }] }],
  };
  const f = Object.fromEntries(extractFacts(r, 'W-14', truth).map((x) => [x.name, [x.value, x.status]]));
  assert.deepEqual(f.injection_top_ft, [13900, 'verified']);
  assert.deepEqual(f.injection_bottom_ft, [15150, 'verified']);
  assert.deepEqual(f.max_bbl_per_day, [50000, 'verified']);   // not the gas column
  assert.deepEqual(f.max_pressure_psi, [6000, 'verified']);
});
