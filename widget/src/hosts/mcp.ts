/** The page inside a chat (MCP Apps). The host passes show_map's result, a small reference; the map itself comes from map_data. */
import { App } from '@modelcontextprotocol/ext-apps';
import type { MapView } from '../../../src/lib/map';
import { sceneOf } from '../../../src/map/scene';
import { azureBasemap, renewing } from '../core/basemap';
import type { Page } from '../core/page';

export function mcpHost(page: Page) {
  const app = new App({ name: 'Explore map', version: '0.2.0' }, {}, { autoResize: true });
  let given: Record<string, unknown> | null = null;
  const load = async (args: Record<string, unknown>): Promise<MapView> => {
    const r: any = await app.callServerTool({ name: 'map_data', arguments: args });
    if (r?.isError || r?.structuredContent?.kind !== 'explore.map_view') throw new Error(r?.content?.[0]?.text ?? 'no map data');
    return r.structuredContent;
  };
  const show = (v: MapView, args: Record<string, unknown> | null) => page.show(sceneOf(v),
    v.maps && azureBasemap(v.maps, async () => (args ? (await load(args)).maps : null)),
    v.engine_access ? renewing(v.engine_access, async () => (args ? (await load(args)).engine_access ?? null : null)) : null, undefined,
    async (p) => {
      const r: any = await app.callServerTool({ name: 'map_picture', arguments: { doc_id: p.doc_id, figure: p.figure } }), img = r?.content?.find((c: any) => c.type === 'image');
      if (r?.isError || !img) throw new Error(r?.content?.[0]?.text ?? 'no picture');
      return createImageBitmap(new Blob([Uint8Array.from(atob(img.data), (c) => c.charCodeAt(0))], { type: 'image/png' }));
    },
    async (doc_id) => {
      const r: any = await app.callServerTool({ name: 'map_mesh', arguments: { doc_id } }), m = r?.structuredContent;
      if (r?.isError || m?.kind !== 'explore.mesh') throw new Error(r?.content?.[0]?.text ?? 'no surface');
      return m;
    });
  app.ontoolinput = (p: any) => { given = p?.arguments ?? null; };
  app.ontoolresult = async (r: any) => {
    if (r?.isError) return page.say(`Map not shown: ${r?.content?.[0]?.text ?? 'error'}`);
    const sc = r?.structuredContent, args = sc?.arguments ?? given;
    if (sc?.kind === 'explore.map_view') return show(sc, args);
    if (!args) return page.say('No map arguments in the result');
    page.say(sc?.title ? `${sc.title} (loading…)` : 'Loading the map…');
    try { await show(await load(args), args); } catch (err) { page.say(`Map data not available: ${(err as Error).message}`); }
  };
  const themed = () => page.theme(app.getHostContext()?.theme === 'dark' ? 'dark' : 'light');
  app.onhostcontextchanged = (c: any) => { if (c?.theme) page.theme(c.theme === 'dark' ? 'dark' : 'light'); };
  return app.connect().then(themed);
}
