// Builds one page for each engine that has a renderer, side by side, into dist/widget. And report.json: the same
// page, always Leaflet, in parts for the server to put inside a report's HTML file (src/report/html.ts).
import { execFile } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { build } from 'vite';
const run = promisify(execFile), out = new URL('../dist/widget/', import.meta.url), cwd = new URL('.', import.meta.url);
mkdirSync(out, { recursive: true });
const engines = readdirSync(new URL('src/renderers/', cwd), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
await Promise.all(engines.map(async (e) => {
  await run('npx', ['vite', 'build', '--logLevel', 'warn'], { cwd, env: { ...process.env, ENGINE: e } });
  const to = new URL(e === 'leaflet' ? 'map.html' : `map-${e}.html`, out);
  copyFileSync(new URL(`dist/${e}/index.html`, cwd), to);
  console.log(`${e}: ${(statSync(to).size / 1e6).toFixed(2)} MB`);
}));

/** index.html's own styles, held to the live map so they can't touch the report around it. */
function scoped(css) {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, '');
  if (plain.includes('@')) throw new Error('index.html has an @ rule: teach scoped() about it');
  return plain.replace(/([^{}]+)\{([^{}]*)\}/g, (_, sel, body) => `${sel.split(',').map((x) => x.trim()).map((x) => (/^(html|body|:root)$/.test(x) ? '.live' : /^(:root|\.subsurface)/.test(x) ? x.replace(/^\S+/, '$& .live') : `.live ${x}`)).join(',')}{${body.trim()}}\n`);
}
const page = readFileSync(new URL('index.html', cwd), 'utf8'), own = /<style>([\s\S]*?)<\/style>/.exec(page)[1], app = /<div id="app">[\s\S]*<\/div>(?=\s*<script)/.exec(page)[0];
const made = await build({ configFile: false, root: fileURLToPath(cwd), logLevel: 'warn', build: { write: false, assetsInlineLimit: 1e6, rollupOptions: { input: fileURLToPath(new URL('src/hosts/report.ts', cwd)), output: { format: 'iife', inlineDynamicImports: true } } } });
const files = [made].flat().flatMap((m) => m.output), js = files.filter((f) => f.type === 'chunk').map((f) => f.code).join('\n'), css = files.filter((f) => f.fileName.endsWith('.css')).map((f) => String(f.source)).join('\n');
// It goes inside a <script> element and is allowed by its hash: nothing may end the element early, or be changed as it is read.
const safe = js.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--').replace(/\r\n?/g, '\n');
writeFileSync(new URL('report.json', out), JSON.stringify({ app, css: `${css}\n${scoped(own)}.live{color-scheme:light}.live #app{min-height:640px}`, js: safe }));
console.log(`report: ${(statSync(new URL('report.json', out)).size / 1e6).toFixed(2)} MB`);
