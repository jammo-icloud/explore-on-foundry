import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// One self-contained HTML file: the MCP resource serves it as is.
// The Azure Maps SDK stays on Microsoft's CDN (index.html), declared in the resource's CSP.
export default defineConfig({
  plugins: [viteSingleFile()],
  build: { outDir: 'dist', emptyOutDir: true },
});
