// The well action log: what the Function actually did: the ground truth to compare with
// Foundry's trace, and with a gateway's record when one is on.
//
//   node scripts/wells.mjs log [--json]        every action, oldest first, with reset markers
//   node scripts/wells.mjs export [file]       write the full log to docs/runs/ (or file)
//   node scripts/wells.mjs reset "why"         export, then add a reset marker: later reads
//                                              start from the generated fleet again
//
// Needs PRIVATE_STORAGE=false: private storage can't be reached from a laptop.
// The table is append-only: reset never deletes anything. Uses your Azure CLI
// sign-in (DefaultAzureCredential); up.sh gives you Storage Table Data Contributor.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TableClient } from '@azure/data-tables';
import { DefaultAzureCredential } from '@azure/identity';
import { STATE } from './install.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outputs = JSON.parse(readFileSync(join(STATE, 'outputs.json'), 'utf8'));
const account = outputs.storageAccountName?.value;
if (!account) { console.error('No storageAccountName in .deploy/outputs.json; run ./scripts/up.sh'); process.exit(1); }
if (outputs.storagePrivate?.value) {
  console.error('Storage is private (PRIVATE_STORAGE=true), so this laptop can\'t reach it. The action log and reset need a build with PRIVATE_STORAGE=false.');
  process.exit(1);
}
const table = new TableClient(`https://${account}.table.core.windows.net`, 'wellactions', new DefaultAzureCredential());
const RESET = '_reset';

async function rows() {
  const out = [];
  try {
    for await (const e of table.listEntities()) {
      out.push(e.partitionKey === RESET
        ? { reset: true, at: e.at, reason: e.reason }
        : JSON.parse(e.json));
    }
  } catch (e) {
    if (e.statusCode === 404) return [];
    throw e;
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

async function exportLog(file) {
  const all = await rows();
  const path = file ?? join(root, 'docs/runs', `wellactions-${new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')}.json`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ account, table: 'wellactions', exported: new Date().toISOString(), rows: all }, null, 2) + '\n');
  return { path, count: all.length };
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === 'log') {
  const all = await rows();
  if (rest.includes('--json')) console.log(JSON.stringify(all, null, 2));
  else if (!all.length) console.log('(no actions)');
  else for (const r of all) {
    console.log(r.reset
      ? `${r.at}  ---- reset: ${r.reason}`
      : `${r.at}  ${r.tool.padEnd(24)} ${r.well_id}  ${r.before.status}/${r.before.injection_rate_bbl_per_day} -> ${r.after.status}/${r.after.injection_rate_bbl_per_day}  "${r.reason}"`);
  }
} else if (cmd === 'export') {
  const { path, count } = await exportLog(rest[0]);
  console.log(`exported ${count} rows to ${path.startsWith(root) ? path.slice(root.length + 1) : path}`);
} else if (cmd === 'reset') {
  const reason = rest.join(' ').trim() || 'reset';
  const { path, count } = await exportLog();
  await table.createTable().catch(() => {});
  const at = new Date().toISOString();
  await table.createEntity({ partitionKey: RESET, rowKey: at, at, reason });
  console.log(`exported ${count} rows to ${path.slice(root.length + 1)}; fleet reset at ${at} (${reason})`);
} else {
  console.error('usage: wells.mjs log [--json] | export [file] | reset "why"');
  process.exit(2);
}
