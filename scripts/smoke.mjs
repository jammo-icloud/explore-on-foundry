// Smoke test for the deployed MCP server. Called by smoke.sh, which passes the tokens in the
// environment so they never appear on a command line or in output.
//
// Checks that the endpoint refuses anyone without an Entra token for it (no token, or a token
// for another audience), and that the tools work for a signed-in caller.

import { readFileSync } from 'node:fs';
import { saved } from './install.mjs';

const url = process.env.MCP_URL;
const copilot = process.env.MCP_APP === 'copilot'; // which of the two apps this is
const tokens = {
  mcp: process.env.MCP_TOKEN,          // the signed-in user's token for the endpoint (Azure CLI)
  other: process.env.MCP_WRONG_TOKEN,  // a real token for another audience (Azure Resource Manager)
};
if (!url || !tokens.mcp) {
  console.error('MCP_URL and MCP_TOKEN are required');
  process.exit(2);
}

const headers = (token, session) => ({
  'Content-Type': 'application/json',
  Accept: 'application/json, text/event-stream',
  ...(token ? { Authorization: `Bearer ${token}` } : {}),
  ...(session ? { 'mcp-session-id': session } : {}),
});

let id = 0;
async function rpc(method, params, token, session) {
  const res = await fetch(url, {
    method: 'POST',
    headers: headers(token, session),
    body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
  });
  const text = await res.text();
  let body = null;
  if (res.ok && text) {
    // Streamable HTTP may answer as plain JSON or as an SSE stream.
    const data = (res.headers.get('content-type') ?? '').includes('event-stream')
      ? text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).pop()
      : text;
    body = data ? JSON.parse(data) : null;
  }
  return { status: res.status, session: res.headers.get('mcp-session-id'), body, www: res.headers.get('www-authenticate') };
}

const init = { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } };
const results = [];
const check = (name, pass, detail) => results.push({ name, pass, detail });

// 1. Refusals
const anon = await rpc('initialize', init);
check('no token is refused', anon.status === 401, `expect 401, got ${anon.status}`);
check('the refusal says how to sign in (protected resource metadata)', /resource_metadata|Bearer/i.test(anon.www ?? ''), anon.www ?? 'no WWW-Authenticate');
if (tokens.other) {
  const r = await rpc('initialize', init, tokens.other);
  check('a token for another audience is refused', r.status === 401 || r.status === 403, `expect 401 or 403, got ${r.status}`);
}

// 2. A signed-in caller works end to end
const hello = await rpc('initialize', init, tokens.mcp);
check('a signed-in caller initializes', hello.status === 200 && !!hello.body?.result, `status ${hello.status}`);
const session = hello.session;
const keys = { mcp: tokens.mcp }; // the calls below pass keys.mcp as the bearer token

// MCP clients also try a GET for an event stream. It must be refused at once: a hanging one holds a request slot.
const stream = await fetch(url, { headers: { ...headers(tokens.mcp), Accept: 'text/event-stream' }, signal: AbortSignal.timeout(15_000) }).then((r) => r.status, (e) => e.name);
check('a GET (event stream) is refused at once, not left hanging', stream === 405, `expect 405, got ${stream}`);

const list = await rpc('tools/list', {}, keys.mcp, session);
const names = (list.body?.result?.tools ?? []).map((t) => t.name).sort();
const expected = copilot ? ['add_starter_set', 'answer_question', 'approve_rule', 'ask_advisor', 'create_report', 'delete_document', 'delete_findings', 'delete_map_style', 'file_questions', 'get_started', 'import_documents', 'list_documents', 'list_findings', 'list_map_styles', 'load_status', 'load_store', 'map_data', 'map_mesh', 'map_picture', 'remove_shared_document', 'review_data', 'save_findings', 'save_map_style', 'share_document', 'show_map', 'undo_rule'] : ['calculate', 'get_document', 'get_earthquake', 'get_well', 'increase_injection_rate', 'list_documents', 'map_data', 'map_mesh', 'map_picture', 'publish_well_record', 'read_pages', 'reduce_injection_rate', 'search_documents', 'search_earthquakes', 'search_subsurface', 'show_map', 'shut_in_well', 'subsurface_wells', 'wells_near'];
check(copilot ? "only Copilot's tools" : 'only the tools for agents, and nothing done in a person\'s name', expected.join() === names.join(), names.join(', '));
const tools = list.body?.result?.tools ?? [];
const unlabelled = tools.filter((t) => typeof t.annotations?.readOnlyHint !== 'boolean').map((t) => t.name);
check('every tool says whether it is read-only (Copilot asks only before actions)', unlabelled.length === 0, unlabelled.join(', ') || 'all labelled');
const showMapTool = (list.body?.result?.tools ?? []).find((t) => t.name === 'show_map');
check('show_map names its widget (_meta.ui.resourceUri)', showMapTool?._meta?.ui?.resourceUri === 'ui://explore/map.html', JSON.stringify(showMapTool?._meta ?? null));

if (!copilot) {
const call = await rpc('tools/call', {
  name: 'search_earthquakes',
  arguments: { latitude: 31.9, longitude: -103.5, radius_km: 100, min_magnitude: 3, days: 30 },
}, keys.mcp, session);
let payload = null;
try { payload = JSON.parse(call.body?.result?.content?.[0]?.text ?? 'null'); } catch { /* reported below */ }
const events = payload?.earthquakes;
check('Permian search returns events from the saved USGS copy', Array.isArray(events) && !payload.error && Boolean(payload.data_as_of),
  Array.isArray(events) ? `${events.length} M3+ events within 100 km in 30 days` : JSON.stringify(payload ?? call.body).slice(0, 200));
}

// The map: the widget resource, and show_map's two parts (summary for the model, MapView for the widget).
const widget = await rpc('resources/read', { uri: 'ui://explore/map.html' }, keys.mcp, session);
const wc = widget.body?.result?.contents?.[0];
check('the map widget is served (text/html;profile=mcp-app)',
  wc?.mimeType === 'text/html;profile=mcp-app' && (wc?.text ?? '').includes('atlas.microsoft.com'),
  wc ? `${wc.mimeType}, ${wc.text?.length ?? 0} bytes` : JSON.stringify(widget.body).slice(0, 200));
// The CSP: MCP Apps hosts (Copilot included) read _meta.ui.csp from the read contents.
check('the widget declares Azure Maps in its CSP, on resources/read', (wc?._meta?.ui?.csp?.connectDomains ?? []).includes('https://atlas.microsoft.com'),
  JSON.stringify(wc?._meta ?? null));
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

// The first thing someone new asks. Everything it suggests must be about something that is there.
if (copilot) {
  const r = await rpc('tools/call', { name: 'get_started', arguments: {} }, keys.mcp, session); let g = null;
  try { g = JSON.parse(r.body?.result?.content?.[0]?.text ?? 'null'); } catch { /* below */ }
  check('get_started says what is here and what to ask', Array.isArray(g?.try_these) && Array.isArray(g?.starter_sets) && (g.try_these.length > 0 || g.starter_sets.length > 0), g?.try_these ? `${g.try_these.length} questions, ${g.you_can_see.subsurface_files} subsurface files` : JSON.stringify(r.body).slice(0, 300));
}

// Documents: permits and subsurface files (both may be empty on a new build).
const docs = await rpc('tools/call', { name: 'list_documents', arguments: {} }, keys.mcp, session);
let docList = null;
try { docList = JSON.parse(docs.body?.result?.content?.[0]?.text ?? 'null'); } catch { /* below */ }
check('list_documents reads permits and subsurface files', Array.isArray(docList?.permits) && Array.isArray(docList?.subsurface?.files),
  docList?.permits ? `${docList.permits.length} permits, ${docList.subsurface.count} subsurface files, ${docList.being_read.length} being read` : JSON.stringify(docs.body).slice(0, 300));

if (!copilot) {
// Wells: a read only. Smoke never calls an action, so it never changes a well.
const near = await rpc('tools/call', { name: 'wells_near', arguments: { latitude: 31.9, longitude: -103.5, radius_km: 50, limit: 3 } }, keys.mcp, session);
let wells = null;
try { wells = JSON.parse(near.body?.result?.content?.[0]?.text ?? 'null'); } catch { /* reported below */ }
check('wells_near reads the synthetic fleet (and its action log)', Array.isArray(wells?.wells) && wells.wells.length > 0 && !wells.error,
  wells?.wells ? `${wells.count} wells within 50 km of the basin centre; nearest ${wells.wells[0].well_id} at ${wells.wells[0].distance_km} km` : JSON.stringify(wells ?? near.body).slice(0, 200));
} else {
  // The whole path: this app, the Foundry agent, and its tools in the other app.
  const started = Date.now();
  // Only some installs know about disposal wells. The others are asked something their agent needs a tool for too.
  const profile = process.env.COMPANY_PROFILE || saved('COMPANY_PROFILE') || 'otway', fleet = JSON.parse(readFileSync(new URL(`../profiles/${profile}.json`, import.meta.url), 'utf8')).assistant.packs.includes('disposal-wells');
  const asked = await rpc('tools/call', { name: 'ask_advisor', arguments: { question: fleet ? 'List the three disposal wells closest to Pecos.' : 'Which subsurface files do we have? Look them up.' } }, keys.mcp, session);
  let answer = null;
  try { answer = JSON.parse(asked.body?.result?.content?.[0]?.text ?? 'null'); } catch { /* reported below */ }
  check('ask_advisor answers through Foundry and the tools app', fleet ? /SWD-\d{3}/.test(answer?.answer ?? '') && answer.tools_used?.some((t) => t.name === 'wells_near' && !t.error) : (answer?.answer ?? '').length > 20 && answer.tools_used?.some((t) => /^(list_documents|search_subsurface|subsurface_wells)$/.test(t.name) && !t.error),
    answer?.answer ? `${Date.now() - started} ms, ${answer.tools_used.map((t) => t.name).join(' > ')}` : JSON.stringify(answer ?? asked.body).slice(0, 200));
}

// Report
let failed = 0;
for (const r of results) {
  if (!r.pass) failed++;
  console.log(`${r.pass ? '  pass' : '  FAIL'}  ${r.name}${r.detail ? `  (${r.detail})` : ''}`);
}
process.exit(failed ? 1 : 0);
