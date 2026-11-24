import { app } from '@azure/functions';
import './functions/seismic';
import './functions/wells';
import './functions/map';
import './functions/documents';

app.setup({ enableHttpStream: true });
