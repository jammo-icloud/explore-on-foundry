import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calculate, CalcError, evaluate } from '../src/core/calc';

test('sums come out as they do on paper', () => {
  for (const [s, v] of [['250*1.5^2 + 869*1.5', 1866], ['-2^2', -4], ['2^3^2', 512], ['2^-1', 0.5], ['(1+2)*3 - 4/2', 7], ['8 − 3 × 2', 2], ['3²', 9], ['sqrt(16) + max(1, 5, 3)', 9], ['mean(1,2,6)', 3], ['1.5e3/3', 500], ['10-2-3', 5], ['24/4/2', 3]] as Array<[string, number]>) assert.equal(evaluate(s), v, s);
  assert.ok(Math.abs(evaluate('sin(30) + ln(exp(2)) + log10(1000)') - 5.5) < 1e-12);
});
test('steps use what came before, and an equation can be solved', () => {
  assert.deepEqual(calculate(['t = 1.5', 'below = 250*t^2 + 869*t', 'below + 1800']).map((r) => 'result' in r && r.result), [1.5, 1866, 3666]);
  const [s, after] = calculate(['solve 250*t^2 + 869*t = 1866 for t from 0 to 6', 't*1000']) as Array<{ result: number }>; assert.ok(Math.abs(s.result - 1.5) < 1e-9 && Math.abs(after.result - 1500) < 1e-6);
  assert.deepEqual((calculate(['solve x^2 = 4 for x from -5 to 5'])[0] as { results: number[] }).results, [-2, 2]);
});
test('what it can\'t work out is refused, never guessed or run', () => {
  for (const s of ['1/0', 'sqrt(-1)', '2 +', '3 km', '2t', 'x + 1', '(1', '1,000 + 2', 'process.exit(1)', 'constructor', 'toString(1)', '__proto__', '']) assert.throws(() => evaluate(s), CalcError, s);
  assert.throws(() => calculate(['solve x^2 = -1 for x from -5 to 5']), /no x/); assert.throws(() => evaluate('('.repeat(999)), CalcError);
});
