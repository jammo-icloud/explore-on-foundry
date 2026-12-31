/**
 * Who may see what. One rule, in the two forms we need it: a test on a record, and a search filter.
 * Applied by our server on every read; never left to a model.
 */
import type { Access, Principal } from './types';

export function canSee(who: Principal | null, a: Access): boolean {
  if (a.scope === 'private') return who !== null && a.owner !== null && a.owner === who.id;
  if (!a.groups.length) return true;
  return who !== null && a.groups.some((g) => who.groups.includes(g));
}

const quote = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** The same rule as an AI Search filter, over the fields scope, owner and groups. */
export function searchFilter(who: Principal | null): string {
  const open = `(scope eq 'store' and not groups/any())`;
  if (!who) return open;
  const mine = `(scope eq 'private' and owner eq ${quote(who.id)})`;
  const groups = who.groups.map((g) => `groups/any(g: g eq ${quote(g)})`).join(' or ');
  return `(${[open, mine, ...(groups ? [`(scope eq 'store' and (${groups}))`] : [])].join(' or ')})`;
}

export function privateTo(id: string, country: string | null = null): Access {
  if (!id) throw new Error('a private file needs an owner');
  return { scope: 'private', owner: id, groups: [], country };
}
export const inStore = (groups: string[] = [], country: string | null = null): Access => ({ scope: 'store', owner: null, groups, country });
