// Smoke test for the deployed MCP server. Called by smoke.sh, which passes the
// keys in the environment so they never appear on a command line or in output.
//
// Checks that the endpoint is closed to everyone except a caller holding the
// mcp_extension key, and that the tools work for that caller.

const url = process.env.MCP_URL;
const keys = {
  mcp: process.env.KEY_MCP,
  fn: process.env.KEY_FUNCTION,
};
if (!url || !keys.mcp) {
  console.error('MCP_URL and KEY_MCP are required');
  process.exit(2);
}

const headers = (key, session) => ({
  'Content-Type': 'application/json',
  Accept: 'application/json, text/event-stream',
  ...(key ? { 'x-functions-key': key } : {}),
  ...(session ? { 'mcp-session-id': session } : {}),
});

let id = 0;
async function rpc(method, params, key, session) {
  const res = await fetch(url, {
    method: 'POST',
    headers: headers(key, session),
    body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
  });
  const text = await res.text();
  let body = null;
  if (res.ok && text) {
    // Streamable HTTP may answer as plain JSON or as an SSE stream.
    const data = text.trim().startsWith('{')
      ? text
      : text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).pop();
    body = data ? JSON.parse(data) : null;
  }
  return { status: res.status, session: res.headers.get('mcp-session-id'), body };
}

const init = { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } };
const results = [];
const check = (name, pass, detail) => results.push({ name, pass, detail });

// 1. Refusals
check('no key is refused', (await rpc('initialize', init)).status === 401, 'expect 401');
check('wrong key is refused', (await rpc('initialize', init, 'not-a-real-key')).status === 401, 'expect 401');
if (keys.fn) {
  const r = await rpc('initialize', init, keys.fn);
  check('default function key is refused', r.status === 403, `expect 403, got ${r.status}`);
}

// 2. The mcp_extension key works end to end
const hello = await rpc('initialize', init, keys.mcp);
check('mcp_extension key initializes', hello.status === 200 && !!hello.body?.result, `status ${hello.status}`);
const session = hello.session;
await fetch(url, { method: 'POST', headers: headers(keys.mcp, session), body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });

const list = await rpc('tools/list', {}, keys.mcp, session);
const names = (list.body?.result?.tools ?? []).map((t) => t.name).sort();
const expected = ['get_document', 'get_earthquake', 'get_well', 'import_documents', 'increase_injection_rate', 'list_documents', 'map_data', 'publish_well_record', 'reduce_injection_rate', 'search_documents', 'search_earthquakes', 'show_map', 'shut_in_well', 'wells_near'];
check('all fourteen tools listed (seismic, wells, map, documents)', expected.every((n) => names.includes(n)), names.join(', '));
const showMapTool = (list.body?.result?.tools ?? []).find((t) => t.name === 'show_map');
check('show_map names its widget (_meta.ui.resourceUri)', showMapTool?._meta?.ui?.resourceUri === 'ui://explore/map.html', JSON.stringify(showMapTool?._meta ?? null));

const call = await rpc('tools/call', {
  name: 'search_earthquakes',
  arguments: { latitude: 31.9, longitude: -103.5, radius_km: 100, min_magnitude: 3, days: 30 },
}, keys.mcp, session);
let payload = null;
try { payload = JSON.parse(call.body?.result?.content?.[0]?.text ?? 'null'); } catch { /* reported below */ }
const events = payload?.earthquakes;
check('Permian search returns events from USGS', Array.isArray(events) && !payload.error,
  Array.isArray(events) ? `${events.length} M3+ events within 100 km in 30 days` : JSON.stringify(payload ?? call.body).slice(0, 200));

// The map: the widget resource, and show_map's two parts (summary for the model, MapView for the widget).
const widget = await rpc('resources/read', { uri: 'ui://explore/map.html' }, keys.mcp, session);
const wc = widget.body?.result?.contents?.[0];
check('the map widget is served (text/html;profile=mcp-app)',
  wc?.mimeType === 'text/html;profile=mcp-app' && (wc?.text ?? '').includes('atlas.microsoft.com'),
  wc ? `${wc.mimeType}, ${wc.text?.length ?? 0} bytes` : JSON.stringify(widget.body).slice(0, 200));
// The CSP: MCP Apps hosts read _meta.ui from the resource. The Functions host returns it on
// resources/list only, not on the read contents (seen 2026-11-19); check where it really is.
const listed = await rpc('resources/list', {}, keys.mcp, session);
const listedCsp = (listed.body?.result?.resources ?? []).find((r) => r.uri === 'ui://explore/map.html')?._meta?.ui?.csp;
check('the widget declares Azure Maps in its CSP (on resources/list)', (listedCsp?.connectDomains ?? []).includes('https://atlas.microsoft.com'),
  `list: ${JSON.stringify(listedCsp ?? null)}; read contents: ${wc?._meta ? 'has _meta' : 'no _meta (Functions host)'}`);
const shown = await rpc('tools/call', { name: 'show_map', arguments: { focus_well: 'SWD-014', months: 12 } }, keys.mcp, session);
const shownSize = JSON.stringify(shown.body?.result ?? {}).length;
check('show_map stays small (the model reads all of it): a summary and a reference',
  shown.body?.result?.structuredContent?.kind === 'explore.map_ref' && shownSize < 2000, `${shownSize} bytes`);
const full = await rpc('tools/call', { name: 'map_data', arguments: { focus_well: 'SWD-014', months: 12 } }, keys.mcp, session);
const view = full.body?.result?.structuredContent;
check('map_data returns the full map (box, period, series) for the widget',
  view?.kind === 'explore.map_view' && view.bbox && view.series?.[0]?.entity_id === 'SWD-014',
  view ? `${view.summary.wells} wells, ${view.summary.earthquakes} quakes, ${JSON.stringify(view).length} bytes` : JSON.stringify(full.body).slice(0, 300));
check('map_data carries an Azure Maps SAS token for the widget', view?.maps?.auth === 'sas' && view.maps.token?.length > 50,
  view?.maps ? `expires ${view.maps.expires_at}` : 'no token (MAPS_* settings or the listSas role missing)');

// Documents: list_documents reads the inbox and the records (both may be empty on a new build).
const docs = await rpc('tools/call', { name: 'list_documents', arguments: {} }, keys.mcp, session);
let docList = null;
try { docList = JSON.parse(docs.body?.result?.content?.[0]?.text ?? 'null'); } catch { /* below */ }
check('list_documents reads the inbox and the document records', Array.isArray(docList?.inbox) && Array.isArray(docList?.imported),
  docList ? `${docList.inbox.length} in the inbox, ${docList.imported.length} imported` : JSON.stringify(docs.body).slice(0, 300));

// Wells: a read only. Smoke never calls an action, so it never changes a well.
const near = await rpc('tools/call', { name: 'wells_near', arguments: { latitude: 31.9, longitude: -103.5, radius_km: 50, limit: 3 } }, keys.mcp, session);
let wells = null;
try { wells = JSON.parse(near.body?.result?.content?.[0]?.text ?? 'null'); } catch { /* reported below */ }
check('wells_near reads the synthetic fleet (and its action log)', Array.isArray(wells?.wells) && wells.wells.length > 0 && !wells.error,
  wells?.wells ? `${wells.count} wells within 50 km of the basin centre; nearest ${wells.wells[0].well_id} at ${wells.wells[0].distance_km} km` : JSON.stringify(wells ?? near.body).slice(0, 200));

// Report
let failed = 0;
for (const r of results) {
  if (!r.pass) failed++;
  console.log(`${r.pass ? '  pass' : '  FAIL'}  ${r.name}${r.detail ? `  (${r.detail})` : ''}`);
}
process.exit(failed ? 1 : 0);
