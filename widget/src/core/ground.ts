/** The depth ruler down one corner of the block, and a line from the picked earthquake up to the ground. The same over every engine that draws depth. */
import type { Block } from '../../../src/map/block';
import type { Locate, Spot } from '../renderers/contract';

const NS = 'http://www.w3.org/2000/svg', APART = 14; // pixels a label needs
export function ground(over: HTMLElement) {
  const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('class', 'ground'); svg.setAttribute('aria-hidden', 'true'); over.prepend(svg);
  const add = (tag: string, cls: string, at: Record<string, number>, text = '') => { const e = document.createElementNS(NS, tag); e.setAttribute('class', cls); for (const [k, v] of Object.entries(at)) e.setAttribute(k, v.toFixed(1)); e.textContent = text; svg.append(e); };
  const line = (cls: string, a: { x: number; y: number }, b: { x: number; y: number }) => add('line', cls, { x1: a.x, y1: a.y, x2: b.x, y2: b.y });
  return {
    place(block: Block | null, locate: Locate | null, picked: Spot | null) {
      svg.replaceChildren(); if (!locate) return;
      if (picked && picked.z < 0) {
        const a = locate(picked), b = locate({ ...picked, z: 0 });
        if (a && b) { line('halo', a, b); line('drop', a, b); add('circle', 'foot', { cx: b.x, cy: b.y, r: 4 }); }
      }
      if (!block) return;
      const [w, s, e, n] = block.box, wide = over.clientWidth, high = over.clientHeight;
      // The corner furthest right that is on screen: the legend is on the left.
      const corner = [[w, s], [e, s], [e, n], [w, n]].map(([lon, lat]) => ({ lon, lat, at: locate({ lon, lat, z: 0 }) })).filter((c) => c.at && c.at.x > 0 && c.at.x < wide && c.at.y > 0 && c.at.y < high).sort((a, b) => b.at!.x - a.at!.x)[0];
      if (!corner) return;
      const top = corner.at!, foot = locate({ lon: corner.lon, lat: corner.lat, z: -block.depth_m }); if (!foot) return;
      const left = top.x + 62 > wide, label = (p: { x: number; y: number }, text: string, cls: string) => { line('rule', p, { x: p.x + (left ? -5 : 5), y: p.y }); add('text', `${cls}${left ? ' left' : ''}`, { x: p.x + (left ? -8 : 8), y: p.y + 4 }, text); };
      line('halo', top, foot); line('rule', top, foot); label(top, block.top, 'top');
      // Seen from above they run together: then only those with room are named, the bottom one first.
      let lowest = foot.y, bottom = true;
      for (const m of [...block.levels].reverse()) {
        const p = m === block.depth_m ? foot : locate({ lon: corner.lon, lat: corner.lat, z: -m }); if (!p) continue;
        if (Math.abs(p.y - top.y) < APART || (!bottom && Math.abs(lowest - p.y) < APART)) continue;
        label(p, `${Math.round(m / block.deeper / 100) / 10} km`, 'mark'); lowest = p.y; bottom = false;
      }
    },
  };
}
