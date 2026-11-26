import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// One self-contained HTML file: the MCP resource serves it as is.
// Leaflet is bundled in; nothing loads from a CDN. Map tiles are fetched from atlas.microsoft.com
// (connect-src), which the resource's CSP declares (src/mcp/map.ts).
export default defineConfig({
  plugins: [viteSingleFile()],
  build: { outDir: 'dist', emptyOutDir: true },
});
