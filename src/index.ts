import { app } from '@azure/functions';
import './functions/mcp';

// The import worker and the store's upload route run in the Copilot app only (and locally, where one process is both apps).
if (process.env.APP_ROLE !== 'tools') { require('./functions/documents'); require('./functions/store'); }

app.setup({ enableHttpStream: true });
