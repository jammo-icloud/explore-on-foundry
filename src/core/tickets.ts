/**
 * A ticket stands for one person for one question. Our server makes it, the agent platform carries it to
 * our tools without understanding it, and it is deleted when the question is answered. Only its hash is
 * stored, so neither a log on the way nor the table itself holds anything that can be used later.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { TableClient } from '@azure/data-tables';
import type { Principal } from './types';

export const TICKET_HEADER = 'x-explore-ticket';
export const TICKET_MINUTES = 3; // longer than the longest question may take
export interface Tickets { issue(who: Principal): Promise<string>; redeem(ticket: string): Promise<Principal | null>; end(ticket: string): Promise<void> }

const hash = (t: string) => createHash('sha256').update(t).digest('hex');
const looksRight = (t: string) => /^[A-Za-z0-9_-]{43}$/.test(t);
const fresh = () => randomBytes(32).toString('base64url');

export class MemoryTickets implements Tickets {
  rows = new Map<string, { who: Principal; until: number }>();
  constructor(private now: () => number = Date.now) {}
  async issue(who: Principal) { const t = fresh(); this.rows.set(hash(t), { who, until: this.now() + TICKET_MINUTES * 60_000 }); return t; }
  async redeem(t: string) { const r = this.rows.get(hash(t)); return r && r.until > this.now() ? r.who : null; }
  async end(t: string) { this.rows.delete(hash(t)); }
}

export class TableTickets implements Tickets {
  private ready: Promise<unknown> | null = null;
  constructor(private table: TableClient, private now: () => number = Date.now) {}
  private async t() { await (this.ready ??= this.table.createTable()); return this.table; }
  async issue(who: Principal) {
    const ticket = fresh();
    await (await this.t()).createEntity({ partitionKey: 'ticket', rowKey: hash(ticket), who: JSON.stringify(who), until: String(this.now() + TICKET_MINUTES * 60_000) });
    return ticket;
  }
  async redeem(ticket: string) {
    if (!looksRight(ticket)) return null;
    try {
      const e = await (await this.t()).getEntity<{ who: string; until: string }>('ticket', hash(ticket));
      return Number(e.until) > this.now() ? JSON.parse(e.who) as Principal : null;
    } catch (e) { if ((e as { statusCode?: number }).statusCode === 404) return null; throw e; }
  }
  async end(ticket: string) { await (await this.t()).deleteEntity('ticket', hash(ticket)).catch(() => {}); }
}
