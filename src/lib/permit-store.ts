/**
 * Where permits are kept and searched, behind one interface, so that tests can run every tool over them. The live
 * one is the install's own storage and search index; the other is in memory. Who may see a permit is decided in
 * permits.ts, except in `search`, where the rule is part of the search.
 */
import { canSee } from '../core/access';
import type { Erasing } from '../core/erase';
import type { Access, Principal } from '../core/types';
import { deleteDocumentPassages, deletePassages, embed, hybridSearch, upsertPassages, type Hit } from './azure-ai';
import * as store from './doc-store';
import { type AnalyzeResult, type DocumentRecord, embeddingText, type Passage } from './documents';
import type { FigureRecord } from './figures';

export interface PermitStore {
  erasing: Erasing;
  get(id: string): Promise<DocumentRecord | null>;
  list(): Promise<DocumentRecord[]>;
  save(r: DocumentRecord): Promise<void>;
  /** Changes a record that is still there, and never brings back one that was removed: then it returns null. */
  change(id: string, change: (r: DocumentRecord) => DocumentRecord): Promise<DocumentRecord | null>;
  reading(id: string): Promise<AnalyzeResult | null>;
  saveReading(id: string, r: AnalyzeResult): Promise<void>;
  figures(id: string): Promise<FigureRecord[] | null>;
  saveFigures(id: string, figs: FigureRecord[]): Promise<void>;
  /** A figure's picture. Saving it gives the path to ask for it by. */
  saveImage(id: string, key: string, png: Buffer): Promise<string>;
  image(path: string): Promise<Buffer>;
  file(name: string, id: string, pdf: Buffer): Promise<void>;
  original(id: string): Promise<Buffer>;
  /** The record and everything made from its file, but not its passages. */
  remove(id: string): Promise<void>;
  /** Embeds passages and puts them in the search index. */
  index(passages: Passage[], access: Access): Promise<void>;
  /** Takes a permit out of the index. `also`: passages only just put there, which a search may not find yet. */
  unindex(id: string, also?: string[]): Promise<void>;
  search(who: Principal | null, query: string, opts: { top: number; well_id?: string; form?: string }): Promise<Hit[]>;
}

export const livePermits: PermitStore = {
  erasing: store.erasing, get: store.getRecord, list: store.listRecords, save: store.saveRecord, change: store.changeRecord, remove: store.removeRecord,
  reading: store.getReading, saveReading: store.saveReading, figures: store.getFigures, saveFigures: store.saveFigures,
  saveImage: store.saveFigureImage, image: store.getBlob, file: store.fileDocument, original: (id) => store.getBlob(`${id}.pdf`),
  index: async (passages, access) => { if (passages.length) await upsertPassages(passages, await embed(passages.map(embeddingText)), access); },
  unindex: async (id, also = []) => { await deletePassages(also); await deleteDocumentPassages(id); },
  search: async (who, query, opts) => { const [vector] = await embed([query]); return hybridSearch(who, query, vector, opts); },
};

const copy = <T>(v: T): T => structuredClone(v);
/** In memory, for tests. `during` runs while passages are being embedded, which takes a second or more in Azure. With `slow`, a search for a permit's passages does not list them yet. */
export class MemoryPermits implements PermitStore {
  records = new Map<string, DocumentRecord>(); readings = new Map<string, AnalyzeResult>(); figs = new Map<string, FigureRecord[]>(); blobs = new Map<string, Buffer>();
  rows = new Map<string, { p: Passage; access: Access }>();
  during: (() => Promise<unknown>) | null = null; slow = false;
  marks = new Map<string, string>();
  erasing: Erasing = { set: async (id, at) => { this.marks.set(id, at); }, get: async (id) => this.marks.get(id) ?? null, clear: async (id) => { this.marks.delete(id); }, list: async () => [...this.marks].map(([id, at]) => ({ id, at })) };
  async get(id: string) { const r = this.records.get(id); return r ? copy(r) : null; }
  async list() { return [...this.records.values()].map(copy); }
  async save(r: DocumentRecord) { this.records.set(r.doc_id, copy(r)); }
  async change(id: string, change: (r: DocumentRecord) => DocumentRecord) { const r = this.records.get(id); if (!r) return null; const n = copy(change(copy(r))); this.records.set(id, n); return copy(n); }
  async reading(id: string) { const r = this.readings.get(id); return r ? copy(r) : null; }
  async saveReading(id: string, r: AnalyzeResult) { this.readings.set(id, copy(r)); }
  async figures(id: string) { const f = this.figs.get(id); return f ? copy(f) : null; }
  async saveFigures(id: string, f: FigureRecord[]) { this.figs.set(id, copy(f)); }
  async saveImage(id: string, key: string, png: Buffer) { const path = `figures/${id}/${key}.png`; this.blobs.set(path, png); return path; }
  async image(path: string) { const b = this.blobs.get(path); if (!b) throw new Error(`no ${path}`); return b; }
  async file(_: string, id: string, pdf: Buffer) { this.blobs.set(`${id}.pdf`, pdf); }
  original(id: string) { return this.image(`${id}.pdf`); }
  async remove(id: string) { this.records.delete(id); this.readings.delete(id); this.figs.delete(id); for (const k of [...this.blobs.keys()]) if (k === `${id}.pdf` || k.startsWith(`figures/${id}/`)) this.blobs.delete(k); }
  async index(passages: Passage[], access: Access) { await this.during?.(); for (const p of passages) this.rows.set(p.id, { p: copy(p), access: copy(access) }); }
  async unindex(id: string, also: string[] = []) { for (const [k, { p }] of this.rows) if (also.includes(k) || (!this.slow && p.doc_id === id)) this.rows.delete(k); }
  async search(who: Principal | null, query: string, opts: { top: number; well_id?: string; form?: string }) {
    const words = query.toLowerCase().match(/[a-z0-9]+/g) ?? [];
    return [...this.rows.values()].filter(({ p, access }) => canSee(who, access) && (!opts.well_id || p.wells.includes(opts.well_id)) && (!opts.form || p.form === opts.form))
      .map(({ p }): Hit => ({ id: p.id, doc_id: p.doc_id, well_id: p.well_id, wells: p.wells, form: p.form, source_name: p.source_name, page: p.page, section: p.section, text: p.text, box: JSON.stringify(p.box), score: words.filter((w) => p.text.toLowerCase().includes(w)).length }))
      .filter((h) => h.score > 0).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, opts.top);
  }
}
