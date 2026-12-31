import { clean, day, type Report } from './model';
import { OPEN, openText } from './explore';
import { svg } from './svg';
import { zip } from './zip';

/** Text from a file must stay text: no headings, links, images or HTML of its own. */
const md = (s: string) => clean(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/([\\`*_[\]|~])/g, '\\$1').replace(/\s*\n\s*/g, ' ').replace(/^(\d+)([.)])(?=\s)/, '$1\\$2').replace(/^([-+=#])/, '\\$1');
const link = (u: string) => u.replace(/[()<>\s]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export function markdown(r: Report): string {
  const cite = (ns: number[]) => ns.map((n) => `[\\[${n}\\]](#source-${n})`).join(' ');
  return [
    `# ${md(r.title)}`, day(r.made_at),
    r.notices.map((x) => `> ${md(x)}`).join('\n>\n'),
    ...r.sections.flatMap((s) => [`## ${md(s.heading)}`, ...s.findings.map((f) => [`${md(f.text)} ${cite(f.cites)}`.trim(), ...f.flags.map((x) => `*${md(x)}*`)].join('  \n'))]),
    r.figures.length ? '## Figures' : '',
    ...r.figures.flatMap((f) => [`![${md(f.alt)}](figures/figure-${f.n}.svg)`, `**Figure ${f.n}. ${md(f.title)}.** ${md(f.caption)} ${cite(f.cites)}`.trim(), f.open ? `[${OPEN}](${link(f.open.url)})${md(openText(f.open))}` : '']),
    r.sources.length ? '## Sources' : '',
    ...r.sources.map((s) => [
      `<a id="source-${s.n}"></a>**\\[${s.n}\\]** ${s.url ? `[${md(s.name)}](${link(s.url)})` : md(s.name)}, ${md(s.where)}${s.private ? ' (private to the author)' : ''}`,
      clean(s.quote).split('\n').map((l) => `> ${md(l)}`).join('  \n'), ...s.notes.map((x) => `*${md(x)}*`)].join('\n\n')),
    '## How this was made', md(r.method),
  ].filter(Boolean).join('\n\n') + '\n';
}
export const markdownZip = (r: Report): Buffer => zip([
  { name: 'report.md', bytes: Buffer.from(markdown(r)) },
  ...r.figures.map((f) => ({ name: `figures/figure-${f.n}.svg`, bytes: Buffer.from(svg(f.drawing, f.alt)) })),
], new Date(r.made_at));
