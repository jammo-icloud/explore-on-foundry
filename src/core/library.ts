/**
 * The only way tools read what the core holds. A Library is made for one person, and every method limits
 * itself to what that person may see before doing anything else.
 */
import { canSee, inStore } from './access';
import { entityId } from './component';
import { fromGrid, metresApart, round } from './geo';
import { coreFiles, erase, settle } from './erase';
import { Refused, docId, ingest, type Core } from './ingest';
import { CLUES, answerTo, questionsFor, readAnswer, sameUnit, unplaced, UNKNOWN, type Question } from './questions';
import { simplify, type Mesh } from './mesh';
import { Rulebook, type Rule } from './profile';
import { allowSharing, noteShared, removeShared } from './removal';
import { PLACE_TOLERANCE_M, Resolver } from './resolve';
import { review } from './review';
import type { Answer, Claim, DocRecord, Evidence, Principal, Resolved } from './types';
import type { Parts } from './store';

/** A thing with a place, and the name of the file that gives it. */
export type Placed = { entity: string; name: string; file: string } & NonNullable<Resolved['spatial']>;

export class Library {
  constructor(private core: Core, readonly who: Principal | null) {}

  private rulebook = async () => new Rulebook(this.core.profile, await this.core.store.rules());
  private supports = (type: string) => this.core.components.find((c) => c.types[type])?.types[type] ?? [];
  async list(): Promise<DocRecord[]> { return (await this.core.store.listDocs()).filter((d) => canSee(this.who, d.access)); }
  async get(id: string): Promise<DocRecord | null> { const d = await this.core.store.getDoc(id); return d && canSee(this.who, d.access) ? d : null; }
  async original(id: string): Promise<Buffer | null> { return (await this.get(id)) ? this.core.store.getOriginal(id) : null; }
  /** What the reader took from the file, e.g. a log's every value. */
  async reading(id: string): Promise<unknown | null> { const d = await this.get(id); return d ? this.core.store.getReading(id, d.reader) : null; }
  /** A figure's picture. */
  async picture(id: string, name: string): Promise<Buffer | null> { return (await this.get(id)) ? this.core.store.getPicture(id, name) : null; }
  private need() { if (!this.who) throw new Refused('sign in first'); return this.who; }
  private steward() { const w = this.need(); if (!this.core.profile.stewards.includes(w.id)) throw new Refused('only a data steward can do this'); return w; }

  /** Turn evidence into what a tool returns: visible to this person, through the interface checkpoint. */
  private async resolve(evidence: Evidence[]): Promise<Resolved[]> {
    const docs = await this.list(), byId = new Map(docs.map((d) => [d.doc_id, d]));
    const about = new Set(evidence.flatMap((e) => [...(e.about ? [entityId(e.about)] : []), ...(e.figure?.section ? [entityId(e.figure.section.line)] : [])]));
    const near = docs.filter((d) => d.entities.some((e) => about.has(entityId(e))));
    const claims = (await Promise.all(near.map((d) => this.core.store.getParts(d.doc_id)))).flatMap((p): Claim[] => p?.claims ?? []);
    const r = new Resolver(await this.rulebook(), byId, claims, this.supports);
    return evidence.map((e) => r.resolve(e)).filter((x): x is Resolved => x !== null);
  }

  async evidence(id: string): Promise<Resolved[]> { return (await this.get(id)) ? this.resolve((await this.core.store.getParts(id))?.evidence ?? []) : []; }

  async claims(id: string): Promise<Claim[]> { return (await this.get(id)) ? (await this.core.store.getParts(id))?.claims ?? [] : []; }

  async search(query: string, opts: { top?: number; entity?: string; type?: string; docs?: string[] } = {}): Promise<Resolved[]> {
    const hits = await this.core.index.search(this.who, query, { top: opts.top ?? 8, entity: opts.entity, type: opts.type, docs: opts.docs });
    const parts = new Map(await Promise.all([...new Set(hits.map((h) => h.doc_id))].map(async (id) => [id, (await this.get(id)) ? await this.core.store.getParts(id) : null] as const)));
    return this.resolve(hits.flatMap((h) => parts.get(h.doc_id)?.evidence.find((e) => e.id === h.id) ?? []));
  }

  /** Every figure that is a section with a place and a scale, and those without, each with its reason. */
  async sections(): Promise<Resolved[]> {
    const docs = await this.list(), parts = await Promise.all(docs.map((d) => this.core.store.getParts(d.doc_id)));
    return this.resolve(parts.flatMap((p) => p?.evidence.filter((e) => e.figure?.kind === 'seismic_section') ?? []));
  }

  /** Every surface and fault from a 3D model, with its place and depth, or why it has none. */
  async surfaces(): Promise<Resolved[]> {
    const docs = (await this.list()).filter((d) => this.core.components.find((c) => c.kind === d.kind)?.mesh), parts = await Promise.all(docs.map((d) => this.core.store.getParts(d.doc_id)));
    return this.resolve(parts.flatMap((p) => p?.evidence.filter((e) => e.surface) ?? []));
  }
  /** One of them as a map draws it: longitude, latitude (WGS 84) and metres below sea level. Null when its place or depth isn't established. */
  async mesh(id: string): Promise<Mesh | null> {
    const d = await this.get(id), make = d && this.core.components.find((c) => c.kind === d.kind)?.mesh; if (!d || !make) return null;
    const [r] = (await this.evidence(id)).filter((e) => e.surface), reading = await this.core.store.getReading(id, d.reader);
    if (!reading || !r?.spatial || r.vertical?.reference !== 'TVDSS') return null;
    const m = simplify(make(reading)), points: number[] = [];
    for (let k = 0; k < m.points.length; k += 3) { const at = fromGrid(m.points[k], m.points[k + 1], r.spatial.crs); if (!at) return null; points.push(round(at.point[0], 5), round(at.point[1], 5), Math.round(m.points[k + 2])); }
    return { points, triangles: m.triangles };
  }

  /** Wells, lines and areas that may go on a map, and those that may not, each with its reason. */
  async places(): Promise<{ placed: Placed[]; unplaced: Array<{ entity: string; name: string; reason: string }> }> {
    const docs = (await this.list()).filter((d) => !this.core.components.find((c) => c.kind === d.kind)?.mesh); // surfaces() has those
    const claims = (await Promise.all(docs.map((d) => this.core.store.getParts(d.doc_id)))).flatMap((p): Claim[] => p?.claims ?? []);
    const r = new Resolver(await this.rulebook(), new Map(docs.map((d) => [d.doc_id, d])), claims, this.supports);
    const names = new Map(docs.flatMap((d) => d.entities.map((e) => [entityId(e), e.name] as const)));
    const out = { placed: [] as any[], unplaced: [] as any[] };
    const files = new Map(docs.map((d) => [d.doc_id, d.source_name]));
    for (const [entity, name] of [...names].sort((a, b) => a[1].localeCompare(b[1]))) { const s = r.spatial(entity); if ('ok' in s) out.placed.push({ entity, name, file: files.get(s.ok.source.doc_id)!, ...s.ok }); else out.unplaced.push({ entity, name, reason: s.gap }); }
    return out;
  }

  /** Place my private file in the company's store. The store gets its own record, then the private one goes. */
  async share(id: string, to: { collection: string; groups?: string[] }): Promise<DocRecord> {
    const who = this.need(), d = await this.get(id);
    if (!d || d.access.scope !== 'private') throw new Refused('no private file of yours has that id');
    if (!to.collection) throw new Refused('say which collection it joins');
    const [bytes, reading] = await Promise.all([this.core.store.getOriginal(id), this.core.store.getReading(id, d.reader)]);
    if (!bytes) throw new Error('the original is missing');
    // Already in the store: its access stands. Sharing must not widen or narrow who can see that copy.
    const storeId = docId(d.sha256, inStore());
    await allowSharing(this.core, who, storeId);
    await settle(coreFiles(this.core), storeId);
    const there = await this.core.store.getDoc(storeId);
    if (there && !canSee(who, there.access)) throw new Refused('this file can\'t be shared; ask a data steward');
    // What came from looking at it goes along, done or not. Before the record: it says what is left to do.
    if (!there) {
      for (const [step, v] of Object.entries(await this.core.store.getLearned(id, d.reader))) await this.core.store.putLearned(storeId, d.reader, step, v);
      for (const e of (await this.core.store.getParts(id))?.evidence ?? []) { const png = e.figure && await this.core.store.getPicture(id, e.figure.id); if (png) await this.core.store.putPicture(storeId, e.figure!.id, png); }
    }
    const doc = there ?? (await ingest(this.core, { name: d.source_name, bytes, access: inStore(to.groups, d.access.country), collection: to.collection, source_url: d.source_url }, { reading: reading ?? undefined, kept: true, settled: true })).doc;
    // Its owner's answers go along as evidence for the steward. They no longer count by themselves (questions.ts).
    if (!there && d.answers) await this.core.store.changeDoc(doc.doc_id, (x) => ({ ...x, answers: d.answers }));
    await noteShared(this.core, who, doc.doc_id, !there, to.collection);
    await erase(coreFiles(this.core), id);
    return doc;
  }

  /** What my private file leaves out that I could settle, most useful first, with what other files I can see say about it. */
  async questions(id: string, clues = true): Promise<Question[]> {
    const d = await this.mine(id), parts = await this.core.store.getParts(id);
    const all = parts ? questionsFor(d, parts, await this.rulebook()) : [];
    // Only this file, or one about the same well, line or area: what another area's report says would mislead.
    const ids = new Set(d.entities.map(entityId)), near = clues && all.some((q, i) => i < 3 && CLUES[q.id]) ? (await this.list()).filter((x) => x.doc_id === id || x.entities.some((e) => ids.has(entityId(e)))).map((x) => x.doc_id).slice(0, 50) : [];
    if (clues) for (const q of all.slice(0, 3)) {
      const look = CLUES[q.id]; if (!look) continue;
      const found = (await this.search(look.ask, { top: 12, docs: near })).flatMap((r) => { const m = look.says.exec(r.text); return m ? [{ own: r.doc_id === id, said: `${r.source_name}${'page' in r.locator ? `, page ${r.locator.page}` : ''} says "${m[0].trim()}"` }] : []; });
      q.hints.push(...[...new Set(found.sort((a, b) => Number(b.own) - Number(a.own)).map((f) => f.said))].slice(0, 2));
    }
    return all;
  }
  private async mine(id: string): Promise<DocRecord> {
    this.need(); const d = await this.get(id);
    if (!d) throw new Refused('no file of yours has that id');
    if (d.access.scope !== 'private') throw new Refused('this file is shared, so its open questions are the data steward\'s: see review_data');
    return d;
  }
  /**
   * My answer to one question about my private file. It is tried first: one that doesn't fit what else is known is not
   * kept unless I say so again. "I don't know" takes an earlier answer back.
   */
  async answer(id: string, question: string, raw: string, anyway = false): Promise<{ kept: Answer | null; doubt: string | null; placed: Array<{ name: string; latitude: number; longitude: number }>; now: Record<string, number> }> {
    const who = this.need(), d = await this.mine(id), parts = await this.core.store.getParts(id), rules = await this.rulebook(), without = (x: DocRecord): DocRecord => ({ ...x, answers: (x.answers ?? []).filter((a) => a.question !== question) });
    if (!parts) throw new Error('its records are missing');
    if (!questionsFor(without(d), parts, rules).some((q) => q.id === question)) throw new Refused('that isn\'t an open question about this file');
    const keep = async (change: (x: DocRecord) => DocRecord) => { if (!await this.core.store.changeDoc(id, change)) throw new Refused('this file was deleted'); };
    if (UNKNOWN.test(raw)) { if (answerTo(d, question)) await keep(without); return { kept: null, doubt: null, placed: [], now: {} }; }
    const read = readAnswer(question, raw, rules); if ('why' in read) throw new Refused(read.why);
    const a: Answer = { question, value: read.value, by: who.id, at: new Date().toISOString() }, withIt = (x: DocRecord): DocRecord => ({ ...x, answers: [...without(x).answers!, a] });
    const { doubt, placed } = await this.tried(withIt(d), parts, a, rules);
    if (doubt && !anyway) return { kept: null, doubt, placed, now: {} };
    const count = async () => { const n: Record<string, number> = {}; for (const r of await this.evidence(id)) for (const i of r.interfaces) n[i] = (n[i] ?? 0) + 1; return n; };
    const before = await count(); await keep(withIt); const after = await count();
    return { kept: a, doubt, placed, now: Object.fromEntries(Object.entries(after).map(([k, n]) => [k, n - (before[k] ?? 0)] as const).filter(([, n]) => n > 0)) };
  }
  /** Would this answer fit what else we know? */
  private async tried(d: DocRecord, parts: Parts, a: Answer, rules: Rulebook): Promise<{ doubt: string | null; placed: Array<{ name: string; latitude: number; longitude: number }> }> {
    const placed: Array<{ name: string; latitude: number; longitude: number }> = [], no = (doubt: string | null) => ({ doubt, placed });
    if (a.question === 'depth-origin') {
      if (a.value !== 'sea level') return no(null);
      const r = new Resolver(rules, new Map([[d.doc_id, d]]), parts.claims, this.supports), here = parts.evidence.filter((e) => e.surface).map((e) => r.resolve(e)).filter((x): x is Resolved => x !== null);
      const seafloor = (x: Resolved) => /sea ?(floor|bed)|bathymetr/i.test(x.section), box = (x: Resolved) => (x.spatial?.shape.type === 'Polygon' ? x.spatial.shape.coordinates[0] : []);
      for (const s of here) if (seafloor(s) && s.vertical && s.vertical.top < -10) return no(`${s.section} is the seafloor, and its shallowest point would be ${Math.round(-s.vertical.top)} m above the sea`);
      for (const floor of (await this.surfaces()).filter((x) => x.doc_id !== d.doc_id && seafloor(x) && x.vertical?.reference === 'TVDSS')) for (const s of here) {
        const [p, q] = [box(s), box(floor)]; if (seafloor(s) || !s.vertical || !p.length || !q.length) continue;
        const apart = [0, 1].some((i) => Math.max(...p.map((c) => c[i])) < Math.min(...q.map((c) => c[i])) || Math.max(...q.map((c) => c[i])) < Math.min(...p.map((c) => c[i])));
        if (!apart && s.vertical.top < floor.vertical!.top - 10) return no(`${s.section} would start ${Math.round(s.vertical.top)} m below sea level, but the seafloor there is nowhere shallower than ${Math.round(floor.vertical!.top)} m (${floor.source_name})`);
      }
      return no(null);
    }
    const others = (await this.list()).filter((x) => x.doc_id !== d.doc_id);
    if (a.question === 'coordinate-system' || a.question === 'grid-system') {
      const ids = unplaced(parts)[a.question === 'grid-system' ? 'grid' : 'degrees'], near = others.filter((x) => x.entities.some((e) => ids.has(entityId(e))));
      const theirs = new Resolver(rules, new Map(near.map((x) => [x.doc_id, x])), (await Promise.all(near.map((x) => this.core.store.getParts(x.doc_id)))).flatMap((p) => p?.claims ?? []), this.supports), own = new Resolver(rules, new Map([[d.doc_id, d]]), parts.claims, this.supports);
      let gap = '';
      for (const [id, name] of ids) {
        const s = own.spatial(id); if ('gap' in s) { gap ||= `${name}: ${s.gap}`; continue; }
        placed.push({ name, longitude: s.ok.wgs84[0], latitude: s.ok.wgs84[1] });
        const t = theirs.spatial(id); if ('ok' in t && metresApart(s.ok.wgs84, t.ok.wgs84) > PLACE_TOLERANCE_M) return no(`${name} would be ${Math.round(metresApart(s.ok.wgs84, t.ok.wgs84)).toLocaleString('en-US')} m from where ${near.find((x) => x.doc_id === t.ok.source.doc_id)?.source_name ?? 'another file'} puts it`);
      }
      return no(placed.length ? null : gap || 'nothing in the file could be placed with it');
    }
    const mine = parts.evidence.filter((e) => e.measure && a.question === `curve:${e.measure.mnemonic.toUpperCase()}`), units = new Map<string, string>();
    for (const p of await Promise.all(others.map((x) => this.core.store.getParts(x.doc_id)))) for (const e of p?.evidence ?? []) if (e.measure?.unit && rules.curve(e.measure.mnemonic)?.variable === a.value) units.set(e.measure.unit.toLowerCase(), e.measure.unit);
    const odd = mine.find((e) => e.measure!.unit && units.size && ![...units.values()].some((u) => sameUnit(u, e.measure!.unit)));
    return no(odd ? `it is in ${odd.measure!.unit}, and ${rules.profile.curves[a.value].label} in your other files is in ${[...units.values()].slice(0, 4).join(', ')}` : null);
  }

  /** Delete my own private file, everywhere. */
  async forget(id: string): Promise<void> {
    const d = await this.get(id); this.need();
    if (!d || d.access.scope !== 'private') throw new Refused('no private file of yours has that id');
    await erase(coreFiles(this.core), id);
  }

  /** Take a shared file back out of the store. The rules are in removal.ts. */
  async remove(id: string, reason: string): Promise<{ doc: DocRecord; as: string }> {
    const who = this.need(), doc = await this.get(id);
    if (!doc || doc.access.scope !== 'store') throw new Refused('no shared file has that id');
    const as = await removeShared(this.core, who, doc, reason, () => erase(coreFiles(this.core), id));
    return { doc, as };
  }

  async review() {
    this.steward();
    const docs = (await this.list()).filter((d) => d.access.scope === 'store');
    const parts = await Promise.all(docs.map((d) => this.core.store.getParts(d.doc_id)));
    return review(await this.rulebook(), docs, parts.flatMap((p) => p?.claims ?? []), parts.flatMap((p) => p?.evidence ?? []));
  }
  async approve(rule: Rule, reason: string) {
    const who = this.steward();
    if (rule.kind === 'curve-alias' && !this.core.profile.curves[rule.family]) throw new Refused(`no curve family called ${rule.family}`);
    const r = await this.core.store.addRule((await this.core.store.rules()).length, rule, who.id, reason);
    await this.core.store.log({ at: r.at, by: who.id, what: 'approved', detail: JSON.stringify(rule) });
    return r;
  }
  async undo(version: number) { const who = this.steward(); await this.core.store.undoRule(version, who.id); await this.core.store.log({ at: new Date().toISOString(), by: who.id, what: 'undid', detail: String(version) }); }
}
