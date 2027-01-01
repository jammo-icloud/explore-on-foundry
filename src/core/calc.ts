/** Arithmetic for the agent, so that no number in an answer was worked out in a model's head. Reads a small language of its own: nothing is ever run as code. Pure. */
export class CalcError extends Error {}
const FUNCTIONS: Record<string, [number, (...a: number[]) => number]> = { sqrt: [1, Math.sqrt], exp: [1, Math.exp], ln: [1, Math.log], log10: [1, Math.log10], abs: [1, Math.abs], sin: [1, (d) => Math.sin((d * Math.PI) / 180)], cos: [1, (d) => Math.cos((d * Math.PI) / 180)], tan: [1, (d) => Math.tan((d * Math.PI) / 180)], min: [Infinity, Math.min], max: [Infinity, Math.max], mean: [Infinity, (...a) => a.reduce((s, x) => s + x, 0) / a.length] };

export function evaluate(text: string, names: Record<string, number> = {}): number {
  const t = text.replace(/[−–]/g, '-').replace(/[×·]/g, '*').replace(/÷/g, '/').replace(/²/g, '^2').replace(/³/g, '^3').replace(/\*\*/g, '^').match(/\d+(?:\.\d+)?(?:e[+-]?\d+)?|\.\d+|[a-z_]\w*|\S/gi) ?? []; let i = 0, depth = 0;
  const need = (c: string) => { if (t[i++] !== c) throw new CalcError(`"${text}": expected "${c}"${t[i - 1] ? ` but found "${t[i - 1]}"` : ' at the end'}`); };
  const sum = (): number => { if (++depth > 50) throw new CalcError('too deeply nested'); let v = product(); while (t[i] === '+' || t[i] === '-') v = t[i++] === '+' ? v + product() : v - product(); depth--; return v; };
  const product = (): number => { let v = signed(); while (t[i] === '*' || t[i] === '/') v = t[i++] === '*' ? v * signed() : v / signed(); return v; };
  const signed = (): number => (t[i] === '-' ? (i++, -signed()) : t[i] === '+' ? (i++, signed()) : power()); // -2^2 is -4, as it is written on paper
  const power = (): number => { const v = atom(); return t[i] === '^' ? (i++, v ** signed()) : v; };
  const atom = (): number => {
    const w = t[i++]; if (w === undefined) throw new CalcError(`"${text}" stops too soon`);
    if (/^[\d.]/.test(w)) { if (/^[a-z_(]/i.test(t[i] ?? '')) throw new CalcError(`"${text}": write * between ${w} and ${t[i]}`); return Number(w); }
    if (w === '(') { const v = sum(); need(')'); return v; }
    const f = Object.hasOwn(FUNCTIONS, w.toLowerCase()) ? FUNCTIONS[w.toLowerCase()] : null;
    if (f && t[i] === '(') { i++; const a = [sum()]; while (t[i] === ',') { i++; a.push(sum()); } need(')'); if (f[0] !== Infinity && a.length !== f[0]) throw new CalcError(`${w} takes ${f[0]} number`); return f[1](...a); }
    if (Object.hasOwn(names, w)) return names[w];
    if (w === 'pi') return Math.PI;
    throw new CalcError(/^[a-z_]/i.test(w) ? `"${w}" has no value: set it first, e.g. "${w} = 1.5"` : `"${text}": "${w}" isn't something this can work out`);
  };
  const v = sum(); if (i < t.length) throw new CalcError(`"${text}": "${t[i]}" isn't expected there. No units: numbers and names only`);
  if (!Number.isFinite(v)) throw new CalcError(`"${text}" has no finite answer`);
  return v;
}

/** Steps in order, each able to use the names before it: "t = 1.5", "250*t^2 + 869*t", or "solve 250*t^2 + 869*t = 2000 for t from 0 to 6". */
export function calculate(steps: string[]): Array<{ step: string; result: number } | { step: string; results: number[] }> {
  const names: Record<string, number> = {}, tidy = (n: number) => Number(n.toPrecision(10));
  return steps.map((step) => {
    const s = /^\s*solve\s+(.+?)=(.+?)\s+for\s+([a-z_]\w*)\s+from\s+(.+?)\s+to\s+(.+?)\s*$/i.exec(step);
    if (s) {
      const [, l, r, name, a, b] = s, lo = evaluate(a, names), hi = evaluate(b, names), off = (x: number) => evaluate(l, { ...names, [name]: x }) - evaluate(r, { ...names, [name]: x }), found: number[] = [], N = 400; if (!(hi > lo)) throw new CalcError('give a range that goes up');
      let x0 = lo, y0 = off(lo); if (y0 === 0) found.push(lo);
      for (let k = 1; k <= N; k++) { const x1 = lo + ((hi - lo) * k) / N, y1 = off(x1); if (y1 === 0) found.push(x1); else if (y0 * y1 < 0) { let [p, q, yp] = [x0, x1, y0]; for (let n = 0; n < 80; n++) { const m = (p + q) / 2, y = off(m); if (yp * y <= 0) q = m; else { p = m; yp = y; } } found.push((p + q) / 2); } x0 = x1; y0 = y1; }
      if (!found.length) throw new CalcError(`no ${name} from ${tidy(lo)} to ${tidy(hi)} makes that true`);
      if (found.length === 1) names[name] = found[0]; return found.length === 1 ? { step, result: tidy(found[0]) } : { step, results: found.map(tidy) };
    }
    const m = /^\s*([a-z_]\w*)\s*=(?!=)(.+)$/i.exec(step), v = evaluate(m ? m[2] : step, names); if (m) names[m[1]] = v;
    return { step, result: tidy(v) };
  });
}
