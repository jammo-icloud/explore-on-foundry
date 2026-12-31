import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// One self-contained HTML file for each engine: ENGINE=mapbox npx vite build. The MCP resource serves it as is.
// Every page is the same code; only #engine differs. Nothing loads from a CDN.
const engine = process.env.ENGINE ?? 'leaflet', at = (p: string) => fileURLToPath(new URL(p, import.meta.url)), dir = at(`./src/renderers/${engine}`);
if (!existsSync(dir)) throw new Error(`no renderer called ${engine}`);
// An engine that needs its own build steps keeps them in its folder, as vite.ts.
const own = existsSync(`${dir}/vite.ts`) ? (await import(`${dir}/vite.ts`)).default : {};
export default defineConfig({
  ...own,
  plugins: [...(own.plugins ?? []), viteSingleFile()],
  resolve: { alias: { '#engine': `${dir}/index.ts` } },
  build: { ...own.build, outDir: `dist/${engine}`, emptyOutDir: true },
});
