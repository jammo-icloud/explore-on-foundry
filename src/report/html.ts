import { createHash } from 'node:crypto';
import { day, esc, type Report } from './model';
import { OPEN, openText } from './explore';
import { liveParts, type LiveParts } from './live';
import type { PageMap } from './scene';
import { svg } from './svg';

const CSS = `:root{color-scheme:light dark;--ink:#191919;--soft:#5f5f5f;--line:#dcdcdc;--page:#fff;--note:#fff6e5;--link:#1f63b5}
@media (prefers-color-scheme:dark){:root{--ink:#efefef;--soft:#b0b0b0;--line:#3d3d3d;--page:#191919;--note:#33291a;--link:#7db4f0}}
*{box-sizing:border-box}body{margin:0;background:var(--page);color:var(--ink);font:16px/1.55 system-ui,"Segoe UI",Helvetica,Arial,sans-serif}
main{max-width:46rem;margin:0 auto;padding:2.5rem 1.25rem 4rem}h1{font-size:1.9rem;line-height:1.2;margin:0 0 .35rem}h2{font-size:1.25rem;margin:2.2rem 0 .6rem}
a{color:var(--link)}.soft,figcaption,.flag{color:var(--soft);font-size:.9rem}.flag{display:block}.notes{background:var(--note);padding:.8rem 1rem;border-radius:.4rem;margin:1.4rem 0}.notes p{margin:.25rem 0}
figure{margin:1.6rem 0}figure>svg{width:100%;height:auto;display:block;border:1px solid var(--line);border-radius:.4rem;background:#fff}figcaption{margin-top:.5rem}figcaption p{margin:.35rem 0 0}
ol{padding-left:1.6rem}li{margin:0 0 1rem}blockquote{margin:.35rem 0;padding-left:.8rem;border-left:3px solid var(--line);white-space:pre-line;overflow-wrap:anywhere}@media print{main{padding:0;max-width:none}figure,li{break-inside:avoid}.live{display:none!important}figure>svg[hidden]{display:block!important}}
figure>svg[hidden],.live[hidden]{display:none}.live{border:1px solid var(--line);border-radius:.4rem;overflow:hidden}`;

/** Data for the page's script. No "<" survives, so no text in it can end the element it sits in. */
const data = (m: PageMap) => JSON.stringify(m).replace(/[<\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

export function html(r: Report, parts: LiveParts | null = liveParts()): Buffer {
  const shown = parts && r.figures.find((f) => f.map), map = shown?.map;
  const cite = (ns: number[]) => ns.map((n) => `<a href="#source-${n}">[${n}]</a>`).join(' ');
  const body = [
    `<h1>${esc(r.title)}</h1><p class="soft">${day(r.made_at)}</p>`,
    r.notices.length ? `<div class="notes" role="note">${r.notices.map((x) => `<p>${esc(x)}</p>`).join('')}</div>` : '',
    ...r.sections.map((s) => `<h2>${esc(s.heading)}</h2>${s.findings.map((f) => `<p>${esc(f.text)} ${cite(f.cites)}${f.flags.map((x) => `<span class="flag">${esc(x)}</span>`).join('')}</p>`).join('\n')}`),
    r.figures.length ? '<h2>Figures</h2>' : '',
    ...r.figures.map((f) => `<figure>${svg(f.drawing, f.alt)}${f === shown ? `<div class="live" hidden>${parts!.app}</div>` : ''}<figcaption><strong>Figure ${f.n}. ${esc(f.title)}.</strong> ${esc(f.caption)} ${cite(f.cites)}${f.open ? `<p><a href="${esc(f.open.url)}" rel="noreferrer">${OPEN}</a>${esc(openText(f.open))}</p>` : ''}</figcaption></figure>`),
    r.sources.length ? `<h2>Sources</h2><ol>${r.sources.map((s) => `<li id="source-${s.n}" value="${s.n}">${s.url ? `<a href="${esc(s.url)}">${esc(s.name)}</a>` : `<strong>${esc(s.name)}</strong>`}, ${esc(s.where)}${s.private ? ' (private to the author)' : ''}<blockquote>${esc(s.quote)}</blockquote>${s.notes.map((x) => `<span class="flag">${esc(x)}</span>`).join('')}</li>`).join('\n')}</ol>` : '',
    `<h2>How this was made</h2><p class="soft">${esc(r.method)}</p>`,
  ].filter(Boolean).join('\n');
  // Nothing from outside, and no script but ours: the policy names it by its hash, whatever a source's text contains.
  // Without a map there is no script at all. Pictures are only those inside the file.
  const live = map ? `<script type="application/json" id="report-map">${data({ view: map.view, subtitle: map.subtitle, area: map.area, credit: map.credit, around: map.around.map((a) => ({ area: a.area, png: a.png.toString('base64') })) })}</script>\n<script>${parts!.js}</script>\n` : '';
  const policy = `default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'${map ? `; script-src 'sha256-${createHash('sha256').update(parts!.js).digest('base64')}'` : ''}`;
  return Buffer.from(`<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="${policy}"><title>${esc(r.title)}</title><style>${CSS}${map ? parts!.css : ''}</style></head><body><main>\n${body}\n</main>\n${live}</body></html>\n`);
}
