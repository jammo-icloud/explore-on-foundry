/**
 * An icon or a ring, drawn once here so that it is the same in every engine. The engine makes the canvas and puts
 * its middle at 0, 0, in screen pixels. It touches nothing but the canvas it is given.
 */
import { inkOf, type Mark } from './frame';
import { EDGE, ICONS, type Shape, type Theme } from './style';

/** Pixels to leave around the mark's size for its edge. */
export const STAMP_ROOM = 5;
/** Two stamps with the same key are the same picture. */
export const stampKey = (s: Shape, m: Mark, t: Theme) => `${s.shape === 'icon' ? s.icon : s.shape === 'ring' ? `ring${s.faint ? '-faint' : ''}` : s.shape}/${t}/${m.color ?? m.tone}/${m.focus ? 1 : 0}/${Math.round(m.size * 4) / 4}`;
export function stamp(g: CanvasRenderingContext2D, s: Shape, m: Mark, t: Theme): void {
  const size = Math.round(m.size * 4) / 4, edge = m.focus ? EDGE[t].focus : EDGE[t].plain, ink = inkOf(m, t);
  g.lineCap = g.lineJoin = 'round';
  if (s.shape === 'icon') {
    // A style's icon may be any colour, black too, so the one in focus gets a ring round it and not a darker edge.
    const ringed = m.focus && Boolean(m.icon); if (ringed) { g.beginPath(); g.arc(0, 0, size + 2.5, 0, 2 * Math.PI); g.strokeStyle = EDGE[t].focus; g.lineWidth = 2; g.stroke(); }
    const k = size / 12, path = new Path2D(ICONS[s.icon]), line = Math.max(2.5, 1.5 / k); // never thinner than 1.5 pixels
    g.scale(k, k); g.translate(-12, -12);
    g.strokeStyle = ringed ? EDGE[t].plain : edge; g.lineWidth = line + (m.focus && !ringed ? 5 : 2) / k; g.stroke(path); g.strokeStyle = ink; g.lineWidth = line; g.stroke(path); return;
  }
  // Dashed, and never filled as a known one is. The dashes come out even, whatever the size.
  const r = Math.max(2, size - 1), round = 2 * Math.PI * r, n = Math.max(4, Math.round(round / 7));
  g.beginPath(); g.arc(0, 0, r, 0, 2 * Math.PI); g.lineCap = 'butt';
  if (s.shape === 'ring' && s.faint) { g.globalAlpha = 0.2; g.fillStyle = ink; g.fill(); g.globalAlpha = 1; }
  g.strokeStyle = edge; g.lineWidth = m.focus ? 6 : 3.5; g.stroke(); g.setLineDash([(round / n) * 0.6, (round / n) * 0.4]); g.strokeStyle = ink; g.lineWidth = 2; g.stroke(); g.setLineDash([]);
}
