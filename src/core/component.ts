/**
 * A component adds one kind of data: how to read it, what its records are, and which interfaces each of
 * its types supports. Adding one means adding a folder under src/components and one line in its index.
 */
import { createHash } from 'node:crypto';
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
  /** `keep` stores a picture from the file under a name its evidence uses. */
  read(bytes: Buffer, keep?: (name: string, png: Buffer) => Promise<void>): Promise<R>;
  /** Pure: the same reading and profile always give the same records. */
  standardize(reading: R, ctx: StandardizeContext): Standardized;
}

export const entityId = (e: EntityRef) => `${e.type}:${e.key}`;
/** "Thylacine-2", "THYLACINE 2" and "Thylacine 2" are one key. Spelling variants stay apart. */
export const nameKey = (name: string) => name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');

export function claim(c: Omit<Claim, 'claim_id'>): Claim {
  const id = createHash('sha256').update(JSON.stringify([c.doc_id, entityId(c.entity), c.property, c.locator, c.raw])).digest('hex').slice(0, 16);
  return { claim_id: id, ...c };
}
