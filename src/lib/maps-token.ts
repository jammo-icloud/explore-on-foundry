/**
 * Short-lived Azure Maps SAS tokens for the map widget.
 *
 * The widget runs in an MCP host's sandboxed frame, so it can't sign in. It gets a SAS
 * token in show_map's result instead:
 * - signed for a user-assigned identity that holds only Azure Maps Data Reader;
 * - valid for TOKEN_MINUTES, rate-limited to MAX_RATE requests a second, and only in
 *   the Maps account's region;
 * - minted by the Function's own identity (Contributor on the Maps account only), through
 *   the management API's listSas. Nobody reads the account keys.
 *
 * SAS needs the account's local auth left on (disableLocalAuth would turn SAS off too).
 * Settings come from infra/main.bicep: MAPS_ACCOUNT_ID, MAPS_SAS_PRINCIPAL_ID, MAPS_REGION.
 * Without them, show_map still works and the widget says the map has no access.
 */

import { DefaultAzureCredential } from '@azure/identity';
import type { MapsAccess } from './map';

export const TOKEN_MINUTES = 30;
export const MAX_RATE = 20;

let cached: MapsAccess | null = null;
let credential: DefaultAzureCredential | null = null;

export function mapsConfigured(env = process.env): boolean {
  return Boolean(env.MAPS_ACCOUNT_ID && env.MAPS_SAS_PRINCIPAL_ID);
}

export async function mapsAccess(now = new Date(), env = process.env, fetchFn: typeof fetch = fetch): Promise<MapsAccess | null> {
  if (!mapsConfigured(env)) return null;
  // Reuse a token while it has more than five minutes left.
  if (cached && Date.parse(cached.expires_at) - now.getTime() > 5 * 60_000) return cached;
  credential ??= new DefaultAzureCredential();
  const arm = await credential.getToken('https://management.azure.com/.default');
  const start = new Date(now.getTime() - 60_000);
  const expiry = new Date(now.getTime() + TOKEN_MINUTES * 60_000);
  const res = await fetchFn(`https://management.azure.com${env.MAPS_ACCOUNT_ID}/listSas?api-version=2023-06-01`, {
    method: 'POST',
    headers: { authorization: `Bearer ${arm!.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      signingKey: 'primaryKey',
      principalId: env.MAPS_SAS_PRINCIPAL_ID,
      maxRatePerSecond: MAX_RATE,
      start: start.toISOString(),
      expiry: expiry.toISOString(),
      ...(env.MAPS_REGION ? { regions: [env.MAPS_REGION] } : {}),
    }),
  });
  if (!res.ok) throw new Error(`Azure Maps listSas returned ${res.status}`);
  const body = (await res.json()) as { accountSasToken?: string };
  if (!body.accountSasToken) throw new Error('Azure Maps listSas returned no token');
  cached = { auth: 'sas', token: body.accountSasToken, expires_at: expiry.toISOString() };
  return cached;
}
