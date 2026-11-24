/**
 * Where well actions are kept.
 *
 * Deployed: an append-only Azure Table (`wellactions`) in the Function's own
 * storage account, reached with its managed identity (it already holds Storage
 * Table Data Contributor). Every action the Function accepts lands here, which is
 * what a gateway's checks can compare with its own record.
 *
 * Locally (no AzureWebJobsStorage__accountName): an in-memory list.
 */

import { TableClient } from '@azure/data-tables';
import { DefaultAzureCredential } from '@azure/identity';
import type { Action } from './wells';

export const RESET = '_reset';

export interface ActionStore {
  list(): Promise<Action[]>;
  append(a: Action): Promise<void>;
}

export class MemoryStore implements ActionStore {
  private rows: Action[] = [];
  async list() { return [...this.rows]; }
  async append(a: Action) { this.rows.push(a); }
}

class TableStore implements ActionStore {
  private ready: Promise<void> | null = null;
  constructor(private client: TableClient) {}
  private ensure() {
    this.ready ??= this.client.createTable().catch((e) => { this.ready = null; throw e; });
    return this.ready;
  }
  async list(): Promise<Action[]> {
    await this.ensure();
    const out: Action[] = [];
    let resetAt = '';
    for await (const e of this.client.listEntities<{ json?: string; at?: string }>()) {
      // A reset marker (partition _reset, written by scripts/wells.mjs reset) starts
      // the fleet afresh: earlier actions stop counting but stay in the table.
      if (e.partitionKey === RESET) { if ((e.at ?? '') > resetAt) resetAt = e.at ?? ''; continue; }
      out.push(JSON.parse(e.json!));
    }
    return out.filter((a) => a.at > resetAt);
  }
  async append(a: Action): Promise<void> {
    await this.ensure();
    // RowKey sorts by time; createEntity never overwrites, so the log is append-only.
    await this.client.createEntity({ partitionKey: a.well_id, rowKey: `${a.at}_${a.action_id}`, tool: a.tool, json: JSON.stringify(a) });
  }
}

let store: ActionStore | null = null;
export function actionStore(): ActionStore {
  if (store) return store;
  const account = process.env.AzureWebJobsStorage__accountName;
  store = account
    ? new TableStore(new TableClient(`https://${account}.table.core.windows.net`, 'wellactions', new DefaultAzureCredential()))
    : new MemoryStore();
  return store;
}
