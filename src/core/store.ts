/**
 * Where the core keeps things, behind two small interfaces so either can be swapped: the store (files,
 * readings, claims, evidence, approvals) and the search index. The versions here are in memory, for tests
 * and local runs; store-azure.ts has Blob and Table storage.
 */
import { canSee } from './access';
import type { ApprovedRule, Rule } from './profile';
import type { Claim, DocRecord, Evidence, Principal } from './types';

export interface Parts { claims: Claim[]; evidence: Evidence[] }
export interface Event { at: string; by: string; what: string; doc_id?: string; detail?: string }

/** 'shared': who put a file in the store from a chat. 'removed': a steward took it out, and it stays out. 'erasing': deleted in the last hour (erase.ts). */
export type MarkKind = 'shared' | 'removed' | 'erasing';
export interface Mark { by: string; at: string }

export interface CoreStore {
  /** Originals and readings never change: a second put of the same id is ignored. */
  putOriginal(docId: string, bytes: Buffer): Promise<void>;
  getOriginal(docId: string): Promise<Buffer | null>;
  putReading(docId: string, reader: string, reading: unknown): Promise<void>;
  getReading(docId: string, reader: string): Promise<unknown | null>;
  /** Pictures from the file, by the name its evidence gives them. */
  putPicture(docId: string, name: string, png: Buffer): Promise<void>;
  getPicture(docId: string, name: string): Promise<Buffer | null>;
  /** What a slower look found, step by step (later.ts). */
  putLearned(docId: string, reader: string, step: string, value: unknown): Promise<void>;
  getLearned(docId: string, reader: string): Promise<Record<string, unknown>>;
  /** Replaces everything this file said. The document record is saved last, by the caller: it is the commit. */
  putParts(docId: string, parts: Parts): Promise<void>;
  getParts(docId: string): Promise<Parts | null>;
  putDoc(doc: DocRecord): Promise<void>;
  getDoc(docId: string): Promise<DocRecord | null>;
  /** Changes a record that is still there, and never brings back one that was removed: then it returns null. `change` may run again if someone else got in between. */
  changeDoc(docId: string, change: (d: DocRecord) => DocRecord): Promise<DocRecord | null>;
  listDocs(): Promise<DocRecord[]>;
  remove(docId: string): Promise<void>;
  /** Approved rules, oldest first. addRule fails if another approval got there first. */
  rules(): Promise<ApprovedRule[]>;
  addRule(expected: number, rule: Rule, by: string, reason: string): Promise<ApprovedRule>;
  undoRule(version: number, by: string): Promise<void>;
  log(e: Event): Promise<void>;
  /** Facts about a file that outlive its record. */
  mark(kind: MarkKind, docId: string, m: Mark): Promise<void>;
  marked(kind: MarkKind, docId: string): Promise<Mark | null>;
  unmark(kind: MarkKind, docId: string): Promise<void>;
  allMarked(kind: MarkKind): Promise<Array<{ id: string } & Mark>>;
}

export interface SearchIndex {
  put(doc: DocRecord, evidence: Evidence[]): Promise<void>;
  /** Takes a file out. `also`: passages that may be too new for a search to list. */
  remove(docId: string, also?: string[]): Promise<void>;
  /** Ids of the best matches this person may see. The access filter runs inside the search. */
  search(who: Principal | null, query: string, opts: { top: number; entity?: string; type?: string; docs?: string[] }): Promise<Array<{ id: string; doc_id: string }>>;
}

const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v));

export class MemoryStore implements CoreStore {
  originals = new Map<string, Buffer>(); pictures = new Map<string, Buffer>(); readings = new Map<string, unknown>(); learned = new Map<string, unknown>(); parts = new Map<string, Parts>(); docs = new Map<string, DocRecord>();
  approved: ApprovedRule[] = []; events: Event[] = []; marks = new Map<string, Mark>();
  async putOriginal(id: string, b: Buffer) { if (!this.originals.has(id)) this.originals.set(id, b); }
  async getOriginal(id: string) { return this.originals.get(id) ?? null; }
  async putPicture(id: string, name: string, b: Buffer) { this.pictures.set(`${id}/${name}`, b); }
  async getPicture(id: string, name: string) { return this.pictures.get(`${id}/${name}`) ?? null; }
  async putReading(id: string, reader: string, r: unknown) { const k = `${id}/${reader}`; if (!this.readings.has(k)) this.readings.set(k, r); }
  async getReading(id: string, reader: string) { return this.readings.get(`${id}/${reader}`) ?? null; }
  async putLearned(id: string, reader: string, step: string, v: unknown) { this.learned.set(`${id}/${reader}/${step}`, copy(v)); }
  async getLearned(id: string, reader: string) { const at = `${id}/${reader}/`; return Object.fromEntries([...this.learned].filter(([k]) => k.startsWith(at)).map(([k, v]) => [k.slice(at.length), copy(v)])); }
  async putParts(id: string, p: Parts) { this.parts.set(id, copy(p)); }
  async getParts(id: string) { const p = this.parts.get(id); return p ? copy(p) : null; }
  async putDoc(d: DocRecord) { this.docs.set(d.doc_id, copy(d)); }
  async getDoc(id: string) { const d = this.docs.get(id); return d ? copy(d) : null; }
  async changeDoc(id: string, change: (d: DocRecord) => DocRecord) { const d = this.docs.get(id); if (!d) return null; const n = copy(change(copy(d))); this.docs.set(id, n); return copy(n); }
  async listDocs() { return [...this.docs.values()].map(copy).sort((a, b) => a.doc_id.localeCompare(b.doc_id)); }
  async remove(id: string) { this.docs.delete(id); this.parts.delete(id); this.originals.delete(id); for (const m of [this.readings, this.pictures, this.learned]) for (const k of [...m.keys()]) if (k.startsWith(`${id}/`)) m.delete(k); }
  async rules() { return copy(this.approved); }
  async addRule(expected: number, rule: Rule, by: string, reason: string) {
    if (this.approved.length !== expected) throw new Error('the profile changed while you were deciding; look again');
    const r: ApprovedRule = { version: expected + 1, rule, by, at: new Date().toISOString(), reason };
    this.approved.push(copy(r)); return r;
  }
  async undoRule(version: number, by: string) { const r = this.approved.find((x) => x.version === version); if (!r) throw new Error('no such rule'); r.undone ??= { by, at: new Date().toISOString() }; }
  async log(e: Event) { this.events.push(copy(e)); }
  async mark(kind: MarkKind, id: string, m: Mark) { this.marks.set(`${kind}/${id}`, copy(m)); }
  async marked(kind: MarkKind, id: string) { const m = this.marks.get(`${kind}/${id}`); return m ? copy(m) : null; }
  async unmark(kind: MarkKind, id: string) { this.marks.delete(`${kind}/${id}`); }
  async allMarked(kind: MarkKind) { const at = `${kind}/`; return [...this.marks].filter(([k]) => k.startsWith(at)).map(([k, m]) => ({ id: k.slice(at.length), ...copy(m) })); }
}

/** Word overlap, good enough to test access and plumbing. Real ranking is AI Search's. */
export class MemoryIndex implements SearchIndex {
  rows = new Map<string, { doc: DocRecord; e: Evidence }>();
  async put(doc: DocRecord, evidence: Evidence[]) { await this.remove(doc.doc_id); for (const e of evidence) this.rows.set(e.id, { doc: copy(doc), e: copy(e) }); }
  async remove(docId: string) { for (const [k, v] of this.rows) if (v.doc.doc_id === docId) this.rows.delete(k); }
  async search(who: Principal | null, query: string, opts: { top: number; entity?: string; type?: string; docs?: string[] }) {
    const words = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9]+/g) ?? []);
    const q = words(query);
    return [...this.rows.values()]
      .filter(({ doc, e }) => canSee(who, doc.access) && (!opts.docs || opts.docs.includes(doc.doc_id)) && (!opts.type || e.type === opts.type) && (!opts.entity || e.entities.some((x) => `${x.type}:${x.key}` === opts.entity)))
      .map(({ e }) => { const w = words(`${e.section} ${e.text}`); return { e, score: [...q].filter((x) => w.has(x)).length }; })
      .filter((x) => x.score > 0).sort((a, b) => b.score - a.score || a.e.id.localeCompare(b.e.id)).slice(0, opts.top).map(({ e }) => ({ id: e.id, doc_id: e.doc_id }));
  }
}
