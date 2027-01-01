/** What floats over the map, the same over every engine: the popup, the labels and the legend. */
import type { Block } from '../../../src/map/block';
import { keyOf, toneOf, type Mark } from '../../../src/map/frame';
import type { Row, Scale } from '../../../src/map/legend';
import { looksOf, styleOf, type MapSettings } from '../../../src/map/look';
import type { Kind, Scene } from '../../../src/map/scene';
import { ICONS, type Shape, type SymbolBook, type Tone } from '../../../src/map/style';

type Corner = Exclude<NonNullable<MapSettings['legend']>, 'auto' | 'off'>;
/** What is switched off, and the switches. */
export interface Layers { hidden: ReadonlySet<string>; off(k: Kind): boolean; flip(key: string): void; flipKind(k: Kind): void }
type Where = (key: string) => { x: number; y: number } | null;
const make = (tag: string, cls: string, text = '') => { const e = document.createElement(tag); e.className = cls; e.textContent = text; return e; };

export function overlay(over: HTMLElement, legend: HTMLElement, close: () => void) {
  const box = make('div', 'popup'), labels = new Map<string, HTMLElement>(), room = new Map<string, [number, number]>(); let open: string | null = null, sizes = new Map<string, number>();
  box.setAttribute('role', 'dialog'); box.hidden = true; over.append(box);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && open) close(); });
  const put = (el: HTMLElement, p: { x: number; y: number } | null, up: number, under = false) => {
    el.style.visibility = p ? 'visible' : 'hidden';
    if (!p) return;
    const w = el.offsetWidth, h = el.offsetHeight, below = under || p.y - up - h < 4;
    el.style.transform = `translate(${Math.round(Math.max(4, Math.min(p.x - w / 2, over.clientWidth - w - 4)))}px,${Math.round(below ? p.y + up : p.y - up - h)}px)`;
  };
  /** To the right of its mark, or the left when there is no room: a line runs up from it to the ground. */
  const beside = (el: HTMLElement, p: { x: number; y: number }, gap: number) => {
    const w = el.offsetWidth, h = el.offsetHeight, x = p.x + gap + w + 4 > over.clientWidth ? p.x - gap - w : p.x + gap;
    el.style.visibility = 'visible'; el.style.transform = `translate(${Math.round(Math.max(4, x))}px,${Math.round(Math.max(4, Math.min(p.y - h / 2, over.clientHeight - h - 4)))}px)`;
  };
  return {
    /** Puts everything back beside its mark. Called for each frame and each move of the view. */
    place(where: Where, how: 'over' | 'beside' | 'under' = 'over') {
      // Names are put down in order, and one with no room is left out until there is some.
      const taken: Array<[number, number, number, number]> = [];
      for (const [k, el] of labels) {
        const size = room.get(k) ?? [el.offsetWidth, el.offsetHeight], [w, h] = size, up = (sizes.get(k) ?? 0) + 6; if (w) room.set(k, size);
        let p = where(k); const r = p && ([p.x - w / 2, p.y - up - h, p.x + w / 2, p.y - up] as [number, number, number, number]);
        if (r && taken.some((t) => r[0] < t[2] + 2 && r[2] > t[0] - 2 && r[1] < t[3] + 2 && r[3] > t[1] - 2)) p = null; else if (r) taken.push(r);
        put(el, p, up);
      }
      const p = open && how === 'beside' ? where(open) : null; if (open && p) beside(box, p, (sizes.get(open) ?? 0) + 10); else if (open) put(box, where(open), (sizes.get(open) ?? 0) + (labels.has(open) ? 34 : 8), how === 'under');
    },
    marks(marks: Mark[]) {
      sizes = new Map(marks.map((m) => [m.key, m.size]));
      for (const [k, el] of labels) if (!sizes.has(k)) { el.remove(); labels.delete(k); room.delete(k); }
      for (const m of marks) if (m.label && !labels.has(m.key)) { const el = make('div', 'label', m.label); labels.set(m.key, el); over.append(el); }
    },
    popup(key: string | null, says: { title: string; lines: string[] } | null) {
      open = says ? key : null; box.hidden = !open;
      if (says) { box.setAttribute('aria-label', says.title); box.replaceChildren(make('b', '', says.title), ...says.lines.map((l) => make('div', '', l))); }
    },
    /** `rows` come from legendOf. Each kind has a button that hides it, and so has each surface, since one covers another. `shown`: false when a style hides the legend. */
    legend(scene: Scene, rows: Row[], layers: Layers, book: SymbolBook, deep: boolean, block: Block | null, at: Corner, shown: boolean) {
      // Over a flat map it sits in a corner. Below, it follows the map, where it covers nothing.
      const stage = over.parentElement!; if (at === 'below') stage.after(legend); else stage.append(legend);
      legend.dataset.at = at; legend.toggleAttribute('data-scales', rows.some((r) => r.scales.length)); legend.hidden = !shown; const button = (on: boolean) => { const b = make('button', ''); b.setAttribute('type', 'button'); b.setAttribute('aria-pressed', String(on)); return b; };
      // With one kind of thing there is nothing to choose between, unless a style hid it.
      const kinds = rows.filter((r) => r.kind && scene.things.some((t) => t.kind === r.kind)), choose = kinds.length > 1 || kinds.some((r) => layers.off(r.kind!)) || scene.things.some((t) => t.sheet);
      legend.replaceChildren(...rows.map((r) => {
        const e = make(r.scales.length ? 'div' : 'span', 'key'), k = r.kind, can = k && choose && kinds.includes(r), b = can ? button(!layers.off(k)) : e;
        b.append(swatch(r.shape, r.tone, r.color, r.alpha), r.text); if (can) { b.title = 'Show or hide'; b.addEventListener('click', () => { layers.flipKind(k); [...legend.querySelectorAll('button')].find((x) => x.dataset.kind === k)?.focus(); }); b.dataset.kind = k; e.append(b); }
        for (const s of r.scales) e.append(scale(s)); return e;
      }));
      const sheets = scene.things.filter((t) => t.sheet);
      if (sheets.length) {
        const row = make('div', 'layers', deep ? 'Underground: ' : 'Area covered: ');
        for (const t of sheets) { const k = keyOf(t), b = button(!layers.hidden.has(k)), c = styleOf(scene.style, t.kind)?.color; b.append(swatch(book[t.kind], toneOf(t), typeof c === 'string' ? c : c ? looksOf(scene, t, null, false).color : undefined), t.label); b.addEventListener('click', () => layers.flip(k)); row.append(b); }
        legend.prepend(row);
      }
      if (!deep || !scene.things.some((t) => t.at.height || t.sheet)) return;
      if (scene.things.some((t) => t.facts.depth_set === true) && !rows.some((r) => r.shape.shape === 'ring')) { const r = make('span', 'key'), s = swatch({ shape: 'circle' }, 'quake'), c = s.firstElementChild!; c.setAttribute('r', '9'); c.setAttribute('fill', 'none'); c.setAttribute('stroke', 'var(--quake)'); c.setAttribute('stroke-width', '4'); r.append(s, 'depth not measured'); legend.append(r); }
      if (block) { const r = make('span', 'key'), s = make('i', 'turf'); r.append(s, `${block.top.toLowerCase()} (${block.grid.km} km squares)`); legend.append(r); }
      legend.append(make('span', 'key', 'Tilt to see depth: right-drag, or Ctrl and drag'));
      if (scene.deeper > 1) legend.append(make('span', 'key', `Depth is drawn ${scene.deeper} times deeper than it is`));
      const walls = scene.things.some((t) => t.wall);
      if (walls || sheets.length) legend.append(make('div', '', `Depths start at sea level.${walls ? ' Sections are interpreted pictures from reports, hung where they were shot.' : ''}${sheets.length ? ` Surfaces are interpretations from a 3D model${sheets.every((t) => t.sheet!.tint) ? '' : '; darker is deeper'}. Click one for its depth.` : ''}`));
      else if (scene.level === 'sea level') legend.append(make('div', '', 'Depths start at sea level. The ground is drawn there too, though it is higher.'));
    },
  };
}
/** A gradient as a bar, its values under it where they fall. Or circles as big as the marks at each value. */
function scale(s: Scale): HTMLElement {
  const box = make('div', 'scale'), lo = s.stops[0].at, hi = s.stops.at(-1)!.at, at = (v: number) => ((v - lo) / (hi - lo)) * 100;
  if (s.what === 'color') {
    const bar = make('i', 'bar'), says = make('span', 'says'); bar.style.background = `linear-gradient(to right, ${s.stops.map((x) => `${x.color} ${at(x.at)}%`).join(', ')})`;
    // Written only where there is room, the two ends first.
    const put: number[] = []; for (const i of [0, s.stops.length - 1, ...s.stops.keys()]) { const p = at(s.stops[i].at); if (put.some((q) => Math.abs(q - p) < 22)) continue; put.push(p); const e = make('span', '', s.stops[i].says); e.style.left = `${p}%`; says.append(e); }
    const wrap = make('span', 'wide'); wrap.append(bar, says); box.append(make('span', 'of', s.title), wrap); return box;
  }
  box.append(make('span', 'of', s.title));
  for (const x of s.stops) { const e = make('span', 'step'), c = make('i', 'ball'); c.style.width = c.style.height = `${x.size * 2}px`; e.append(c, x.says); box.append(e); }
  return box;
}
function swatch(s: Shape, tone: Tone, color = `var(--${tone})`, alpha = 1): SVGElement {
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), icon = s.shape === 'icon', flat = s.shape === 'line' || s.shape === 'band' || s.shape === 'area' || s.shape === 'sheet', m = document.createElementNS(ns, icon ? 'path' : flat || s.shape === 'column' ? 'rect' : 'circle');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
  for (const [k, v] of Object.entries(icon ? { d: ICONS[s.icon], fill: 'none', stroke: color, 'stroke-width': 2.5 } : s.shape === 'line' ? { x: 0, y: 9, width: 24, height: 6, fill: color } : s.shape === 'band' ? { x: 0, y: 2, width: 24, height: 20, fill: color, opacity: 0.45 } : s.shape === 'area' ? { x: 2, y: 2, width: 20, height: 20, fill: 'none', stroke: color, 'stroke-width': 4 } : s.shape === 'sheet' ? { x: 1, y: 1, width: 22, height: 22, rx: 4, fill: color } : s.shape === 'ring' ? { cx: 12, cy: 12, r: 9, fill: s.faint ? color : 'none', 'fill-opacity': 0.2, stroke: color, 'stroke-width': 4, 'stroke-dasharray': '5.6 3.8' } : s.shape === 'column' ? { x: 7, y: 2, width: 10, height: 20, fill: color } : { cx: 12, cy: 12, r: 10, fill: color })) m.setAttribute(k, String(v));
  if (icon) svg.setAttribute('class', 'icon'); if (alpha < 1) svg.setAttribute('opacity', String(alpha)); svg.append(m); return svg;
}
