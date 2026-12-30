import { app } from '@azure/functions';
import { Refused } from '../core/ingest';
import { principalFrom } from '../lib/identity';
import { liveCore } from '../lib/live';
import { inboxName } from '../lib/sharepoint';
import { collectionName, needSteward, putStoreFile } from '../lib/store-load';
import { InputError } from '../lib/usgs';
import { refuse } from './auth';

// PUT /api/store/{collection}/{name}: a data steward puts one file in the company's store (scripts/store.mjs).
// Storage has no public address, so this is the way in from outside the network. It only places the file:
// loading it is a separate decision (the load_store tool).
const MAX = 50 * 1024 * 1024;
app.http('store', {
  route: 'store/{collection}/{name}',
  methods: ['PUT'],
  authLevel: 'anonymous', // App Service authentication decides, before this code runs
  handler: async (req, c) => {
    const no = refuse(req, c);
    if (no) return no;
    try {
      const who = needSteward(liveCore(), principalFrom(req.headers));
      const collection = collectionName(req.params.collection), name = inboxName(req.params.name);
      if (Number(req.headers.get('content-length') ?? 0) > MAX) return { status: 413, jsonBody: { error: 'at most 50 MB a file' } };
      const bytes = Buffer.from(await req.arrayBuffer());
      if (!bytes.length || bytes.length > MAX) return { status: 400, jsonBody: { error: 'the file is empty or over 50 MB' } };
      await putStoreFile(collection, name, bytes);
      c.log(`STORE PUT ${collection}/${name} ${bytes.length} bytes by ${who.id}`);
      return { jsonBody: { collection, name, bytes: bytes.length } };
    } catch (err) {
      if (err instanceof Refused || err instanceof InputError) return { status: err instanceof Refused ? 403 : 400, jsonBody: { error: err.message } };
      throw err;
    }
  },
});
