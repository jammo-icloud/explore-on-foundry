#!/usr/bin/env node
// Runs the unit tests (npm test builds them first). Starts Azurite, Microsoft's local storage emulator, for the storage
// tests, and stops it again. Ends by saying what did not run, and why, so a skipped test never looks like a passed one.
//
//   npm test                     everything
//   npm test -- store capel      only dist/test/store.test.js and capel.test.js
//   AZURITE=1 npm test           use an Azurite that already runs on its usual ports
//   OTWAY_DIR=… CAPEL_DIR=…      folders with real data, for the two tests that need them
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { join } from 'node:path';
import { run } from 'node:test';
import { spec } from 'node:test/reporters';

const root = join(import.meta.dirname, '..'), dir = join(root, 'dist', 'test'), only = process.argv.slice(2);
// From the sources, so a test that was deleted but is still in dist doesn't run.
const names = readdirSync(join(root, 'test')).filter((f) => f.endsWith('.test.ts')).map((f) => f.slice(0, -8)), wrong = only.filter((n) => !names.includes(n));
if (wrong.length) { console.error(`no test file called ${wrong.join(', ')}. There are: ${names.join(', ')}`); process.exit(1); }

const freePort = () => new Promise((ok, no) => { const s = createServer().once('error', no).listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const answers = (port) => new Promise((ok) => { const s = connect(port, '127.0.0.1').once('connect', () => { s.destroy(); ok(true); }).once('error', () => ok(false)); });

/** In memory, on free ports, with a key made for this run. */
async function startAzurite() {
  const [blob, queue, table] = [await freePort(), await freePort(), await freePort()], key = randomBytes(64).toString('base64');
  const bin = join(root, 'node_modules', 'azurite', 'dist', 'src', 'azurite.js');
  if (!existsSync(bin)) throw new Error('it is not installed: run npm ci');
  const child = spawn(process.execPath, [bin, '--silent', '--skipApiVersionCheck', '--disableTelemetry', '--inMemoryPersistence', '--blobPort', blob, '--queuePort', queue, '--tablePort', table].map(String), { cwd: root, env: { ...process.env, AZURITE_ACCOUNTS: `test:${key}` }, stdio: ['ignore', 'ignore', 'pipe'] });
  const gone = new Promise((ok) => child.once('exit', ok)); let said = ''; child.stderr.on('data', (d) => { said += d; }); const stop = () => child.kill();
  process.on('exit', stop); for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(1));
  for (let i = 0; !(await answers(blob) && await answers(table)); i++) {
    if (child.exitCode !== null || i > 300) { stop(); throw new Error(said.trim().slice(0, 500) || 'it did not answer within 30 seconds'); }
    await new Promise((r) => setTimeout(r, 100));
  }
  const at = (port) => `http://127.0.0.1:${port}/test`;
  return { stop, gone, address: `DefaultEndpointsProtocol=http;AccountName=test;AccountKey=${key};BlobEndpoint=${at(blob)};QueueEndpoint=${at(queue)};TableEndpoint=${at(table)};` };
}

let azurite = null;
if (!process.env.AZURITE) try { azurite = await startAzurite(); process.env.AZURITE = azurite.address; } catch (err) { console.error(`Azurite did not start, so the storage tests can't run: ${err.message}`); process.exit(1); }

const skipped = []; let failed = 0;
const tests = run({ files: (only.length ? only : names).map((n) => join(dir, `${n}.test.js`)), concurrency: true });
tests.on('test:pass', (t) => { if (t.skip !== undefined) skipped.push(`${t.name}: ${t.skip || 'no reason given'}`); });
tests.on('test:fail', () => { failed++; });
const shown = tests.compose(spec); shown.pipe(process.stdout);
await new Promise((ok, no) => shown.once('end', ok).once('error', no));
azurite?.stop(); await azurite?.gone;
console.log(skipped.length ? `\nNOT RUN: ${skipped.length} skipped\n${skipped.map((s) => `  - ${s}`).join('\n')}` : '\nNothing was skipped.');
process.exit(failed ? 1 : 0);
