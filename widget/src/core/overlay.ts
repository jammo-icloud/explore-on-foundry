/** What floats over the map, the same over every engine: the popup, the labels and the legend. */
import type { Block } from '../../../src/map/block';
import type { Mark } from '../../../src/map/frame';
import type { Kind, Scene } from '../../../src/map/scene';
import { ICONS, type Shape, type SymbolBook, type Tone } from '../../../src/map/style';

type Where = (key: string) => { x: number; y: number } | null;
const make = (tag: string, cls: string, text = '') => { const e = document.createElement(tag); e.className = cls; e.textContent = text; return e; };

export function overlay(over: HTMLElement, legend: HTMLElement, close: () => void) {
  const box = make('div', 'popup'), labels = new Map<string, HTMLElement>(); let open: string | null = null, sizes = new Map<string, number>();
  box.setAttribute('role', 'dialog'); box.hidden = true; over.append(box);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && open) close(); });
  const put = (el: HTMLElement, p: { x: number; y: number } | null, up: number) => {
    el.style.visibility = p ? 'visible' : 'hidden';
    if (!p) return;
    const w = el.offsetWidth, h = el.offsetHeight, below = p.y - up - h < 4;
    el.style.transform = `translate(${Math.round(Math.max(4, Math.min(p.x - w / 2, over.clientWidth - w - 4)))}px,${Math.round(below ? p.y + up : p.y - up - h)}px)`;
  };
  /** To the right of its mark, or the left when there is no room: a line runs up from it to the ground. */
  const beside = (el: HTMLElement, p: { x: number; y: number }, gap: number) => {
    const w = el.offsetWidth, h = el.offsetHeight, x = p.x + gap + w + 4 > over.clientWidth ? p.x - gap - w : p.x + gap;
    el.style.visibility = 'visible'; el.style.transform = `translate(${Math.round(Math.max(4, x))}px,${Math.round(Math.max(4, Math.min(p.y - h / 2, over.clientHeight - h - 4)))}px)`;
  };
  return {
    /** Puts everything back beside its mark. Called for each frame and each move of the view. */
    place(where: Where, below = false) { for (const [k, el] of labels) put(el, where(k), (sizes.get(k) ?? 0) + 6); const p = open && below ? where(open) : null; if (open && p) beside(box, p, (sizes.get(open) ?? 0) + 10); else if (open) put(box, where(open), (sizes.get(open) ?? 0) + (labels.has(open) ? 34 : 8)); },
    marks(marks: Mark[]) {
      sizes = new Map(marks.map((m) => [m.key, m.size]));
      for (const [k, el] of labels) if (!sizes.has(k)) { el.remove(); labels.delete(k); }
      for (const m of marks) if (m.label && !labels.has(m.key)) { const el = make('div', 'label', m.label); labels.set(m.key, el); over.append(el); }
    },
    popup(key: string | null, says: { title: string; lines: string[] } | null) {
      open = says ? key : null; box.hidden = !open;
      if (says) { box.setAttribute('aria-label', says.title); box.replaceChildren(make('b', '', says.title), ...says.lines.map((l) => make('div', '', l))); }
    },
    legend(scene: Scene, book: SymbolBook, deep: boolean, block: Block | null, below = deep) {
      // Over a flat map it sits in a corner. In 3D that is where the block's foot is, so it goes under the map.
      const stage = over.parentElement!; if (below) stage.after(legend); else stage.append(legend);
      const rows: Array<[Kind, Tone, string]> = scene.about === 'subsurface' ? [] : [['well', 'well', 'well (size: injection in window)'], ['earthquake', 'quake', 'earthquake (size: magnitude)'], ['well', 'idle', 'shut in']];
      legend.replaceChildren(...rows.map(([kind, tone, text]) => { const r = make('span', 'key'); r.append(swatch(book[kind], tone), text); return r; }));
      if (!deep || !scene.things.some((t) => t.at.height)) return;
      if (scene.things.some((t) => t.facts.depth_set === true)) { const r = make('span', 'key'), s = swatch({ shape: 'circle' }, 'quake'), c = s.firstElementChild!; c.setAttribute('r', '9'); c.setAttribute('fill', 'none'); c.setAttribute('stroke', 'var(--quake)'); c.setAttribute('stroke-width', '4'); r.append(s, 'depth not measured'); legend.append(r); }
      if (block) { const r = make('span', 'key'), s = make('i', 'turf'); r.append(s, `${block.top.toLowerCase()} (${block.grid.km} km squares)`); legend.append(r); }
      legend.append(make('span', 'key', 'Tilt to see depth: right-drag, or Ctrl and drag'));
      if (scene.level === 'sea level') legend.append(make('div', '', 'Depths start at sea level. The ground is drawn there too, though it is higher.'));
    },
  };
}
function swatch(s: Shape, tone: Tone): SVGElement {
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), icon = s.shape === 'icon', m = document.createElementNS(ns, icon ? 'path' : s.shape === 'column' ? 'rect' : 'circle');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
  for (const [k, v] of Object.entries(icon ? { d: ICONS[s.icon], fill: 'none', stroke: `var(--${tone})`, 'stroke-width': 2.5 } : s.shape === 'column' ? { x: 7, y: 2, width: 10, height: 20, fill: `var(--${tone})` } : { cx: 12, cy: 12, r: 10, fill: `var(--${tone})` })) m.setAttribute(k, String(v));
  svg.append(m); return svg;
}
