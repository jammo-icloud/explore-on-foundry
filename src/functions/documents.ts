import { app, InvocationContext } from '@azure/functions';
import { privateTo } from '../core/access';
import { Refused } from '../core/ingest';
import { importFile } from '../lib/importer';
import { liveImports } from '../lib/imports';
import { describeFigures } from '../lib/ingest';
import { livePermits } from '../lib/permit-store';
import { QUEUE, queueOut } from '../lib/ingest-queue';
import { waiting } from '../core/later';
import { liveCore, liveGate } from '../lib/live';
import { lookNow } from '../lib/looking';
import { loadChunk } from '../lib/store-load';

// The import worker: one message, one step, so a long document never has to finish inside a tool call.
// - { import: id, owner }: read one person's waiting file. The result is private to them.
// - { load: collection }: load the next few files of a bulk load, then queue the next message.
// - { describe: doc_id, force? }: describe a permit's figures (one vision call each).
// - { look: true }: a wake-up. Look at the figures of files already searchable, for a few minutes, then queue another.
// Retries come from the queue: 5 tries, then the poison queue.
const TRIES = 5;
app.storageQueue('ingestWorker', {
  queueName: QUEUE,
  connection: 'AzureWebJobsStorage',
  extraOutputs: [queueOut],
  handler: async (msg: unknown, c: InvocationContext) => {
    const m = (msg ?? {}) as { import?: string; owner?: string; load?: string; describe?: string; force?: boolean; look?: boolean };
    const next: object[] = [];
    if (m.describe) {
      const r = await describeFigures(livePermits, String(m.describe), { force: m.force === true }, (t) => c.log(t));
      c.log(`DESCRIBED ${m.describe} ${r.described} figures, ${r.skipped} skipped, ${r.tokens} tokens`);
    } else if (m.look) {
      if ((await lookNow(liveCore(), liveGate(), (t) => c.log(t))).more) next.push({ look: true });
    } else if (m.load) {
      const r = await loadChunk(liveCore(), String(m.load), (t) => c.log(t));
      next.push(...r.figures.map((describe) => ({ describe })), ...(r.more ? [{ load: m.load }] : []), ...(r.later ? [{ look: true }] : []));
    } else if (m.import && m.owner) {
      const imports = liveImports(), f = await imports.take(m.owner, m.import);
      if (!f) return;
      try {
        const r = await importFile(liveCore(), { ...f, access: privateTo(m.owner), collection: null }, (t) => c.log(t));
        await imports.done(m.owner, m.import);
        c.log(`IMPORTED ${r.doc_id} ${r.kind} ${r.did}`);
        if (r.figures) next.push({ describe: r.doc_id });
        if (r.later) next.push({ look: true });
      } catch (err) {
        const last = Number(c.triggerMetadata?.dequeueCount ?? 1) >= TRIES;
        if (err instanceof Refused || last) await imports.fail(m.owner, m.import, err instanceof Refused ? err.message : 'it could not be read, after several tries');
        if (!(err instanceof Refused)) throw err;
      }
    } else c.warn('import message not understood', JSON.stringify(msg));
    if (next.length) c.extraOutputs.set(queueOut, next);
  },
});

// A file put aside because a service was down has nothing left on the queue, so once an hour something looks for those.
app.timer('lookAgain', {
  schedule: '0 17 * * * *',
  extraOutputs: [queueOut],
  handler: async (_t: unknown, c: InvocationContext) => { if (waiting(await liveCore().store.listDocs()).length) c.extraOutputs.set(queueOut, [{ look: true }]); },
});
