// Create (or update) the AI Search indexes for permits and for subsurface evidence, with your Entra sign-in.
// The Function may write documents to the index but not create it (least privilege), so up.sh runs this.
//
//   node scripts/search-index.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { STATE } from './install.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = JSON.parse(readFileSync(join(STATE, 'outputs.json'), 'utf8'));
const { ensureIndex } = createRequire(import.meta.url)(join(root, 'dist/src/lib/azure-ai.js'));
const env = { ...process.env, SEARCH_ENDPOINT: out.searchEndpoint.value, SEARCH_INDEX: 'passages' };
// A fresh role assignment can take a few minutes to reach the search service.
for (let attempt = 1; ; attempt++) {
  try { await ensureIndex(env); console.log(`indexes passages and evidence on ${out.searchServiceName.value}`); break; }
  catch (err) {
    if (attempt >= 12 || !/HTTP 40[13]/.test(err.message)) throw err;
    await new Promise((r) => setTimeout(r, 15000));
  }
}
