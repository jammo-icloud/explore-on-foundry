import { app, InvocationContext, output } from '@azure/functions';
import { describeFigures, importDocument } from '../lib/ingest';

// The ingest worker. import_documents (src/mcp/documents.ts) puts one message per file on this
// queue and returns at once; each file is then read, identified, checked and indexed here, so a
// long document never has to finish inside a tool call.

export const QUEUE = 'ingest';
export const queueOut = output.storageQueue({ queueName: QUEUE, connection: 'AzureWebJobsStorage' });

// The worker: one message, one step. Retries come from the queue (5 tries, then poison queue).
// - { name }: import an inbox file; if it has figures, queue its describe step.
// - { describe: doc_id, force? }: describe the document's figures (one vision call each). Re-run it
//   by putting the message on the queue yourself: it works from the saved reading.
app.storageQueue('ingestWorker', {
  queueName: QUEUE,
  connection: 'AzureWebJobsStorage',
  extraOutputs: [queueOut],
  handler: async (msg: unknown, c: InvocationContext) => {
    const m = (msg ?? {}) as { name?: string; describe?: string; force?: boolean };
    if (m.describe) {
      const r = await describeFigures(String(m.describe), { force: m.force === true }, (t) => c.log(t));
      c.log(`DESCRIBED ${m.describe} ${r.described} figures, ${r.skipped} skipped, ${r.tokens} tokens`);
      return;
    }
    const name = String(m.name ?? '');
    if (!name) { c.warn('ingest message without a name', JSON.stringify(msg)); return; }
    const rec = await importDocument(name, (t) => c.log(t));
    c.log(`INGESTED ${rec.doc_id} ${rec.form} ${rec.well_id ?? '-'} facts ${rec.facts.map((f) => `${f.name}:${f.status}`).join(',')} figures ${rec.figures ?? 0}`);
    if (rec.figures) c.extraOutputs.set(queueOut, [{ describe: rec.doc_id, requested_at: new Date().toISOString() }]);
  },
});
