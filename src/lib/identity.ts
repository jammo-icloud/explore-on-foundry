/**
 * Who a request is for. App Service authentication checks the token and passes its claims in headers a
 * caller can't set. Only a signed-in person is a Principal: an app calling as itself (Foundry's agents)
 * is nobody, unless it carries a ticket for the person it is answering (tickets.ts).
 */
import type { Principal } from '../core/types';

interface Headers { get(name: string): string | null }
const SCOPE = ['scp', 'http://schemas.microsoft.com/identity/claims/scope'];
const OID = ['oid', 'http://schemas.microsoft.com/identity/claims/objectidentifier'];

export function principalFrom(h: Headers): Principal | null {
  const raw = h.get('x-ms-client-principal');
  if (!raw) return null;
  try {
    const { claims = [] } = JSON.parse(Buffer.from(raw, 'base64').toString('utf8')) as { claims?: Array<{ typ: string; val: string }> };
    const one = (names: string[]) => claims.find((c) => names.includes(c.typ))?.val ?? null;
    const id = one(OID);
    // A token for a person carries a delegated scope. An app's own token never does.
    if (!id || !one(SCOPE)) return null;
    return { id, groups: claims.filter((c) => c.typ === 'groups').map((c) => c.val) };
  } catch { return null; }
}
