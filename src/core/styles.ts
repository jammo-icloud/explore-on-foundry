/**
 * The map styles a person has saved, by name. Always their owner's alone, and kept as findings are: plain storage
 * behind an interface. What is stored is the style file itself, read again with the same checks each time it is used.
 */
import { createHash } from 'node:crypto';
import type { TableClient } from '@azure/data-tables';
import type { MapStyle } from '../map/look';

export interface SavedStyle { name: string; style: MapStyle; at: string }
export interface Styles {
  /** Puts it in place of one with the same name. */
  put(owner: string, name: string, style: MapStyle): Promise<void>;
  get(owner: string, name: string): Promise<SavedStyle | null>;
  /** By name. */
  list(owner: string): Promise<SavedStyle[]>;
  drop(owner: string, name: string): Promise<boolean>;
}
export const MAX_STYLES = 50;
/** One style however it is typed: case and spacing don't count. */
export const styleKey = (name: string) => createHash('sha256').update(name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase()).digest('hex').slice(0, 24);
const made = (name: string, style: MapStyle): SavedStyle => ({ name, style, at: new Date().toISOString() }), order = (a: SavedStyle, b: SavedStyle) => a.name.localeCompare(b.name);

export class MemoryStyles implements Styles {
  private all = new Map<string, Map<string, SavedStyle>>();
  private of(owner: string) { let m = this.all.get(owner); if (!m) this.all.set(owner, (m = new Map())); return m; }
  async put(owner: string, name: string, style: MapStyle) { this.of(owner).set(styleKey(name), structuredClone(made(name, style))); }
  async get(owner: string, name: string) { return structuredClone(this.of(owner).get(styleKey(name)) ?? null); }
  async list(owner: string) { return structuredClone([...this.of(owner).values()].sort(order)); }
  async drop(owner: string, name: string) { return this.of(owner).delete(styleKey(name)); }
}

const none = (e: unknown) => (e as { statusCode?: number }).statusCode === 404;
export class TableStyles implements Styles {
  private ready: Promise<unknown> | null = null;
  constructor(private table: TableClient) {}
  private init = () => (this.ready ??= this.table.createTable().catch((e) => { this.ready = null; throw e; }));
  async put(owner: string, name: string, style: MapStyle) { await this.init(); await this.table.upsertEntity({ partitionKey: owner, rowKey: styleKey(name), json: JSON.stringify(made(name, style)) }, 'Replace'); }
  async get(owner: string, name: string) { await this.init(); try { return JSON.parse((await this.table.getEntity<{ json: string }>(owner, styleKey(name))).json) as SavedStyle; } catch (e) { if (none(e)) return null; throw e; } }
  async list(owner: string) {
    await this.init(); const out: SavedStyle[] = [];
    for await (const r of this.table.listEntities<{ json: string }>({ queryOptions: { filter: `PartitionKey eq '${owner.replace(/'/g, "''")}'` } })) out.push(JSON.parse(r.json));
    return out.sort(order);
  }
  async drop(owner: string, name: string) { await this.init(); try { await this.table.deleteEntity(owner, styleKey(name)); return true; } catch (e) { if (none(e)) return false; throw e; } }
}
