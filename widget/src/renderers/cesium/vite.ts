/**
 * Cesium's own build steps. Its web workers normally load from beside its script, and a widget has no such place.
 * So the few we use become one classic script, held as text in the page. A host's policy and an `about:srcdoc`
 * page allow that much; they don't all allow module workers, or a worker that loads a second script.
 */
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import type { UserConfig } from 'vite';

// Named by Cesium's TaskProcessor: the ground's mesh, and finding where a ray meets it. A new one fails loudly in workers.ts.
const WORKERS = ['createVerticesFromHeightmap', 'incrementallyBuildTerrainPicker'];
// Any file we failed to bundle then can't load at all, instead of quietly coming from somewhere else.
const NOWHERE = JSON.stringify('https://not-bundled.invalid/');
const checks = (code: string) => code.replace(/\/\/>>includeStart\('debug'[\s\S]*?\/\/>>includeEnd\('debug'\);?/g, '');

const config: UserConfig = {
  define: { CESIUM_BASE_URL: NOWHERE },
  plugins: [{
    name: 'cesium-workers',
    resolveId: (id) => (id === 'virtual:cesium-workers' ? `\0${id}` : null),
    async load(id) {
      if (id !== '\0virtual:cesium-workers') return null;
      const contents = `const all = {${WORKERS.map((w) => `${w}: () => require('@cesium/engine/Source/Workers/${w}.js')`).join(',')}}; all[self.name]();`;
      const out = await build({ stdin: { contents, resolveDir: fileURLToPath(new URL('.', import.meta.url)) }, bundle: true, minify: true, write: false, format: 'iife', target: 'es2022', define: { 'import.meta.url': NOWHERE }, logLevel: 'error' });
      return `export default ${JSON.stringify(out.outputFiles[0].text)}`;
    },
  }, {
    // Cesium marks its argument checks so a release can drop them, as its own release does.
    name: 'cesium-release', apply: 'build', enforce: 'pre',
    transform: (code, id) => (/@cesium\/(engine|core)\//.test(id) && code.includes('>>includeStart') ? { code: checks(code), map: null } : null),
  }],
};
export default config;
