// The company's store, for its data steward: put files in a collection, see what a load would involve,
// start it, stop it. Runs against the Copilot app as the signed-in user (az login).
//
//   node scripts/store.mjs put <folder> <collection>    upload every .las, .pdf and .ts (GOCAD surface) in a folder
//   node scripts/store.mjs status|start|stop <collection>
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { connect, target } from './mcp-client.mjs';

const [cmd, a, b] = process.argv.slice(2);
if (cmd === 'put' && a && b) {
  const t = target('viewer', 'copilot'), base = t.url.replace(/\/mcp$/, '/store');
  const files = readdirSync(a).filter((f) => /\.(las|pdf|ts)$/i.test(f));
  let bad = 0;
  for (let i = 0; i < files.length; i += 4) {
    await Promise.all(files.slice(i, i + 4).map(async (f) => {
      const res = await fetch(`${base}/${encodeURIComponent(b)}/${encodeURIComponent(f)}`, { method: 'PUT', headers: { ...t.headers, 'content-type': 'application/octet-stream' }, body: readFileSync(join(a, f)) });
      if (!res.ok) { bad++; console.error(`  FAIL ${f}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`); }
    }));
  }
  console.log(`${files.length - bad} of ${files.length} files are in the store, in "${b}". Nothing is loaded yet: node scripts/store.mjs status "${b}"`);
  process.exit(bad ? 1 : 0);
} else if (['status', 'start', 'stop'].includes(cmd) && a) {
  const mcp = await connect('viewer', 'store.mjs', 'copilot');
  const r = await mcp.call('tools/call', cmd === 'status' ? { name: 'load_status', arguments: { collection: a } } : { name: 'load_store', arguments: { collection: a, action: cmd } });
  console.log(JSON.stringify(JSON.parse(r.result.content[0].text), null, 1));
} else { console.error('usage: store.mjs put <folder> <collection> | status|start|stop <collection>'); process.exit(2); }
