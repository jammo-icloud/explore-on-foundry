/** The core's search index in Azure AI Search: keyword and vector together, with the access rule inside the query. */
import { searchFilter } from './access';
import { entityId } from './component';
import type { SearchIndex } from './store';
import type { DocRecord, Evidence, Principal } from './types';

type Call = (method: string, path: string, body: unknown) => Promise<unknown>;
const q = (s: string) => `'${s.replace(/'/g, "''")}'`;

export function evidenceIndex(name: string, dimensions: number) {
  const f = (n: string, type = 'Edm.String', more: object = {}) => ({ name: n, type, ...more });
  return {
    name,
    fields: [
      f('id', 'Edm.String', { key: true, filterable: true }), f('doc_id', 'Edm.String', { filterable: true }), f('type', 'Edm.String', { filterable: true }),
      f('entities', 'Collection(Edm.String)', { filterable: true }), f('scope', 'Edm.String', { filterable: true }), f('owner', 'Edm.String', { filterable: true }), f('groups', 'Collection(Edm.String)', { filterable: true }),
      f('section', 'Edm.String', { searchable: true, analyzer: 'en.microsoft' }), f('text', 'Edm.String', { searchable: true, analyzer: 'en.microsoft' }),
      f('embedding', 'Collection(Edm.Single)', { searchable: true, retrievable: false, dimensions, vectorSearchProfile: 'hnsw' }),
    ],
    vectorSearch: { algorithms: [{ name: 'hnsw-alg', kind: 'hnsw' }], profiles: [{ name: 'hnsw', algorithm: 'hnsw-alg' }] },
  };
}

export class AzureIndex implements SearchIndex {
  constructor(private name: string, private call: Call, private embed: (texts: string[]) => Promise<number[][]>) {}

  private async ids(docId: string): Promise<string[]> {
    const r = await this.call('POST', `/indexes/${this.name}/docs/search`, { search: '*', filter: `doc_id eq ${q(docId)}`, select: 'id', top: 1000 }) as { value: Array<{ id: string }> };
    return r.value.map((v) => v.id);
  }
  private async send(value: object[]) { for (let i = 0; i < value.length; i += 500) await this.call('POST', `/indexes/${this.name}/docs/index`, { value: value.slice(i, i + 500) }); }

  async put(doc: DocRecord, evidence: Evidence[]) {
    const vectors = await this.embed(evidence.map((e) => `${e.about?.name ?? (e.entities.length && e.figure ? e.entities.map((x) => x.name).slice(0, 8).join(', ') : 'No single well')}. ${doc.type}. ${doc.source_name}. ${e.section || 'no section'}. ${e.text}`));
    const keep = new Set(evidence.map((e) => e.id));
    await this.send((await this.ids(doc.doc_id)).filter((id) => !keep.has(id)).map((id) => ({ '@search.action': 'delete', id })));
    await this.send(evidence.map((e, i) => ({
      '@search.action': 'upload', id: e.id, doc_id: e.doc_id, type: e.type, entities: e.entities.map(entityId), scope: doc.access.scope, owner: doc.access.owner, groups: doc.access.groups, section: e.section, text: e.text, embedding: vectors[i],
    })));
  }
  async remove(docId: string, also: string[] = []) {
    await this.send(also.map((id) => ({ '@search.action': 'delete', id })));
    for (;;) { const ids = await this.ids(docId); await this.send(ids.map((id) => ({ '@search.action': 'delete', id }))); if (ids.length < 1000) return; }
  }
  async search(who: Principal | null, query: string, opts: { top: number; entity?: string; type?: string; docs?: string[] }) {
    const [vector] = await this.embed([query]);
    const filter = [searchFilter(who), opts.entity && `entities/any(e: e eq ${q(opts.entity)})`, opts.type && `type eq ${q(opts.type)}`, opts.docs && `search.in(doc_id, ${q(opts.docs.join(','))})`].filter(Boolean).join(' and ');
    const r = await this.call('POST', `/indexes/${this.name}/docs/search`, {
      search: query, top: opts.top, queryType: 'simple', searchFields: 'text,section', select: 'id,doc_id', filter, vectorQueries: [{ kind: 'vector', vector, fields: 'embedding', k: 50 }], vectorFilterMode: 'preFilter',
    }) as { value: Array<{ id: string; doc_id: string }> };
    return r.value.map(({ id, doc_id }) => ({ id, doc_id }));
  }
}
