// Builds one page for each engine that has a renderer, side by side, into dist/widget.
import { execFile } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { promisify } from 'node:util';
const run = promisify(execFile), out = new URL('../dist/widget/', import.meta.url), cwd = new URL('.', import.meta.url);
mkdirSync(out, { recursive: true });
const engines = readdirSync(new URL('src/renderers/', cwd), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
await Promise.all(engines.map(async (e) => {
  await run('npx', ['vite', 'build', '--logLevel', 'warn'], { cwd, env: { ...process.env, ENGINE: e } });
  const to = new URL(e === 'leaflet' ? 'map.html' : `map-${e}.html`, out);
  copyFileSync(new URL(`dist/${e}/index.html`, cwd), to);
  console.log(`${e}: ${(statSync(to).size / 1e6).toFixed(2)} MB`);
}));
