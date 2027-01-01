/** The time track: draws it, and turns drags, keys and buttons into calls on the Timeline. No map code. */
import type { Scene } from '../../../src/map/scene';
import { DAY, MIN_WINDOW, WEEK, type Timeline } from '../../../src/map/timeline';

const $ = (id: string) => document.getElementById(id)!;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const day = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit', timeZone: 'UTC' });
const month = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });

export function scrubber(time: Timeline, look: () => { scene: Scene | null }) {
  const track = $('track'), win = $('win'), play = $('play');
  const width = () => track.getBoundingClientRect().width, perPx = () => (time.end - time.start) / width(), px = (ms: number) => ((ms - time.start) / (time.end - time.start)) * width();

  const place = () => {
    win.style.left = `${px(time.from)}px`; win.style.width = `${Math.max(px(time.to) - px(time.from), 6)}px`;
    win.setAttribute('aria-valuetext', `${iso(time.from)} to ${iso(time.to)}`);
    $('winlabel').textContent = `${day(time.from)} – ${day(time.to)} · ${Math.round((time.to - time.from) / DAY)} days`;
    play.textContent = time.playing ? '❚❚' : '▶'; play.setAttribute('aria-pressed', String(time.playing));
  };
  /** Earthquakes a week as bars, and one well's monthly injection as a line. */
  const draw = () => {
    const c = $('hist') as HTMLCanvasElement, r = c.getBoundingClientRect(), dpr = window.devicePixelRatio || 1, g = c.getContext('2d')!, { scene } = look();
    c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr); g.scale(dpr, dpr); g.clearRect(0, 0, r.width, r.height);
    if (!scene) return;
    const weeks = Math.max(1, Math.ceil((time.end - time.start) / WEEK)), counts = new Array(weeks).fill(0), bw = r.width / weeks;
    for (const t of scene.things) if (t.time !== null) counts[Math.max(0, Math.min(weeks - 1, Math.floor((t.time - time.start) / WEEK)))]++;
    const most = Math.max(1, ...counts);
    const ink = (tone: string) => getComputedStyle(document.documentElement).getPropertyValue(tone).trim(); // as the page set them, so a style reaches the chart too
    g.fillStyle = ink('--quake'); g.globalAlpha = 0.75;
    counts.forEach((n, i) => { if (n) { const h = (n / most) * (r.height - 10); g.fillRect(i * bw + 1, r.height - h, Math.max(bw - 2, 1), h); } });
    g.globalAlpha = 1;
    const s = scene.charted;
    const line = !!s && s.points.length > 1;
    $('charted').hidden = !line;
    if (line) {
      $('charted').textContent = `${s.of} injection (${s.unit})`;
      const top = Math.max(1, ...s.points.map((p) => p.v));
      g.strokeStyle = ink('--well'); g.lineWidth = 2; g.beginPath();
      s.points.forEach((p, i) => { const x = px(p.t + 15 * DAY), y = r.height - 4 - (p.v / top) * (r.height - 14); if (i) g.lineTo(x, y); else g.moveTo(x, y); });
      g.stroke();
    }
    $('t0').textContent = month(time.start); $('t1').textContent = month(time.end); $('tmid').textContent = month((time.start + time.end) / 2);
  };

  let mode: 'move' | 'l' | 'r' | null = null, x0 = 0, a = 0, b = 0;
  win.addEventListener('pointerdown', (e) => { const c = (e.target as HTMLElement).classList; mode = c.contains('l') ? 'l' : c.contains('r') ? 'r' : 'move'; x0 = e.clientX; a = time.from; b = time.to; win.setPointerCapture(e.pointerId); e.preventDefault(); });
  win.addEventListener('pointermove', (e) => { if (!mode) return; const d = (e.clientX - x0) * perPx(); if (mode === 'move') time.set(a + d, b + d); else if (mode === 'l') time.set(Math.min(a + d, b - MIN_WINDOW), b); else time.set(a, Math.max(b + d, a + MIN_WINDOW)); });
  for (const end of ['pointerup', 'pointercancel']) win.addEventListener(end, () => { mode = null; });
  // A click outside the window centres it there.
  track.addEventListener('pointerdown', (e) => { if (e.target !== track && e.target !== $('hist')) return; const at = time.start + (e.clientX - track.getBoundingClientRect().left) * perPx(), half = (time.to - time.from) / 2; time.set(at - half, at + half); });
  // Arrows move a week; with Shift they resize.
  win.addEventListener('keydown', (e) => { const step = e.key === 'ArrowRight' ? WEEK : e.key === 'ArrowLeft' ? -WEEK : 0; if (!step) return; e.preventDefault(); if (e.shiftKey) time.set(time.from, time.to + step); else time.move(step); });
  for (const s of document.querySelectorAll<HTMLButtonElement>('button[data-span]')) s.addEventListener('click', () => { const n = Number(s.dataset.span); if (n) time.set(time.end - n * 30.4 * DAY, time.end); else time.set(time.start, time.end); });
  play.addEventListener('click', () => (time.playing ? time.stop() : time.play()));
  new ResizeObserver(() => { place(); draw(); }).observe(track);
  time.onChange(place);
  return { draw };
}
