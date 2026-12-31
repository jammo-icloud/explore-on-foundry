/**
 * What a person has found so far, saved as it is found, so a report is written from these and not from a
 * chat's memory. A finding keeps its sources by name only. What a source says, and whether this person may
 * still see it, is looked up again when a report is made. Findings are always their owner's alone.
 */
import { createHash, randomUUID } from 'node:crypto';
import type { TableClient } from '@azure/data-tables';

export interface Saved { id: string; topic: string; heading: string; text: string; sources: string[]; at: string }
export type NewFinding = Pick<Saved, 'heading' | 'text' | 'sources'>;
export interface Findings {
  add(owner: string, topic: string, items: NewFinding[]): Promise<void>;
  /** Oldest first. Without a topic: every topic's. */
  list(owner: string, topic?: string): Promise<Saved[]>;
  drop(owner: string, ids: string[]): Promise<number>;
}
export const MAX_FINDINGS = 60;
export const topicKey = (t: string) => createHash('sha256').update(t.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase()).digest('hex').slice(0, 16);
const rows = (topic: string, items: NewFinding[], now = Date.now()): Saved[] => items.map((f, i) => ({ ...f, topic: topic.trim(), id: `${topicKey(topic)}-${now}-${String(i).padStart(3, '0')}-${randomUUID().slice(0, 8)}`, at: new Date(now).toISOString() }));
const order = (a: Saved, b: Saved) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id);

export class MemoryFindings implements Findings {
  private all = new Map<string, Saved[]>();
  async add(owner: string, topic: string, items: NewFinding[]) { this.all.set(owner, [...(this.all.get(owner) ?? []), ...structuredClone(rows(topic, items))]); }
  async list(owner: string, topic?: string) { return structuredClone((this.all.get(owner) ?? []).filter((f) => !topic || topicKey(f.topic) === topicKey(topic)).sort(order)); }
  async drop(owner: string, ids: string[]) { const mine = this.all.get(owner) ?? [], left = mine.filter((f) => !ids.includes(f.id)); this.all.set(owner, left); return mine.length - left.length; }
}

export class TableFindings implements Findings {
  private ready: Promise<unknown> | null = null;
  constructor(private table: TableClient) {}
  private init = () => (this.ready ??= this.table.createTable());
  async add(owner: string, topic: string, items: NewFinding[]) {
    await this.init();
    const all = rows(topic, items);
    if (all.length) await this.table.submitTransaction(all.map((f) => ['create', { partitionKey: owner, rowKey: f.id, json: JSON.stringify(f) }])); // all or none
  }
  async list(owner: string, topic?: string) {
    await this.init();
    const q = (s: string) => s.replace(/'/g, "''"), out: Saved[] = [], k = topic && topicKey(topic);
    const filter = `PartitionKey eq '${q(owner)}'${k ? ` and RowKey ge '${k}-' and RowKey lt '${k}.'` : ''}`; // '.' follows '-'
    for await (const r of this.table.listEntities<{ json: string }>({ queryOptions: { filter } })) out.push(JSON.parse(r.json));
    return out.sort(order);
  }
  async drop(owner: string, ids: string[]) {
    await this.init(); let n = 0;
    for (const id of ids) try { await this.table.deleteEntity(owner, id); n++; } catch (e) { if ((e as { statusCode?: number }).statusCode !== 404) throw e; }
    return n;
  }
}
