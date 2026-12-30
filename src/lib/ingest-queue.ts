import { output } from '@azure/functions';

// The import queue. import_documents puts files on it from either app; only the Copilot app runs the
// worker that takes them off (src/functions/documents.ts), so this lives apart from the trigger.
export const QUEUE = 'ingest';
export const queueOut = output.storageQueue({ queueName: QUEUE, connection: 'AzureWebJobsStorage' });
