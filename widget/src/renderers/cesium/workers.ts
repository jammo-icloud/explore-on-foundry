/** Gives Cesium its web workers from text inside the page (vite.ts), and finds out quickly whether this host allows them. */
import { EllipsoidTerrainProvider, GeographicTilingScheme, TaskProcessor } from '@cesium/engine';
import source from 'virtual:cesium-workers';

let url: string | null = null, failed: ((err: Error) => void) | null = null;
// Two private fields of Cesium's. The version is pinned, and ready() fails, so the check does too, if either is renamed.
const inner = TaskProcessor as unknown as { _canTransferArrayBuffer: boolean; prototype: { scheduleTask(this: { _worker?: Worker; _workerPath: string }, ...a: unknown[]): Promise<unknown> | undefined } };
const schedule = inner.prototype.scheduleTask;
inner._canTransferArrayBuffer = true;
inner.prototype.scheduleTask = function (...a) {
  if (!this._worker) {
    url ??= URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    this._worker = new Worker(url, { name: this._workerPath });
    this._worker.addEventListener('error', (e) => failed?.(new Error(`its worker ${this._workerPath} didn't start${e.message ? `: ${e.message}` : ''}`)));
  }
  return schedule.apply(this, a);
};

/** Builds one real piece of ground. Rejects at once when workers are blocked, or after `ms` when one never answers. */
export async function ready(ms: number): Promise<void> {
  const tilingScheme = new GeographicTilingScheme(), at = { tilingScheme, x: 0, y: 0, level: 0 };
  let late = 0;
  try {
    await Promise.race([
      new Promise((_, no) => { failed = no; late = window.setTimeout(() => no(new Error('its workers don\'t answer')), ms); }),
      (async () => { const t = await new EllipsoidTerrainProvider({ tilingScheme }).requestTileGeometry(0, 0, 0); await (t as unknown as { createMesh(o: typeof at): Promise<unknown> }).createMesh(at); })(),
    ]);
  } finally { failed = null; window.clearTimeout(late); }
}
