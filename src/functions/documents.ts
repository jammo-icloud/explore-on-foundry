import { app, InvocationContext } from '@azure/functions';
import { importFile } from '../lib/importer';
import { liveImports } from '../lib/imports';
import { describeFigures } from '../lib/ingest';
import { livePermits } from '../lib/permit-store';
import { QUEUE, queueOut } from '../lib/ingest-queue';
import { liveCore, liveGate } from '../lib/live';
import { lookNow } from '../lib/looking';
import { loadChunk, starterPlace } from '../lib/store-load';
import { wake, work, type Jobs } from '../lib/worker';

// The queue worker. What each message means and what follows it is in src/lib/worker.ts.
const live: Jobs = {
  describe: (id, force, log) => describeFigures(livePermits, id, { force }, log),
  look: (log) => lookNow(liveCore(), liveGate(), log),
  load: (collection, log) => loadChunk(liveCore(), collection, log),
  starters: () => starterPlace(liveCore()),
  imports: liveImports,
  read: (f, log) => importFile(liveCore(), f, log),
};
const queue = (c: InvocationContext, next: object[]) => { if (next.length) c.extraOutputs.set(queueOut, next); };

app.storageQueue('ingestWorker', {
  queueName: QUEUE,
  connection: 'AzureWebJobsStorage',
  extraOutputs: [queueOut],
  handler: async (msg: unknown, c: InvocationContext) => queue(c, await work(live, msg, c)),
});

app.timer('lookAgain', {
  schedule: '0 17 * * * *',
  extraOutputs: [queueOut],
  handler: async (_t: unknown, c: InvocationContext) => queue(c, await wake(liveCore(), livePermits, (m) => c.log(m))),
});
