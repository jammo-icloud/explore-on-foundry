/** Can this page run Mapbox at all? Asked first, because Mapbox itself waits forever when a worker is refused. */
export function inTime<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let t = 0;
  return Promise.race([p, new Promise<never>((_, no) => { t = window.setTimeout(() => no(new Error(`${what} took too long`)), ms); })]).finally(() => clearTimeout(t));
}
/** Starts a worker the way Mapbox does, from a blob, and waits for it to answer. A refusal is an error event or a throw, by host. */
export async function workersRun(ms: number): Promise<void> {
  const url = URL.createObjectURL(new Blob(['postMessage(1)'], { type: 'text/javascript' })); let w: Worker | undefined;
  try {
    await inTime(new Promise<void>((yes, no) => { w = new Worker(url); w.onmessage = () => yes(); w.onerror = (e) => { e.preventDefault(); no(new Error('refused')); }; }), ms, 'a worker');
  } catch { throw new Error('this page may not run web workers'); } finally { w?.terminate(); URL.revokeObjectURL(url); }
}
