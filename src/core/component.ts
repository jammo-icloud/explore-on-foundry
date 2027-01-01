/**
 * A component adds one kind of data: how to read it, what its records are, and which interfaces each of
 * its types supports. Adding one means adding a folder under src/components and one line in its index.
 */
import { createHash } from 'node:crypto';
import type { Mesh } from './mesh';
import type { Claim, EntityRef, Evidence, InterfaceName } from './types';
import type { Profile } from './profile';

export interface Standardized { type: string; entities: EntityRef[]; claims: Claim[]; evidence: Evidence[]; notes: string[] }
export interface StandardizeContext { doc_id: string; source_name: string; profile: Profile }

export interface Component<R = unknown> {
  kind: string;
  reader: string;
  /** Each type of evidence it makes, and the interfaces that type can support. */
  types: Record<string, ReadonlyArray<InterfaceName>>;
  accepts(name: string): boolean;
  read(bytes: Buffer): Promise<R>;
  /** Stores the file's pictures, each under the name its evidence uses. Called once, for a new reading. */
  pictures?(reading: R, keep: (name: string, png: Buffer) => Promise<void>): Promise<void>;
  /** The surface itself, for a map: across and down in the source's own system. Only for a type with a `surface`. Pure. */
  mesh?(reading: R): Mesh;
  /** A slower look, after the file is already searchable (later.ts). */
  later?: Later<R>;
  /** Pure: the same reading and profile always give the same records. */
  standardize(reading: R, ctx: StandardizeContext): Standardized;
}

/** What the steps found so far, by step. One that failed for good is `{ failed: why }`. */
export type Learned = Record<string, unknown>;
export interface Later<R> {
  /** The steps still to do, in order. Pure. */
  todo(reading: R, learned: Learned): string[];
  /** Does one. Its answer is saved, so it is never paid for twice. Throws Lasting when trying again can't help. */
  step(name: string, c: { reading: R; learned: Learned; picture(name: string): Promise<Buffer | null>; original(): Promise<Buffer | null> }): Promise<unknown>;
  /** The reading with what was learned added. Pure. */
  merge(reading: R, learned: Learned): R;
}

export const entityId = (e: EntityRef) => `${e.type}:${e.key}`;
/** "Thylacine-2", "THYLACINE 2" and "Thylacine 2" are one key. Spelling variants stay apart. */
export const nameKey = (name: string) => name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');

export function claim(c: Omit<Claim, 'claim_id'>): Claim {
  const id = createHash('sha256').update(JSON.stringify([c.doc_id, entityId(c.entity), c.property, c.locator, c.raw])).digest('hex').slice(0, 16);
  return { claim_id: id, ...c };
}
