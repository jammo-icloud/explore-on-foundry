/**
 * Looking at figures, live. Every wake-up on the ingest queue comes here, and only the one that holds the lock works. It
 * takes turns of a few minutes, so a deployment or a crash costs little, and it uses a share of the model's allowance, so
 * people asking questions meanwhile aren't slowed down.
 */
import { randomUUID } from 'node:crypto';
import type { ContainerClient } from '@azure/storage-blob';
import type { Core } from '../core/ingest';
import { lookFurther, waiting } from '../core/later';

const TURN_MS = 5 * 60_000;
const code = (e: unknown) => (e as { statusCode?: number }).statusCode;

export interface Gate { enter(): Promise<{ lost(): boolean; leave(): Promise<void> } | null> }
/** A lease on a small blob. If its holder dies, it opens again within a minute. */
export class BlobGate implements Gate {
  constructor(private blobs: ContainerClient, private name = 'jobs/looking.lock') {}
  async enter() {
    await this.blobs.createIfNotExists();
    const blob = this.blobs.getBlockBlobClient(this.name);
    try { await blob.uploadData(Buffer.from(''), { conditions: { ifNoneMatch: '*' } }); } catch (e) { if (![409, 412].includes(code(e)!)) throw e; }
    const lease = blob.getBlobLeaseClient(randomUUID());
    try { await lease.acquireLease(60); } catch (e) { if (code(e) === 409) return null; throw e; }
    let held = Date.now();
    const beat = setInterval(() => { lease.renewLease().then(() => { held = Date.now(); }, () => {}); }, 15_000);
    return { lost: () => Date.now() - held > 50_000, leave: async () => { clearInterval(beat); await lease.releaseLease().catch(() => {}); } };
  }
}

/** One turn. `more`: send another wake-up. Checked after the gate opens, so a file added in the last moment isn't forgotten. */
export async function lookNow(core: Core, gate: Gate, log: (m: string) => void, turn = TURN_MS): Promise<{ more: boolean }> {
  const held = await gate.enter(); if (!held) return { more: false };
  const until = Date.now() + turn; let aside = new Set<string>();
  try { aside = await lookFurther(core, { stop: () => Date.now() > until || held.lost(), log }); } finally { await held.leave(); }
  return { more: waiting(await core.store.listDocs()).some((d) => !aside.has(d.doc_id)) };
}

/** Spaces calls out so that together they use at most this many tokens a minute. */
export function paced<A extends unknown[], T extends { tokens: number }>(call: (...a: A) => Promise<T>, perMinute: number, sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)), now = Date.now) {
  let free = 0;
  return async (...a: A): Promise<T> => {
    const wait = free - now(); if (wait > 0) await sleep(wait);
    const from = now(), r = await call(...a); free = from + (r.tokens / perMinute) * 60_000; return r;
  };
}
