import { esc, type Drawing } from './model';

const n = (v: number) => String(Math.round(v * 100) / 100);
export function svg(d: Drawing, alt: string): string {
  const body = d.marks.map((m) => {
    const t = 'title' in m && m.title ? `<title>${esc(m.title)}</title>` : '';
    switch (m.kind) {
      case 'line': return `<line x1="${n(m.x1)}" y1="${n(m.y1)}" x2="${n(m.x2)}" y2="${n(m.y2)}" stroke="${m.stroke}" stroke-width="${m.width}"${m.dash ? ' stroke-dasharray="6 4"' : ''}/>`;
      case 'poly': return `<polyline points="${m.points.map(([x, y]) => `${n(x)},${n(y)}`).join(' ')}" fill="none" stroke="${m.stroke}" stroke-width="${m.width}" stroke-linejoin="round" stroke-linecap="round"/>`;
      case 'rect': return `<rect x="${n(m.x)}" y="${n(m.y)}" width="${n(m.w)}" height="${n(m.h)}" fill="${m.fill}">${t}</rect>`;
      case 'circle': return `<circle cx="${n(m.x)}" cy="${n(m.y)}" r="${n(m.r)}" fill="${m.fill}"${m.opacity === undefined ? '' : ` fill-opacity="${m.opacity}"`}${m.edge ? ` stroke="${m.edge}" stroke-width="${m.edge_width ?? 1}"` : ''}>${t}</circle>`;
      case 'image': return `<image x="${n(m.x)}" y="${n(m.y)}" width="${n(m.w)}" height="${n(m.h)}" preserveAspectRatio="none" xlink:href="data:image/png;base64,${m.png.toString('base64')}"/>`;
      case 'text': return `<text x="${n(m.x)}" y="${n(m.y)}" font-size="${m.size}" fill="${m.ink}"${m.bold ? ' font-weight="600"' : ''}${m.anchor && m.anchor !== 'start' ? ` text-anchor="${m.anchor}"` : ''}>${esc(m.text)}</text>`;
    }
  }).join('\n');
  return `<svg xmlns="http://www.w3.org/2000/svg"${d.marks.some((m) => m.kind === 'image') ? ' xmlns:xlink="http://www.w3.org/1999/xlink"' : ''} viewBox="0 0 ${d.width} ${d.height}" width="${d.width}" height="${d.height}" role="img" aria-label="${esc(alt)}" font-family="Helvetica, Arial, sans-serif">\n<rect width="${d.width}" height="${d.height}" fill="#ffffff"/>\n${body}\n</svg>\n`;
}
