// The document tools from the command line, as an MCP client: through the MCP gateway as
// foundry-mcp while one is on (docs/gateway-hook.md), else the Function directly.
//
//   node scripts/docs.mjs list [well]            inbox and imported documents
//   node scripts/docs.mjs import all|a.pdf,b.pdf queue files for import (an action; decided by the gateway while one is on)
//   node scripts/docs.mjs search "query" [well]  hybrid search with citations
//   node scripts/docs.mjs get <doc_id>           one document's facts and their checks
import { connect } from './mcp-client.mjs';

const [cmd, a1, a2] = process.argv.slice(2);
const calls = {
  list: () => ['list_documents', a1 ? { well_id: a1 } : {}],
  import: () => ['import_documents', { names: a1 ?? 'all' }],
  search: () => ['search_documents', { query: a1, ...(a2 ? { well_id: a2 } : {}) }],
  get: () => ['get_document', { doc_id: a1 }],
};
if (!calls[cmd]) { console.error('usage: docs.mjs list [well] | import all|names | search "query" [well] | get <doc_id>'); process.exit(2); }
const [name, args] = calls[cmd]();
const mcp = await connect('foundry', 'docs.mjs');
const body = await mcp.call('tools/call', { name, arguments: args });
const r = body.result;
if (body.error || r?.isError) { console.error(`${name} via ${mcp.via}: ${JSON.stringify(body.error ?? r.content?.[0]?.text)}`); process.exit(1); }
const text = r.content?.[0]?.text ?? '';
try { console.log(JSON.stringify(JSON.parse(text), null, 1)); } catch { console.log(text); }
console.error(`(${name} via ${mcp.via})`);
