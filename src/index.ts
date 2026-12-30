import { app } from '@azure/functions';
import './functions/mcp';

// The import worker runs in the Copilot app only (and locally, where one process is both apps).
if (process.env.APP_ROLE !== 'tools') require('./functions/documents');

app.setup({ enableHttpStream: true });
