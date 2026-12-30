// Drop files into the demo's inbox, as a customer would: upload PDFs to the storage account's
// `inbox` container. Importing them is a separate, governed step: ask the agent, or call the
// import_documents tool (through the MCP gateway while one is on).
//
// Needs PRIVATE_STORAGE=false. With private storage, import from SharePoint links instead.
//
//   node scripts/import.mjs [folder]      default local/inbox/; uploads *.pdf, skipping ones already there
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BlobServiceClient } from '@azure/storage-blob';
import { DefaultAzureCredential } from '@azure/identity';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = JSON.parse(readFileSync(join(root, '.deploy/outputs.json'), 'utf8'));
if (out.storagePrivate?.value) {
  console.error('Storage is private (PRIVATE_STORAGE=true), so this laptop can\'t reach it. Put the PDFs in a SharePoint library and give the agent their links.');
  process.exit(1);
}
const folder = process.argv[2] ?? join(root, 'local/inbox');
const files = readdirSync(folder).filter((f) => f.toLowerCase().endsWith('.pdf'));
if (!files.length) { console.log(`no PDFs in ${folder}`); process.exit(0); }
const inbox = new BlobServiceClient(`https://${out.storageAccountName.value}.blob.core.windows.net`, new DefaultAzureCredential()).getContainerClient('inbox');
await inbox.createIfNotExists();
const there = new Set();
for await (const b of inbox.listBlobsFlat()) there.add(b.name);
let n = 0;
for (const f of files) {
  const name = basename(f).replace(/[^\w.\-]+/g, '_');
  if (there.has(name)) continue;
  await inbox.getBlockBlobClient(name).uploadFile(join(folder, f), { blobHTTPHeaders: { blobContentType: 'application/pdf' } });
  n++; console.log(`  ok  ${name} (${Math.round(statSync(join(folder, f)).size / 1024)} KB)`);
}
console.log(`${n} uploaded to the inbox, ${files.length - n} already there. Next: ask the agent to import them, or node scripts/docs.mjs import all`);
