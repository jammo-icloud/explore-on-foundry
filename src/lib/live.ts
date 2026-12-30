/** The core as this install runs it: the company's own storage, search index and profile. */
import { TableClient } from '@azure/data-tables';
import { DefaultAzureCredential } from '@azure/identity';
import otway from '../../profiles/otway.json';
import midland from '../../profiles/midland.json';
import { components } from '../components';
import { AzureIndex } from '../core/index-azure';
import type { Core } from '../core/ingest';
import { ProfileSchema, type Profile } from '../core/profile';
import { AzureStore } from '../core/store-azure';
import { TableTickets, type Tickets } from '../core/tickets';
import { analyzeLayout, embed, search } from './azure-ai';
import { account, container } from './doc-store';

const PROFILES: Record<string, unknown> = { otway, midland };
export const EVIDENCE_INDEX = 'evidence';

/** PROFILE names the company profile. DATA_STEWARDS adds people (Entra object ids) without putting them in the repo. */
export function liveProfile(e: NodeJS.ProcessEnv = process.env): Profile {
  const name = e.PROFILE || 'otway';
  if (!PROFILES[name]) throw new Error(`no profile called ${name}`);
  const p = ProfileSchema.parse(PROFILES[name]);
  return { ...p, stewards: [...new Set([...p.stewards, ...(e.DATA_STEWARDS ?? '').split(',').map((s) => s.trim()).filter(Boolean)])] };
}

const cred = new DefaultAzureCredential();
export const table = (name: string) => new TableClient(`https://${account()}.table.core.windows.net`, name, cred);

let core: Core | null = null;
export function liveCore(): Core {
  return (core ??= {
    store: new AzureStore(container('core'), table),
    index: new AzureIndex(EVIDENCE_INDEX, (m, p, b) => search(m, p, b), embed),
    profile: liveProfile(),
    components: components(async (pdf) => (await analyzeLayout(pdf)).result),
  });
}
let tickets: Tickets | null = null;
export const liveTickets = (): Tickets => (tickets ??= new TableTickets(table('coretickets')));
