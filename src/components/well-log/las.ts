/**
 * LAS well logs (CWLS versions 1.2, 2.0, and the parts of 3.0 that carry one log). Pure.
 * Keeps every header line, used or not, so a later feature need not read the file again.
 */
export interface HeaderItem { section: string; mnemonic: string; unit: string; value: string; description: string; line: number }
export interface LasReading {
  version: string;
  header: HeaderItem[];
  curves: Array<{ mnemonic: string; unit: string; description: string; line: number }>;
  /** One array per curve, in curve order. Null where the file has its missing value. */
  data: Array<Array<number | null>>;
  notes: string[];
}

/** UTF-8 when it is valid, else Windows-1252: old files mix both. */
export function decode(bytes: Buffer): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1252').decode(bytes); }
}

/** `MNEM.UNIT  value : description`. The unit touches the dot; the last colon ends the value. */
export function headerLine(text: string): Omit<HeaderItem, 'section' | 'line'> | null {
  const dot = text.indexOf('.');
  if (dot < 1) return null;
  const mnemonic = text.slice(0, dot).trim();
  const rest = text.slice(dot + 1);
  const unit = /^\S*/.exec(rest)![0];
  const colon = rest.lastIndexOf(':');
  if (!mnemonic) return null;
  // "UWI .:" has its colon against the dot: no unit, no value.
  const u = colon >= 0 && unit.length > colon ? rest.slice(0, colon) : unit;
  return { mnemonic, unit: u, value: (colon >= 0 ? rest.slice(u.length, colon) : rest.slice(u.length)).trim(), description: colon >= 0 ? rest.slice(colon + 1).trim() : '' };
}

export function readLas(bytes: Buffer): LasReading {
  const lines = decode(bytes).split(/\r\n|\n|\r/);
  const header: HeaderItem[] = [], curves: LasReading['curves'] = [], notes: string[] = [];
  let section = '', at = -1;
  for (let i = 0; i < lines.length; i++) {
    const s = lines[i].trim();
    if (!s || s.startsWith('#')) continue;
    if (s.startsWith('~')) {
      const name = s.slice(1).trim();
      if (/^A(\s|$|SCII)/i.test(name) || /^log_data/i.test(name)) { at = i + 1; break; }
      section = /^log_def/i.test(name) || /^c/i.test(name) ? 'curve' : /^v/i.test(name) ? 'version' : /^w/i.test(name) ? 'well' : /^p/i.test(name) || /^log_par/i.test(name) ? 'parameter' : 'other';
      continue;
    }
    if (section === 'other') continue;
    const h = headerLine(s);
    if (!h) continue;
    if (section === 'curve') curves.push({ mnemonic: h.mnemonic, unit: h.unit, description: h.description.replace(/\s*\{[A-Z]\w*\}\s*$/, ''), line: i + 1 });
    else header.push({ section, ...h, line: i + 1 });
  }
  const find = (m: string) => header.find((h) => h.mnemonic.toUpperCase() === m)?.value ?? '';
  const version = find('VERS');
  if (!version) throw new Error('not a LAS file: no version line');
  if (!curves.length) throw new Error('LAS file lists no curves');
  if (at < 0) throw new Error('LAS file has no data section');

  const missing = Number(find('NULL') || '-999.25');
  const dlm = find('DLM').toUpperCase();
  const cells = (l: string) => (dlm === 'COMMA' ? l.split(',').map((x) => x.trim()) : dlm === 'TAB' ? l.split('\t').map((x) => x.trim()) : l.trim().split(/[\s,]+/));
  const wrapped = /^y/i.test(find('WRAP'));
  const data: LasReading['data'] = curves.map(() => []);
  let bad = 0, pending: string[] = [];
  const row = (v: string[]) => {
    const depth = Number(v[0]);
    if (v.length !== curves.length || !v[0] || !Number.isFinite(depth)) { bad++; return; }
    v.forEach((x, k) => { const n = Number(x); data[k].push(x === '' || !Number.isFinite(n) || n === missing ? null : n); });
  };
  for (let i = at; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim() || l.trim().startsWith('#')) continue;
    if (l.trim().startsWith('~')) { notes.push(`stopped at a further section on line ${i + 1}`); break; }
    if (!wrapped) { row(cells(l)); continue; }
    pending.push(...cells(l));
    if (pending.length >= curves.length) { row(pending); pending = []; }
  }
  if (pending.length) bad++;
  if (bad) notes.push(`${bad} data rows did not match the ${curves.length} curves and were left out`);
  if (!data[0].length) throw new Error('LAS file has no readable data rows');
  return { version, header, curves, data, notes };
}
