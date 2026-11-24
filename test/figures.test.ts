import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AnalyzeResult } from '../src/lib/documents';
import { PNG } from 'pngjs';
import { applyDescription, confirmedBy, describeMessages, documentTops, figureCandidates, figurePassages, formationAt, parseDescription, signSubsea } from '../src/lib/figures';
import { shrinkPng } from '../src/lib/png';

// Readings in Document Intelligence's prebuilt-layout shape. Invented, except the log's tops,
// which are page 46 of SWD-034's permit file (docs/plan-figures-and-well-logs.md).
const poly = (x0: number, y0: number, x1: number, y1: number) => [x0, y0, x1, y0, x1, y1, x0, y1];
const ln = (content: string, x0: number, y: number, x1 = x0 + 3) => ({ content, polygon: poly(x0, y, x1, y + 0.2) });

const permit: AnalyzeResult = {
  content: '…',
  pages: [
    { pageNumber: 1, width: 8.5, height: 11, unit: 'inch', lines: [
      ln('PERMIT TO DISPOSE OF OIL AND GAS WASTE BY INJECTION', 1, 0.5, 7),
      ln('Area of review map', 2, 6.2),
      ln('1/2 mile radius', 3, 5),
      ln(':selected: Commercial', 1.2, 9),
      ln(':unselected: Non-commercial', 4.2, 9),
    ], selectionMarks: [
      { state: 'selected', polygon: poly(1, 9, 1.15, 9.15) },
      { state: 'unselected', polygon: poly(4, 9, 4.15, 9.15) },
      { state: 'selected', polygon: poly(7.9, 2, 8.05, 2.15) },  // no label beside it: dropped
    ] },
  ],
  paragraphs: [{ content: 'The operator is authorized to inject into the Devonian. '.repeat(20), boundingRegions: [{ pageNumber: 1, polygon: poly(1, 1, 7, 3) }] }],
  figures: [
    { id: '1.1', boundingRegions: [{ pageNumber: 1, polygon: poly(2, 3.5, 6.5, 6.5) }], caption: { content: 'Area of review map' } },
  ],
};

// A scanned log strip: oversized, short scattered lines, no paragraphs, and no reader figure.
const tops = [['Chester', '13611', '-10287'], ['Mississippian Lower', '13668', '-10344'], ['Woodford', '13759', '-10435'], ['Devonian', '13869', '-10545']];
const logPage: AnalyzeResult = {
  content: '…',
  pages: [
    { pageNumber: 1, width: 8.5, height: 11, unit: 'inch', lines: [ln('Cover letter', 1, 1)] },
    { pageNumber: 2, width: 23.5, height: 39.1, unit: 'inch', lines: [
      ...['13500', '13600', '13700', '13800', '13900'].map((d, i) => ln(d, 5, 5 + i * 7, 6)),
      ...tops.flatMap(([name, md, ss], i) => [ln(name, 12, 8 + i * 6, 14), ln(md, 12, 8.3 + i * 6, 13), ln(ss, 12, 8.6 + i * 6, 13)]),
    ] },
  ],
  paragraphs: [{ content: 'Dear Sir, please find enclosed the application and its attachments for review.', boundingRegions: [{ pageNumber: 1, polygon: poly(1, 1, 7, 2) }] }],
};

test('figures: the reader\'s own, with caption and the text inside the box', () => {
  const figs = figureCandidates(permit);
  assert.equal(figs.length, 1);
  const [f] = figs;
  assert.equal(f.id, '1.1');
  assert.equal(f.found_by, 'reader');
  assert.equal(f.caption, 'Area of review map');
  assert.equal(f.kind, 'unclassified');
  assert.deepEqual(f.box, { page: 1, x0: 2, y0: 3.5, x1: 6.5, y1: 6.5 });
  assert.match(f.text, /1\/2 mile radius/);
  assert.doesNotMatch(f.text, /PERMIT TO DISPOSE/); // outside the box
});

test('figures: a scanned log page the reader missed is found by the fallback; a letter is not', () => {
  const figs = figureCandidates(logPage);
  assert.deepEqual(figs.map((f) => [f.id, f.found_by]), [['p2', 'page_fallback']]);
  assert.match(figs[0].text, /Woodford\n13759/);
  assert.equal(figs[0].image, null);
});

test('figures: a page the reader already covers with a figure is not added again', () => {
  const covered: AnalyzeResult = { ...logPage, figures: [{ id: '2.1', boundingRegions: [{ pageNumber: 2, polygon: poly(0.5, 0.5, 23, 38.5) }] }] };
  assert.deepEqual(figureCandidates(covered).map((f) => f.id), ['2.1']);
});

test('a big crop is shrunk to 2048 px on the long side by averaging; a small one is left alone', () => {
  const big = new PNG({ width: 4100, height: 300 });
  for (let i = 0; i < big.data.length; i += 4) { const x = (i / 4) % 4100; big.data[i] = x % 2 ? 255 : 0; big.data[i + 1] = 0; big.data[i + 2] = 0; big.data[i + 3] = 255; }
  const out = PNG.sync.read(shrinkPng(PNG.sync.write(big)));
  assert.deepEqual([out.width, out.height], [1366, 100]); // factor 3
  assert.ok(Math.abs(out.data[0] - 85) <= 1);            // 0, 255, 0 averaged
  const small = PNG.sync.write(new PNG({ width: 50, height: 50 }));
  assert.equal(shrinkPng(small), small);
});

test('the model\'s answer is checked for shape; nothing malformed is repaired by guessing', () => {
  const d = parseDescription('```json\n{"kind":"well_log","description":"A log strip.","labels":[{"name":"Scale","value":"0-150"},{"name":""}],"tops":[{"name":"Woodford","md_ft":"13,759","subsea_ft":-10435},{"name":"Chester","md_ft":"about 13600"},{"name":"Devonian","md_ft":13869,"subsea_ft":null}]}\n```');
  assert.equal(d.kind, 'well_log');
  assert.deepEqual(d.labels, [{ name: 'Scale', value: '0-150' }]);
  assert.deepEqual(d.tops, [{ name: 'Woodford', md_ft: 13759, subsea_ft: -10435 }, { name: 'Devonian', md_ft: 13869, subsea_ft: null }]);
  assert.equal(parseDescription('not json').kind, 'other');
  assert.equal(parseDescription('{"kind":"poster"}').kind, 'other');
  assert.deepEqual(parseDescription('{"kind":"map","tops":[{"name":"X","md_ft":1}]}').tops, []); // tops only from logs
});

test('a value is confirmed only when the reader\'s text inside the figure has it', () => {
  const text = 'Woodford\n13,759\n-10435\nGR 0 - 150';
  assert.equal(confirmedBy(13759, text), true);
  assert.equal(confirmedBy('-10,435 ft', text), true);
  assert.equal(confirmedBy('0-150', text), true);
  assert.equal(confirmedBy(13760, text), false);
  assert.equal(confirmedBy('Woodford', text), true);
  assert.equal(confirmedBy('Hunton', text), false);
});

test('a described log gives a search passage, tops with their check, and the formation the interval starts in', () => {
  const [f] = figureCandidates(logPage);
  const answer = JSON.stringify({
    kind: 'well_log', description: 'A four-track log strip from 13,500 to 13,900 ft with formation tops marked.',
    labels: [{ name: 'Depth range', value: '13500 to 13900' }],
    tops: [...tops.map(([name, md, ss]) => ({ name, md_ft: Number(md), subsea_ft: Number(ss) })), { name: 'Hunton', md_ft: 13950, subsea_ft: null }],
  });
  const d = applyDescription(f, parseDescription(answer), { model: 'gpt-5.4-mini', at: '2026-11-20T00:00:00Z', with_image: false });
  assert.deepEqual(d.tops!.map((t) => [t.name, t.confirmed]), [['Chester', true], ['Mississippian Lower', true], ['Woodford', true], ['Devonian', true], ['Hunton', false]]);

  const meta = { doc_id: 'abc123', well_id: 'SWD-034', form: 'W-14' as const, source_name: '5-56951_56947.pdf' };
  const [p] = figurePassages([d], meta);
  assert.equal(p.id, 'abc123-p2-f1');
  assert.equal(p.kind, 'figure');
  assert.deepEqual(p.box, f.box);
  assert.match(p.text, /^Well log on page 2\./);
  assert.match(p.text, /Woodford 13,759 ft MD \(-10,435 ft subsea\);/);
  assert.match(p.text, /Hunton 13,950 ft MD \(unconfirmed\)/);

  const t = documentTops([d], meta);
  assert.equal(t.length, 5);
  assert.deepEqual(t[2], { entity_id: 'SWD-034', name: 'Woodford', md_ft: 13759, subsea_ft: -10435, source: { doc_id: 'abc123', page: 2, box: f.box, figure_id: 'p2', method: 'vision', confirmed: true } });
  // The permitted interval starts at 13,900 ft: in the Devonian, below the Woodford seal.
  assert.deepEqual(formationAt(t.slice(0, 4), 13900), { formation: 'Devonian', top_ft: 13869, base_ft: null, confirmed: true });
  assert.deepEqual(formationAt(t, 13800), { formation: 'Woodford', top_ft: 13759, base_ft: 13869, confirmed: true });
  assert.equal(formationAt(t, 13000), null);
});

test('stamps and unclassified figures make no passage; the prompt carries the text and, when there is one, the image', () => {
  const [f] = figureCandidates(permit);
  const stamp = { ...f, kind: 'signature_stamp' as const, description: 'A notary stamp.' };
  assert.deepEqual(figurePassages([f, stamp], { doc_id: 'd', well_id: null, form: 'W-14', source_name: 'x.pdf' }), []);
  const withImage = describeMessages(f, 'data:image/png;base64,AAAA');
  const parts = withImage[1].content as Array<{ type: string }>;
  assert.deepEqual(parts.map((x) => x.type), ['text', 'image_url']);
  assert.equal((describeMessages(f, null)[1].content as unknown[]).length, 1);
});

test('subsea depths printed without a sign get one: the elevation must come out the same for every top', () => {
  const unsigned = [{ md_ft: 13611, subsea_ft: 10287 }, { md_ft: 13759, subsea_ft: 10435 }, { md_ft: 13869, subsea_ft: 10545 }];
  assert.deepEqual(signSubsea(unsigned).map((t) => t.subsea_ft), [-10287, -10435, -10545]); // KB 3,324 ft
  const signed = [{ md_ft: 13611, subsea_ft: -10287 }, { md_ft: 13759, subsea_ft: -10435 }];
  assert.deepEqual(signSubsea(signed), signed);
  const aboveSea = [{ md_ft: 1000, subsea_ft: 2324 }, { md_ft: 1500, subsea_ft: 1824 }]; // shallow, above sea level
  assert.deepEqual(signSubsea(aboveSea), aboveSea);
  assert.deepEqual(signSubsea([{ md_ft: 13611, subsea_ft: 10287 }]), [{ md_ft: 13611, subsea_ft: 10287 }]); // one top: can't tell
});
