import { app } from '@azure/functions';
import './functions/mcp';
import './functions/documents';

app.setup({ enableHttpStream: true });
